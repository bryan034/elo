from dataclasses import asdict

from pymongo import ReturnDocument

from app.domain.billing import (
    MAX_PENDING_WEEK_CHECKOUTS, CheckoutAttempt, PendingWeekCheckout, SubscriptionState, week_token_balance,
)

MAX_WEEK_RECEIPTS = 200


class BillingRepository:
    def __init__(self, accounts):
        self.accounts = accounts
        self.accounts.create_index('billing.customer_id', unique=True,
                                   partialFilterExpression={'billing.customer_id': {'$type': 'string'}})

    def by_owner(self, owner: str):
        return self.accounts.find_one({'owner': owner, 'email_verified': True})

    def by_customer(self, customer: str, livemode: bool):
        return self.accounts.find_one({'billing.customer_id': customer, 'billing.livemode': livemode,
                                       'email_verified': True})

    def link_customer(self, account_id: str, customer: str, livemode: bool):
        self.accounts.update_one({'id': account_id, 'email_verified': True, 'account_type': {'$ne': 'premium'},
                                  'billing.customer_id': {'$exists': False}},
                                 {'$set': {'billing': {'customer_id': customer, 'livemode': livemode,
                                                       'subscription_state': 'none', 'revision': 0}}})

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

    def reserve_checkout(self, account_id: str, prior: CheckoutAttempt | None, attempt: CheckoutAttempt) -> bool:
        return self.accounts.update_one(
            {'id': account_id, 'email_verified': True, 'account_type': {'$ne': 'premium'},
             'billing.subscription_state': 'none', 'billing.checkout.key': prior.key if prior else None,
             'billing.checkout.session_id': prior.session_id if prior else None},
            {'$set': {'billing.checkout': asdict(attempt)}},
        ).matched_count == 1

    def save_checkout(self, account_id: str, key: str, session_id: str) -> bool:
        return self.accounts.update_one(
            {'id': account_id, 'email_verified': True, 'account_type': {'$ne': 'premium'},
             'billing.subscription_state': 'none', 'billing.checkout.key': key,
             'billing.checkout.session_id': None},
            {'$set': {'billing.checkout.session_id': session_id}},
        ).matched_count == 1

    def add_week_checkout(self, account_id: str, customer: str, checkout: PendingWeekCheckout) -> bool:
        return self.accounts.update_one(
            {'id': account_id, 'email_verified': True, 'billing.customer_id': customer,
             f'billing.week_checkouts.{MAX_PENDING_WEEK_CHECKOUTS - 1}': {'$exists': False}},
            {'$push': {'billing.week_checkouts': asdict(checkout)}},
        ).matched_count == 1

    def settle_week_checkout(self, account_id: str, session_id: str, quantity: int) -> bool:
        update = {'$pull': {'billing.week_checkouts': {'session_id': session_id}}}
        if quantity:
            update['$inc'] = {'week_tokens.balance': quantity}
        return self.accounts.update_one({'id': account_id, 'billing.week_checkouts.session_id': session_id},
                                        update).modified_count == 1


class WeekTokenRepository:
    def __init__(self, accounts):
        self.accounts = accounts

    def spend(self, account_id: str, key: str) -> int | None:
        projection = {'_id': 0, 'week_tokens.balance': 1}
        spent = self.accounts.find_one_and_update(
            {'id': account_id, 'email_verified': True, 'week_tokens.balance': {'$gte': 1},
             'week_tokens.receipts': {'$ne': key}},
            {'$inc': {'week_tokens.balance': -1},
             '$push': {'week_tokens.receipts': {'$each': [key], '$slice': -MAX_WEEK_RECEIPTS}}},
            projection=projection, return_document=ReturnDocument.AFTER,
        ) or self.accounts.find_one({'id': account_id, 'email_verified': True, 'week_tokens.receipts': key},
                                    projection)
        return week_token_balance(spent) if spent else None
