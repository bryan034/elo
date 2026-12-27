import logging
from datetime import UTC, datetime, timedelta
from time import time_ns
from uuid import uuid4

from elo_shared.runtime import Problem, digest
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from starlette.concurrency import run_in_threadpool

from app.schedules import save_revision
from app.schemas import SKILLS, ApplicationView, ExpertProfile, VerifyEmail, custom_skill_view

logger = logging.getLogger(__name__)
RETENTION = timedelta(days=30)


def changed():
    return Problem('This application has changed. Refresh it before continuing.', 409, 'application_changed')


def assignment_conflict():
    return Problem('This account already has an expert listing or an application in progress.', 409, 'expert_assignment')


def owner_action(command):
    return {
        'id': str(command.mutation_id),
        'payload': digest([type(command).__name__, command.model_dump(mode='json', exclude={'code'})]),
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
        'skills': [SKILLS[key] for key in row['details']['skill_ids'] if key in SKILLS]
        + [custom_skill_view(name) for name in row['details'].get('custom_skills', [])],
        'status': 'submitted' if row['status'] == 'approving' else row['status'],
        'submitted_at': row['submitted_at'], 'email_verified_at': row['verified_at'],
        'reason': row.get('reason'), 'expert_id': row.get('expert_id'),
    }


class Applications:
    def __init__(self, database, erasures):
        self.records = database.expert_applications
        self.experts = database.experts
        self.erasures = erasures

    def ensure_indexes(self):
        self.records.create_index([('status', 1), ('submitted_at', 1), ('_id', 1)])
        self.records.create_index('expires_at', expireAfterSeconds=0)
        self.records.create_index('publish_by', sparse=True)
        self.experts.create_index('publication_id', sparse=True)

    def listing(self, account_id):
        return self.experts.find_one({'account_id': account_id, 'publication_id': {'$exists': False}},
                                     {'active': 1, 'verified': 1},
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
        fields = {'status': 1, 'version': 1, 'expires_at': 1, 'publish_by': 1} if summary else None
        row = self.current(account_id, fields)
        if not listing:
            status = 'submitted' if row['status'] == 'approving' else row['status']
        return status if summary else application_view(row, status)

    def current(self, account_id, fields=None):
        row = self.records.find_one({'_id': account_id}, fields)
        if row and row.get('expires_at') and row['expires_at'] <= datetime.now(UTC):
            self.records.delete_one({'_id': account_id, 'expires_at': row['expires_at'], 'version': row['version']})
            row = self.records.find_one({'_id': account_id}, fields)
        if row and (row['status'] == 'assigning' or not self.erasures.publish(self.records, row, account_id)):
            raise changed()
        if row and row.get('expert_id') and row['details'].get('mobile'):
            inactive = {'_id': row['expert_id'], 'account_id': account_id, 'active': False,
                        'publication_id': {'$exists': False}}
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
            update = {'$set': fields}
            if verified:
                if any(key in fields and fields[key] != existing[key] for key in ExpertProfile.model_fields):
                    raise Problem('Changes to a verified expert profile require a new review.', 409, 'review_required')
                if existing.get('publication_id') and fields.get('active'):
                    raise changed()
                if not command.active:
                    update['$unset'] = {'publication_id': ''}
                if not command.active or (not existing['active'] and not existing.get('publication_id')):
                    self.clear_mobile(command.account_id, expert_id)
            saved = self.experts.find_one_and_update({'_id': expert_id, 'account_id': command.account_id},
                                                     update, return_document=ReturnDocument.AFTER)
            if saved is None:
                raise changed()
            return saved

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
        if save_revision(self.records, None if new else previous, updated, initial_version=time_ns() // 1_000_000):
            if new and not self.erasures.publish(self.records, updated, previous['_id']):
                raise changed()
            if new and self.listing(previous['_id']):
                self.records.delete_one({'_id': previous['_id'], 'version': updated['version']})
                raise assignment_conflict()
            return application_view(updated, updated['status'])
        if replay(self.current(previous['_id']), command):
            return self.read(previous['_id'])
        raise changed()

    def draft(self, account_id, command, publish_by):
        row = self.prepare(account_id, command, ('none', 'draft', 'declined'))
        if row is None:
            return self.read(account_id)
        if not row['version']:
            row['publish_by'] = publish_by
        details = command.details.model_dump()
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
            raise Problem('Save your email address first.', 422, 'work_email')
        if row.get('verified_at'):
            raise changed()
        payload = {'email': email, 'verification_id': row['verification_id']}
        verify = isinstance(command, VerifyEmail)
        if verify:
            if not row.get('challenge') or row['challenge']['challenge_id'] != command.challenge_id:
                raise Problem('Use the latest code sent to your email.', 409, 'code_expired')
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
        if not row['details'].get('linkedin_url'):
            raise Problem('Add your LinkedIn profile before submitting.', 422, 'linkedin_required')
        if not row['details'].get('bio') or not (row['details']['skill_ids'] or row['details'].get('custom_skills')):
            raise Problem('Describe how you can help and choose at least one skill before submitting.', 422, 'profile_incomplete')
        if not row.get('verified_at') or not row['details']['work_email']:
            raise Problem('Verify your email before submitting.', 409, 'verification_required')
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
        elif row['status'] == 'approved':
            staged = self.experts.find_one({'_id': row['expert_id'], 'account_id': account_id,
                                            'publication_id': {'$exists': True}})
            if staged:
                self.finish_publication(staged)
        return {
            'account_id': account_id, 'version': row['version'], 'status': row['status'],
            'reason': row['reason'], 'expert_id': row.get('expert_id'),
        }

    def publish(self, row):
        expert_id = row['expert_id']
        source = {'_id': row['_id'], 'expert_id': expert_id, 'status': {'$in': ['approving', 'approved']}}
        if not self.records.find_one(source, {'_id': 1}):
            raise changed()
        fields = {key: row['details'][key] for key in (*ExpertProfile.model_fields, 'years_experience', 'skill_ids')}
        fields['bio'] = row['details'].get('bio', '')
        fields['custom_skills'] = row['details'].get('custom_skills', [])
        assignment = {'_id': expert_id, 'account_id': row['_id'], 'verified': True}
        try:
            staged = self.experts.find_one_and_update(
                assignment, {'$setOnInsert': {**fields, 'active': False, 'aliases': [], 'publication_id': str(uuid4())}},
                upsert=True, return_document=ReturnDocument.AFTER,
            )
        except DuplicateKeyError:
            staged = self.experts.find_one(assignment)
            if not staged:
                raise assignment_conflict() from None
        if not self.records.update_one(source, {'$set': {'status': 'approved'}}).matched_count:
            self.experts.delete_one(assignment)
            raise changed()
        if staged.get('publication_id'):
            self.finish_publication(staged)
        row['status'] = 'approved'

    def finish_publication(self, staged):
        target = {key: staged[key] for key in ('_id', 'account_id', 'publication_id')}
        source = self.records.find_one({'_id': staged['account_id'], 'expert_id': staged['_id']}, {'status': 1})
        if source is None:
            self.experts.delete_one(target)
            raise changed()
        if source['status'] == 'approved':
            self.experts.update_one(target, {'$set': {'active': True}, '$unset': {'publication_id': ''}})

    def recover(self):
        self.erasures.recover(self.records, '_id')
        for row in self.records.find({'status': 'approving'}):
            try:
                self.publish(row)
            except Problem:
                logger.warning('An expert application is still awaiting publication.')
        for staged in self.experts.find({'publication_id': {'$exists': True}}, {'account_id': 1, 'publication_id': 1}):
            try:
                self.finish_publication(staged)
            except Problem:
                logger.info('Cancelled an expert publication without a matching application.')
