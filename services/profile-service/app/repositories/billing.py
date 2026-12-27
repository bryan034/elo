from dataclasses import asdict
from datetime import date, timedelta

from bson import ObjectId
from pymongo import ReturnDocument

from elo_shared.plans import singapore_month
from app.core.security import now
from app.repositories.account_deletion import not_deleting
from app.domain.billing import (
    MAX_PENDING_WEEK_CHECKOUTS, CheckoutAttempt, PendingWeekCheckout, SubscriptionState, extended_access,
    monthly_grant_due, premium_acc_access, singapore_date, week_token_balance, WelcomeVersion,
)

MAX_WEEK_RECEIPTS = 200
OPEN_ENDED = date(9999, 12, 31).isoformat()


def premium_rules(accounts):
    return {row['_id']: row['revision'] for row in accounts.database.premium_domains.find().sort('_id', 1)}


def rule_source(account, rules):
    email = account.get('email', '')
    if rules.get(email) and rules[email] != account.get('excluded_email'):
        return 'email'
    domain = email.rsplit('@', 1)[-1]
    if rules.get(domain) and rules[domain] != account.get('excluded_domain'):
        return 'domain'
    return None


def rule_access(account, rules):
    return rule_source(account, rules) is not None


def with_premium_rules(accounts, account):
    if not account or not account.get('email_verified'):
        return account
    email = account['email']
    targets = [email, email.rsplit('@', 1)[-1]]
    rules = accounts.database.premium_domains.find({'_id': {'$in': targets}})
    if rule_access(account, {row['_id']: row['revision'] for row in rules}):
        return {**account, 'rule_premium': True}
    return account


def no_active_trial(at):
    return {'$or': [{'premium_trial_through': {'$exists': False}},
                    {'premium_trial_through': {'$lt': singapore_date(at).isoformat()}}]}


class TrialRepository:
    def __init__(self, accounts):
        self.accounts = accounts

    def lookup(self, email: str):
        return self.accounts.find({'email': email, 'email_verified': True},
                                  {'_id': 0, 'id': 1, 'provider': 1, 'premium_trial_through': 1})

    def grant(self, account_id: str, through: date, *, request_id=None, email=None, actor=None,
              submitted_at=None, source=None) -> bool:
        at = now()
        if through < singapore_date(at):
            raise ValueError('Choose today or a later date in Singapore.')
        changes = {'premium_trial_through': through.isoformat()}
        guard = {}
        if actor:
            changes.update({'admin_grant.actor': actor, 'admin_grant.at': at,
                            'admin_grant.source': source})
        if email:
            guard.update({'email': email, 'deletion': {'$exists': False}})
        if submitted_at:
            changes['admin_grant.submitted_at'] = submitted_at
            guard['admin_grant.submitted_at'] = {'$not': {'$gte': submitted_at}}
        if request_id:
            changes['admin_grant.request_id'] = request_id
            guard['admin_grant.request_id'] = {'$ne': request_id}
        return self.accounts.update_one(
            {'id': account_id, 'email_verified': True, 'account_type': {'$ne': 'premium'},
             'billing': {'$exists': False}, **no_active_trial(at), **guard},
            {'$set': changes},
        ).modified_count == 1

    def revoke(self, account_id: str, through: date) -> bool:
        return self.accounts.update_one(
            {'id': account_id, 'email_verified': True, 'premium_trial_through': through.isoformat()},
            {'$unset': {'premium_trial_through': ''}},
        ).modified_count == 1


