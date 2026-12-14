import logging
import re
import unicodedata
from datetime import UTC, datetime, timedelta
from time import time_ns
from uuid import uuid4

from elo_shared.runtime import Problem, digest
from elo_shared.skills import ALIASES, resolve
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from starlette.concurrency import run_in_threadpool

from app.schedules import save_revision
from app.schemas import MAX_DISCUSSION_SKILLS, SKILLS, ApplicationView, ExpertProfile, VerifyEmail

logger = logging.getLogger(__name__)
RETENTION = timedelta(days=30)
SKILL_MENTION = re.compile(
    r'(?<!\w)(?:' + '|'.join(map(re.escape, sorted(ALIASES, key=len, reverse=True))) + r')(?!\w)',
    re.IGNORECASE,
)


def discussion_skills(topics):
    skills = []
    for phrase in re.split(r'[,;\n]', unicodedata.normalize('NFKC', topics)):
        phrase = ' '.join(phrase.split())
        for match in SKILL_MENTION.finditer(phrase):
            name = match.group()
            if name != phrase and (name in {'excel', 'react'} or name.casefold() == 'testing'):
                continue
            skill_id = resolve(name)
            if skill_id and skill_id not in skills:
                skills.append(skill_id)
                if len(skills) == MAX_DISCUSSION_SKILLS:
                    return skills
    return skills


def changed():
    return Problem('This application has changed. Refresh it before continuing.', 409, 'application_changed')


def assignment_conflict():
    return Problem('This account already has an expert listing or an application in progress.', 409, 'expert_assignment')


def owner_action(command):
    payload = command.model_dump(mode='json', exclude={'code'})
    # Keep pre-topic mutation receipts replayable across the rollout.
    if 'details' in payload and payload['details']['discussion_topics'] is None:
        del payload['details']['discussion_topics']
    return {
        'id': str(command.mutation_id),
        'payload': digest([type(command).__name__, payload]),
    }


def replay(row, command):
    last = row.get('last_action')
    if last is None or last['id'] != str(command.mutation_id):
        return False
    if last != owner_action(command):
        raise Problem('Use a new request ID when changing the application.', 409, 'mutation_reused')
    return True


def application_view(row, status):
    return ApplicationView(
        status=status, version=row['version'], details=row.get('details'), email_verified=bool(row.get('verified_at')),
        challenge=row.get('challenge'), reason=row.get('reason'), skills=list(SKILLS.values()),
    )


def review_view(row):
    return {
        'account_id': row['_id'], 'version': row['version'], 'details': row['details'],
        'skills': [SKILLS[key] for key in row['details']['skill_ids'] if key in SKILLS],
        'status': 'submitted' if row['status'] == 'approving' else row['status'],
        'submitted_at': row['submitted_at'], 'email_verified_at': row['verified_at'],
        'reason': row.get('reason'), 'expert_id': row.get('expert_id'),
    }


