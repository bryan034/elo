"""Mailbox proof for one expert application, independent of account credentials."""
from datetime import UTC, timedelta
from secrets import compare_digest, randbelow, token_urlsafe

from fastapi import HTTPException
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.core.mail import normalize_work_email
from app.core.security import keyed, now

MAX_ATTEMPTS = 5
UNAVAILABLE = 'This code is no longer valid. Request a new work email code.'
LOCKED = 'Too many incorrect attempts. Wait a minute, then request a new work email code.'


def permitted_work_email(value, settings):
    email = normalize_work_email(value)
    if not settings.permits(email):
        raise HTTPException(422, 'Enter a valid work email address.')
    return email


class ExpertEmailRepository:
    def __init__(self, database, verification):
        self.challenges = database.expert_email_challenges
        self.challenges.create_index('expires_at', expireAfterSeconds=0)
        self.verification = verification

    @staticmethod
    def identity(secret, account_id, verification_id, email):
        record_id = keyed(secret, 'expert-email', account_id, str(verification_id))
        return record_id, keyed(secret, record_id, email)

    @staticmethod
    def receipt(challenge, email):
        local, domain = email.split('@', 1)
        return {'challenge_id': challenge['challenge_id'], 'masked_email': local[:1] + '***@' + domain,
                'expires_at': challenge['expires_at'].replace(tzinfo=UTC),
                'resend_at': challenge['resend_at'].replace(tzinfo=UTC)}

    def send(self, account_id, data, settings, mailer):
        email = permitted_work_email(data.email, settings)
        secret = settings.otp_secret
        record_id, context = self.identity(secret, account_id, data.verification_id, email)
        timestamp = now()
        challenge_id = token_urlsafe(32)
        code = f'{randbelow(1000000):06d}'
        record = {'_id': record_id, 'context': context, 'challenge_id': challenge_id,
                  'code_hash': keyed(secret, context, challenge_id, code), 'attempts': 0, 'delivered': False,
                  'resend_at': timestamp + timedelta(seconds=60), 'expires_at': timestamp + timedelta(minutes=10)}
        try:
            previous = self.challenges.find_one_and_replace({'_id': record_id, '$or': [
                {'resend_at': {'$lte': timestamp}},
                {'context': {'$ne': context}, 'delivered': True},
            ]}, record, upsert=True)
        except DuplicateKeyError:
            pending = self.challenges.find_one({'_id': record_id, 'context': context, 'delivered': True,
                                                'expires_at': {'$gt': now()}})
            if pending and pending['attempts'] < MAX_ATTEMPTS:
                return self.receipt(pending, email)
            raise HTTPException(429, 'Wait a minute before requesting another work email code.') from None

        claim = {'_id': record_id, 'challenge_id': challenge_id}
        try:
            self.verification.limit(secret, 'expert-email-account', account_id, 5)
            self.verification.limit(secret, 'expert-email-recipient', email, 5)
            if mailer is None:
                raise HTTPException(503, 'We couldn’t send your work email code. Try again in a few minutes.')
            mailer.send_expert_email_code(email, code)
        except Exception:
            if previous and previous['delivered'] and previous['context'] == context:
                self.challenges.replace_one(claim, previous)
            else:
                self.challenges.delete_one(claim)
            raise
        sent = self.challenges.find_one_and_update(claim, {'$set': {'delivered': True}},
                                                   return_document=ReturnDocument.AFTER)
        if sent is None:
            raise HTTPException(409, UNAVAILABLE)
        return self.receipt(sent, email)

    def verify(self, account_id, data, settings):
        email = permitted_work_email(data.email, settings)
        secret = settings.otp_secret
        record_id, context = self.identity(secret, account_id, data.verification_id, email)
        code_hash = keyed(secret, context, data.challenge_id, data.code)
        proof = keyed(secret, 'expert-email-receipt', code_hash)
        active = {'_id': record_id, 'context': context, 'challenge_id': data.challenge_id,
                  'delivered': True, 'expires_at': {'$gt': now()}}
        pending = {**active, 'attempts': {'$lt': MAX_ATTEMPTS}}
        consumed = self.challenges.update_one({**pending, 'code_hash': code_hash},
                                              {'$set': {'proof': proof}, '$unset': {'code_hash': ''}})
        if consumed.matched_count:
            return {'verified': True}
        failed = self.challenges.find_one_and_update(
            {**pending, 'code_hash': {'$exists': True, '$ne': code_hash}}, {'$inc': {'attempts': 1}},
            return_document=ReturnDocument.AFTER)
        if failed and failed['attempts'] < MAX_ATTEMPTS:
            raise HTTPException(400, 'That code didn’t match. Check your latest work email and try again.')
        latest = failed or self.challenges.find_one(active)
        if latest and latest['attempts'] >= MAX_ATTEMPTS:
            raise HTTPException(429, LOCKED)
        if latest and compare_digest(latest.get('proof', ''), proof):
            return {'verified': True}
        raise HTTPException(409, UNAVAILABLE)
