"""Erase an account from Profile and keep only the anonymous record of why it left."""
from datetime import timedelta, timezone
from secrets import token_urlsafe
from app.core.security import digest, now
from app.repositories.product_feedback import erase_feedback

FEEDBACK_HOURS = 24


class AccountDeletionRepository:
    def __init__(self, database):
        self.database = database
        self.feedback = database.deletion_feedback

    def revoke_other_sessions(self, account_id: str, token: str):
        self.database.auth_sessions.update_many({'account_id': account_id, '_id': {'$ne': digest(token)}},
                                                {'$set': {'revoked': True}})

    def open_feedback(self, account: dict) -> str:
        """Record the departing account and return the single-use token that may attach feedback to it."""
        at, token = now(), token_urlsafe(32)
        created = account.get('created_at')
        self.feedback.replace_one({'_id': account['id']}, {
            '_id': account['id'], 'user_id': account['id'], 'feedback': None,
            'account_age_days': (at - created.replace(tzinfo=created.tzinfo or timezone.utc)).days if created else None,
            'premium': account['account_type'] == 'premium', 'deleted_at': at,
            'token_hash': digest(token), 'token_expires_at': at + timedelta(hours=FEEDBACK_HOURS),
        }, upsert=True)
        return token

    def save_feedback(self, token: str, text: str) -> bool:
        return self.feedback.update_one(
            {'token_hash': digest(token), 'token_expires_at': {'$gt': now()}},
            {'$set': {'feedback': text}, '$unset': {'token_hash': '', 'token_expires_at': ''}},
        ).modified_count == 1

    def erase(self, account: dict):
        database, identifier = self.database, account['id']
        if account['provider'] == 'local_test':
            database.accounts.update_one({'id': identifier}, {'$set': {'feedback_erasing': True}})
            erase_feedback(database, identifier)
        for name in ('profile_versions', 'profile_mutations'):
            database[name].delete_many({'owner': account['owner']})
        database.capability_mutations.delete_many({'user_id': identifier})
        database.purchase_interest.delete_many({'account_id': identifier})
        database.premium_invites.delete_many({'_id': account.get('email')})
        database.accounts.delete_one({'id': identifier})
        for name in ('auth_flows', 'auth_sessions', 'password_resets'):
            database[name].delete_many({'account_id': identifier})
