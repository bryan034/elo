"""Erase an account from Profile and keep only the anonymous record of why it left."""
from datetime import timedelta, timezone
from pymongo import ReturnDocument
from app.core.security import digest, keyed, now
from app.repositories.billing_cleanup import BillingCleanup
from app.repositories.product_feedback import erase_feedback

FEEDBACK_HOURS = 24
BILLING_LOCK_DURATION = timedelta(minutes=5)


def not_deleting():
    return {'deletion': {'$exists': False}, 'billing_closing.expires_at': {'$not': {'$gt': now()}}}


class AccountDeletionRepository:
    def __init__(self, database):
        self.database = database
        self.feedback = database.deletion_feedback

    def recover(self):
        self.database.accounts.create_index('deletion.retry_hash', sparse=True)
        self.feedback.create_index('retry_hash', sparse=True)
        for account in self.database.accounts.find({'deletion.retry_hash': {'$exists': True}}):
            self.erase(account)
        self.feedback.update_many({'token_expires_at': {'$lte': now()}},
                                  {'$unset': {'token_hash': '', 'retry_hash': '', 'token_expires_at': ''}})

    def revoke_other_sessions(self, account_id: str, token: str):
        self.database.auth_sessions.update_many({'account_id': account_id, '_id': {'$ne': digest(token)}},
                                                {'$set': {'revoked': True}})

    def lock_billing(self, account_id: str, claim: str) -> dict | None:
        return self.database.accounts.find_one_and_update(
            {'id': account_id, 'email_verified': True, **not_deleting()},
            {'$set': {'billing_closing': {'claim': claim, 'expires_at': now() + BILLING_LOCK_DURATION}}},
            return_document=ReturnDocument.AFTER,
        )

    def unlock_billing(self, account_id: str, claim: str):
        self.database.accounts.update_one({'id': account_id, 'billing_closing.claim': claim},
                                          {'$unset': {'billing_closing': ''}})

    def begin_cleanup(self, account: dict, credential: str, claim: str):
        marker = {'retry_hash': keyed(credential, 'deletion-retry'),
                  'token_hash': digest(keyed(credential, 'deletion-feedback', account['id'])),
                  'premium': account['account_type'] == 'premium'}
        self.database.accounts.update_one(
            {'id': account['id'], 'deletion': {'$exists': False}, 'billing_closing.claim': claim,
             'billing_closing.expires_at': {'$gt': now()}},
            {'$set': {'deletion': marker}, '$unset': {'billing_closing': ''}},
        )

    def resume(self, credential: str) -> str | None:
        retry = keyed(credential, 'deletion-retry')
        pending = self.database.accounts.find_one({'deletion.retry_hash': retry})
        if pending:
            self.erase(pending)
        receipt = self.feedback.find_one({'retry_hash': retry, 'token_expires_at': {'$gt': now()}},
                                         {'_id': 1}, sort=[('deleted_at', -1)])
        if receipt:
            return keyed(credential, 'deletion-feedback', receipt['_id'])
        return None

    def open_feedback(self, account: dict):
        at = now()
        created = account.get('created_at')
        self.feedback.update_one({'_id': account['id']}, {'$setOnInsert': {
            **account['deletion'], 'user_id': account['id'], 'feedback': None,
            'account_age_days': (at - created.replace(tzinfo=created.tzinfo or timezone.utc)).days if created else None,
            'deleted_at': at, 'token_expires_at': at + timedelta(hours=FEEDBACK_HOURS),
        }}, upsert=True)

    def save_feedback(self, token: str, text: str) -> bool:
        return self.feedback.update_one(
            {'token_hash': digest(token), 'token_expires_at': {'$gt': now()}},
            {'$set': {'feedback': text}, '$unset': {'token_hash': '', 'retry_hash': '', 'token_expires_at': ''}},
        ).modified_count == 1

    def erase(self, account: dict):
        database, identifier = self.database, account['id']
        if pending := account.get('billing_customer_pending'):
            BillingCleanup(database).schedule(account, pending['livemode'], pending.get('customer_id'))
        if account['provider'] == 'local_test':
            database.accounts.update_one({'id': identifier}, {'$set': {'feedback_erasing': True}})
            erase_feedback(database, identifier)
        for name in ('profile_versions', 'profile_mutations'):
            database[name].delete_many({'owner': account['owner']})
        database.capability_mutations.delete_many({'user_id': identifier})
        database.daily_activity.delete_many({'account_id': identifier})
        database.purchase_interest.delete_many({'account_id': identifier})
        database.premium_domains.delete_one({'_id': account.get('email')})
        database.premium_invites.delete_many({'_id': account.get('email')})
        for name in ('auth_flows', 'auth_sessions', 'password_resets'):
            database[name].delete_many({'account_id': identifier})
        self.open_feedback(account)
        database.accounts.delete_one({'id': identifier, 'deletion.retry_hash': account['deletion']['retry_hash']})
