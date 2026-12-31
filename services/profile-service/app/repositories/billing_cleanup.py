from datetime import timedelta
from uuid import uuid4

from pymongo import ReturnDocument

from app.core.security import digest, now

RETRY_DELAY = timedelta(minutes=5)
DISCOVERY_WINDOW = timedelta(days=1)


def email_digest(account_id: str, email: str) -> str:
    return digest(f'elo-billing-cleanup:{account_id}:{email}')


class BillingCleanup:
    def __init__(self, database):
        self.work = database.billing_cleanup
        self.accounts = database.accounts

    def ensure_indexes(self):
        self.work.create_index([('livemode', 1), ('next_attempt', 1)])

    def schedule(self, account, livemode, customer=None):
        """Persist the recovery key before erasure, even if Stripe never acknowledged creation."""
        at = now()
        identity = {'_id': account['id'], 'livemode': livemode,
                    'email_digest': email_digest(account['id'], account['email'])}
        if not customer:
            initial = {'check_until': at + DISCOVERY_WINDOW, 'next_attempt': at + RETRY_DELAY}
            self.work.update_one(identity, {'$setOnInsert': initial}, upsert=True)
            return
        self.work.update_one(
            {**identity, 'customer_id': {'$in': [None, customer]}},
            [{'$set': {
                'customer_id': {'$literal': customer},
                'check_until': {'$ifNull': ['$check_until', at + DISCOVERY_WINDOW]},
                'next_attempt': {'$cond': ['$customer_id', '$next_attempt', at]},
            }}], upsert=True,
        )

    def claim(self, livemode: bool, account_id=None):
        at = now()
        query = {'livemode': livemode, 'next_attempt': {'$lte': at}}
        if account_id:
            query['_id'] = account_id
        return self.work.find_one_and_update(
            query, {'$set': {'claim': uuid4().hex, 'next_attempt': at + RETRY_DELAY}},
            sort=[('next_attempt', 1)], return_document=ReturnDocument.AFTER,
        )

    def ready(self, job):
        return self.accounts.find_one({'id': job['_id']}, {'_id': 1}) is None

    @staticmethod
    def claimed(job):
        return {'_id': job['_id'], 'claim': job['claim'], 'customer_id': job.get('customer_id')}

    def confirm(self, job, customer):
        if self.accounts.find_one({'billing.customer_id': customer}, {'_id': 1}):
            return False
        matched = self.work.update_one(self.claimed(job), {'$set': {'customer_id': customer}})
        if not matched.matched_count:
            return False
        job['customer_id'] = customer
        return True

    def complete(self, job):
        query = self.claimed(job)
        if not job.get('customer_id'):
            query['check_until'] = {'$lte': now()}
        self.work.delete_one(query)