class Applications:
    def __init__(self, database):
        self.records = database.expert_applications
        self.experts = database.experts

    def ensure_indexes(self):
        self.records.create_index([('status', 1), ('submitted_at', 1), ('_id', 1)])
        self.records.create_index('expires_at', expireAfterSeconds=0)

    def listing(self, account_id):
        return self.experts.find_one({'account_id': account_id}, {'active': 1, 'verified': 1},
                                     sort=[('active', -1), ('verified', -1)])

    def read(self, account_id, *, summary=False):
        listing = self.listing(account_id)
        if listing:
            status = 'approved' if listing.get('verified') else 'listed'
            if not listing['active']:
                status = 'inactive'
            if summary:
                return status
            if not listing.get('verified'):
                return application_view({'version': 0}, status)
        fields = {'status': 1, 'version': 1, 'expires_at': 1} if summary else None
        row = self.current(account_id, fields)
        if not listing:
            status = 'submitted' if row['status'] == 'approving' else row['status']
        return status if summary else application_view(row, status)

    def current(self, account_id, fields=None):
        row = self.records.find_one({'_id': account_id}, fields)
        if row and row.get('expires_at') and row['expires_at'] <= datetime.now(UTC):
            self.records.delete_one({'_id': account_id, 'expires_at': row['expires_at'], 'version': row['version']})
            row = self.records.find_one({'_id': account_id}, fields)
        if row and row['status'] == 'assigning':
            raise changed()
        if row and row.get('expert_id') and row['details'].get('mobile'):
            inactive = {'_id': row['expert_id'], 'account_id': account_id, 'active': False}
            if self.experts.find_one(inactive, {'_id': 1}):
                self.clear_mobile(account_id, row['expert_id'])
                row['details']['mobile'] = None
        return row or {'_id': account_id, 'version': 0, 'status': 'none'}

    def clear_mobile(self, account_id, expert_id):
        self.records.update_one({'_id': account_id, 'expert_id': expert_id}, {'$set': {'details.mobile': None}})

    def put_expert(self, expert_id, command):
        existing = self.experts.find_one({'_id': expert_id})
        if existing:
            if existing['account_id'] != command.account_id:
                raise assignment_conflict()
            verified = existing.get('verified', False)
            fields = command.model_dump(exclude_unset=verified)
            if verified:
                if any(key in fields and fields[key] != existing[key] for key in ExpertProfile.model_fields):
                    raise Problem('Changes to a verified expert profile require a new review.', 409, 'review_required')
                if not existing['active'] or not command.active:
                    self.clear_mobile(command.account_id, expert_id)
            return self.experts.find_one_and_update({'_id': expert_id, 'account_id': command.account_id},
                                                    {'$set': fields}, return_document=ReturnDocument.AFTER)

        # Reserve the same account key as a first draft until the curated listing is visible.
        claim = {'_id': command.account_id, 'status': 'assigning', 'assignment_id': str(uuid4())}
        try:
            self.records.insert_one({**claim, 'version': 0, 'expires_at': datetime.now(UTC) + timedelta(minutes=1)})
        except DuplicateKeyError:
            raise assignment_conflict() from None
        try:
            if self.listing(command.account_id):
                raise assignment_conflict()
            expert = {'_id': expert_id, **command.model_dump()}
            self.experts.insert_one(expert)
            return expert
        except DuplicateKeyError:
            raise assignment_conflict() from None
        finally:
            self.records.delete_one(claim)

    def prepare(self, account_id, command, allowed=('draft',)):
        row = self.current(account_id)
        if replay(row, command):
            return None
        if row['version'] != command.expected_version or row['status'] not in allowed:
            raise changed()
        if self.listing(account_id):
            raise assignment_conflict()
        return row

    def save(self, previous, command, **changes):
        updated = {**previous, **changes, 'last_action': owner_action(command)}
        if updated['status'] == 'draft':
            updated['expires_at'] = datetime.now(UTC) + RETENTION
        else:
            updated.pop('expires_at', None)
        new = not previous['version']
        # An expired application's old review version must never match a new submission.
        if save_revision(self.records, None if new else previous, updated, initial_version=time_ns() // 1_000_000):
            if new and self.listing(previous['_id']):
                self.records.delete_one({'_id': previous['_id'], 'version': updated['version']})
                raise assignment_conflict()
            return application_view(updated, updated['status'])
        if replay(self.current(previous['_id']), command):
            return self.read(previous['_id'])
        raise changed()

    def draft(self, account_id, command):
        row = self.prepare(account_id, command, ('none', 'draft', 'declined'))
        if row is None:
            return self.read(account_id)
        details = command.details.model_dump()
        if details['discussion_topics']:
            details['skill_ids'] = discussion_skills(details['discussion_topics'])
        old = row.get('details', {})
        if any(old.get(key) != details[key] for key in ('work_email', 'organisation')):
            row.update(verification_id=str(uuid4()), challenge=None, verified_at=None)
        for key in ('decision', 'decided_at', 'reason', 'submitted_at', 'adult_attested'):
            row.pop(key, None)
        return self.save(row, command, status='draft', details=details)

    async def email(self, account, command, client):
        row = await run_in_threadpool(self.prepare, account['id'], command)
        if row is None:
            return await run_in_threadpool(self.read, account['id'])
        email = row['details']['work_email']
        if not email:
            raise Problem('Save your work email address first.', 422, 'work_email')
        if row.get('verified_at'):
            raise changed()
        payload = {'email': email, 'verification_id': row['verification_id']}
        verify = isinstance(command, VerifyEmail)
        if verify:
            if not row.get('challenge') or row['challenge']['challenge_id'] != command.challenge_id:
                raise Problem('Use the latest code sent to your work email.', 409, 'code_expired')
            payload.update(challenge_id=command.challenge_id, code=command.code)
        elif row.get('challenge') and row['challenge']['resend_at'] > datetime.now(UTC):
            raise Problem('Wait a minute before requesting another code.', 429, 'code_limit')
        challenge = await client.request(account['token'], payload)
        return await run_in_threadpool(self.save, row, command, challenge=challenge,
                                       verified_at=datetime.now(UTC) if verify else None)

    def submit(self, account_id, command):
        row = self.prepare(account_id, command)
        if row is None:
            return self.read(account_id)
        if not row.get('verified_at') or not row['details']['work_email']:
            raise Problem('Verify your work email before submitting.', 409, 'verification_required')
        return self.save(row, command, status='submitted', submitted_at=datetime.now(UTC), adult_attested=True)

    def queue(self, operator_id):
        pending = self.records.find(
            {'status': 'submitted', '_id': {'$ne': operator_id}},
            {'version': 1, 'submitted_at': 1, 'details.name': 1, 'details.role': 1, 'details.organisation': 1},
        ).sort([('submitted_at', 1), ('_id', 1)]).limit(100)
        return [{'account_id': row['_id'], 'version': row['version'], 'submitted_at': row['submitted_at'],
                 **row['details']} for row in pending]

    def review(self, account_id):
        row = self.current(account_id)
        if row['status'] not in ('submitted', 'approving', 'approved', 'declined'):
            raise Problem('Application not found.', 404, 'application_not_found')
        return review_view(row)

    def decide(self, account_id, operator_id, command):
        if account_id == operator_id:
            raise Problem('Another operator must review your application.', 403, 'self_review')
        receipt = {'id': str(command.mutation_id), 'operator_id': operator_id, 'payload': digest(command.model_dump(mode='json'))}
        row = self.current(account_id)
        if row.get('decision') != receipt:
            if row['status'] != 'submitted' or row['version'] != command.expected_version:
                raise changed()
            updated = {**row, 'decision': receipt, 'decided_at': datetime.now(UTC), 'reason': command.reason}
            if command.decision == 'approve':
                if self.listing(account_id):
                    raise assignment_conflict()
                updated.update(status='approving', expert_id=str(uuid4()))
            else:
                updated.update(status='declined', expires_at=datetime.now(UTC) + RETENTION)
            if save_revision(self.records, row, updated):
                row = updated
            else:
                row = self.current(account_id)
                if row.get('decision') != receipt:
                    raise changed()
        if row['status'] == 'approving':
            self.publish(row)
        return {
            'account_id': account_id, 'version': row['version'], 'status': row['status'],
            'reason': row['reason'], 'expert_id': row.get('expert_id'),
        }

    def publish(self, row):
        expert_id = row['expert_id']
        fields = {key: row['details'][key] for key in (*ExpertProfile.model_fields, 'years_experience', 'skill_ids')}
        fields['bio'] = row['details'].get('bio', '')
        fields['discussion_topics'] = row['details'].get('discussion_topics')
        assignment = {'_id': expert_id, 'account_id': row['_id'], 'verified': True}
        try:
            self.experts.update_one(
                assignment, {'$setOnInsert': {**fields, 'active': True, 'aliases': []}}, upsert=True,
            )
        except DuplicateKeyError:
            if not self.experts.find_one(assignment, {'_id': 1}):
                raise assignment_conflict() from None
        self.records.update_one({'_id': row['_id'], 'status': 'approving', 'expert_id': expert_id},
                                {'$set': {'status': 'approved'}})
        row['status'] = 'approved'

    def recover(self):
        for row in self.records.find({'status': 'approving'}):
            try:
                self.publish(row)
            except Problem:
                logger.warning('An expert application is still awaiting publication.')