class PremiumInviteRepository:
    def __init__(self, accounts):
        self.accounts = accounts
        self.invites = accounts.database.premium_invites

    def add(self, emails: list[str], welcome: WelcomeVersion):
        for email in emails:
            self.invites.update_one({'_id': email}, {'$set': {'welcome': welcome}, '$setOnInsert': {'created_at': now()}},
                                    upsert=True)

    def listing(self):
        for invite in self.invites.find().sort('_id', 1):
            claimed = self.accounts.find_one({'email': invite['_id'], 'premium_welcome': {'$exists': True}}, {'_id': 1})
            yield invite['_id'], invite['welcome'], claimed is not None

    def remove(self, emails: list[str]):
        self.invites.delete_many({'_id': {'$in': emails}})
        return self.accounts.update_many(
            {'email': {'$in': emails}, 'premium_welcome': {'$exists': True}, 'premium_trial_through': OPEN_ENDED},
            {'$unset': {'premium_trial_through': '', 'premium_welcome': '', 'premium_welcome_version': ''}},
        ).modified_count

    def claim(self, account: dict) -> dict:
        if 'premium_welcome' in account:
            return account
        invite = self.invites.find_one({'_id': account.get('email')})
        if not invite or account.get('excluded_invite') == invite['created_at']:
            return account
        return self.accounts.find_one_and_update(
            {'id': account['id'], 'email_verified': True, 'premium_welcome': {'$exists': False},
             'excluded_invite': {'$ne': invite['created_at']},
             'billing.subscription_state': {'$nin': ['active', 'incomplete', 'payment_required']}},
            {'$set': {'premium_trial_through': OPEN_ENDED, 'premium_welcome': 'pending',
                      'premium_welcome_version': invite['welcome']}},
            return_document=ReturnDocument.AFTER,
        ) or account

    def welcome_seen(self, account_id: str):
        self.accounts.update_one({'id': account_id, 'premium_welcome': 'pending'},
                                 {'$set': {'premium_welcome': 'seen'}})


class BillingRepository:
    def __init__(self, accounts):
        self.accounts = accounts
        self.accounts.create_index('billing.customer_id', unique=True,
                                   partialFilterExpression={'billing.customer_id': {'$type': 'string'}})

    def by_owner(self, owner: str):
        return with_premium_rules(self.accounts, self.accounts.find_one({'owner': owner, 'email_verified': True}))

    def by_customer(self, customer: str, livemode: bool):
        return self.accounts.find_one({'billing.customer_id': customer, 'billing.livemode': livemode,
                                       'email_verified': True})

    def reserve_customer(self, account: dict, livemode: bool) -> bool:
        return self.accounts.update_one(
            {'id': account['id'], 'email_verified': True, 'account_type': {'$ne': 'premium'},
             'billing.customer_id': {'$exists': False}, 'billing_customer_pending': account.get('billing_customer_pending'),
             **not_deleting(), **no_active_trial(now())},
            {'$set': {'billing_customer_pending': {'livemode': livemode, 'started_at': now()}}},
        ).matched_count == 1

    def link_customer(self, account_id: str, customer: str, livemode: bool, *, closing: str | None = None) -> bool:
        guard = (not_deleting() if closing is None else
                 {'billing_closing.claim': closing, 'billing_closing.expires_at': {'$gt': now()}})
        return self.accounts.update_one(
            {'id': account_id, 'email_verified': True, **guard,
             'billing.customer_id': {'$exists': False}, 'billing_customer_pending.livemode': livemode},
            {'$set': {'billing': {'customer_id': customer, 'livemode': livemode,
                                  'subscription_state': 'none', 'revision': 0}},
             '$unset': {'billing_customer_pending': ''}},
        ).matched_count == 1

    def remember_customer(self, account_id: str, customer: str, livemode: bool) -> bool:
        """Hand a late response to the pending deletion before it takes its final snapshot."""
        self.accounts.update_one(
            {'id': account_id, 'deletion': {'$exists': False}, 'billing_customer_pending.livemode': livemode,
             'billing_customer_pending.customer_id': None, 'billing.customer_id': {'$exists': False}},
            {'$set': {'billing_customer_pending.customer_id': customer}},
        )
        return self.accounts.find_one({'id': account_id, 'deletion': {'$exists': False}}, {'_id': 1}) is not None

    def claim_sync(self, customer: str, livemode: bool):
        return self.accounts.find_one_and_update(
            {'billing.customer_id': customer, 'billing.livemode': livemode, 'email_verified': True},
            {'$inc': {'billing.revision': 1}},
            return_document=ReturnDocument.AFTER,
        )

    def save_subscription(self, account, state: SubscriptionState):
        billing = account['billing']
        return self.accounts.find_one_and_update(
            {'id': account['id'], 'email_verified': True, 'billing.customer_id': billing['customer_id'],
             'billing.livemode': billing['livemode'], 'billing.synced_revision': {'$not': {'$gte': billing['revision']}}},
            {'$set': {'billing.subscription_state': state, 'billing.synced_revision': billing['revision']}},
            return_document=ReturnDocument.AFTER,
        )

    def release_free_override(self, account_id: str, session_id: str):
        self.accounts.update_one(
            {'id': account_id, 'dev_account_type_override': 'free', 'billing.checkout.session_id': session_id,
             'billing.subscription_state': 'none'},
            {'$unset': {'dev_account_type_override': ''}},
        )

    def reserve_checkout(self, account_id: str, prior: CheckoutAttempt | None, attempt: CheckoutAttempt) -> bool:
        return self.accounts.update_one(
            {**not_deleting(), 'id': account_id, 'email_verified': True, 'account_type': {'$ne': 'premium'},
             'billing.subscription_state': 'none', 'billing.checkout.key': prior.key if prior else None,
             'billing.checkout.session_id': prior.session_id if prior else None},
            {'$set': {'billing.checkout': asdict(attempt)}},
        ).matched_count == 1

    def save_checkout(self, account_id: str, key: str, session_id: str) -> bool:
        return self.accounts.update_one(
            {**not_deleting(), 'id': account_id, 'email_verified': True, 'account_type': {'$ne': 'premium'},
             'billing.subscription_state': 'none', 'billing.checkout.key': key,
             'billing.checkout.session_id': None},
            {'$set': {'billing.checkout.session_id': session_id}},
        ).matched_count == 1

    def add_week_checkout(self, account_id: str, customer: str, checkout: PendingWeekCheckout) -> bool:
        return self.accounts.update_one(
            {**not_deleting(), 'id': account_id, 'email_verified': True, 'billing.customer_id': customer,
             f'billing.week_checkouts.{MAX_PENDING_WEEK_CHECKOUTS - 1}': {'$exists': False}},
            {'$push': {'billing.week_checkouts': asdict(checkout)}},
        ).matched_count == 1

    def settle_week_checkout(self, account_id: str, session_id: str, quantity: int) -> bool:
        update = {'$pull': {'billing.week_checkouts': {'session_id': session_id}}}
        if quantity:
            update['$inc'] = {'week_tokens.balance': quantity}
        return self.accounts.update_one({'id': account_id, 'billing.week_checkouts.session_id': session_id},
                                        update).modified_count == 1


