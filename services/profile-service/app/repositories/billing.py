from dataclasses import asdict

from pymongo import ReturnDocument

from app.domain.billing import CheckoutAttempt, SubscriptionState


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