class PurchaseInterestRepository:
    def __init__(self, database):
        self.clicks = database.purchase_interest
        self.accounts = database.accounts

    def record(self, account_id: str, kind: str, quantity: int | None) -> bool:
        key = {'_id': ObjectId(), 'account_id': account_id}
        at = now()
        try:
            self.clicks.insert_one({**key, 'kind': kind, 'quantity': quantity, 'created_at': at,
                                    'expires_at': at + timedelta(minutes=5)})
        finally:
            active = self.accounts.find_one({'id': account_id, **not_deleting()}, {'_id': 1})
            if not active:
                self.clicks.delete_one(key)
        if not active:
            return False
        return bool(self.clicks.update_one({**key, 'expires_at': {'$gt': now()}},
                                           {'$unset': {'expires_at': ''}}).matched_count)


class WeekTokenRepository:
    def __init__(self, accounts):
        self.accounts = accounts

    def grant_monthly(self, account: dict, livemode: bool | None) -> dict:
        at = now()
        if not monthly_grant_due(account, livemode, at):
            return account
        query = {'id': account['id'], 'email_verified': True}
        month = singapore_month(at)
        return self.accounts.find_one_and_update(
            {**query, 'premium_trial_through': account.get('premium_trial_through'),
             'week_tokens.monthly_grant': {'$not': {'$gte': month}}},
            {'$inc': {'week_tokens.balance': 1}, '$set': {'week_tokens.monthly_grant': month}},
            return_document=ReturnDocument.AFTER,
        ) or self.accounts.find_one(query)

    def spend(self, account_id: str, key: str, starts_on: date | None = None) -> dict | None:
        query = {'id': account_id, 'email_verified': True}
        while account := self.accounts.find_one(query):
            if key in account.get('week_tokens', {}).get('receipts', []):
                return account
            if week_token_balance(account) < 1:
                return None
            today = singapore_date(now())
            access = extended_access(premium_acc_access(account), max(today, starts_on or today))
            spent = self.accounts.find_one_and_update(
                {**query, 'week_tokens.balance': {'$gte': 1}, 'week_tokens.receipts': {'$ne': key},
                 'premium_acc_access': account.get('premium_acc_access')},
                {'$inc': {'week_tokens.balance': -1}, '$set': {'premium_acc_access': access.isoformat()},
                 '$push': {'week_tokens.receipts': {'$each': [key], '$slice': -MAX_WEEK_RECEIPTS}}},
                return_document=ReturnDocument.AFTER,
            )
            if spent:
                return spent
        return None
