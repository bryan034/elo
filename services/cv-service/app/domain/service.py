from copy import deepcopy
from datetime import datetime, timezone
import hashlib
from uuid import NAMESPACE_URL, uuid4, uuid5
from bson import BSON
from app.domain.capabilities import digest, effective_items, effective_fingerprint, skills_for, skill_id, normalized_name
from app.domain.extraction_retry import REJECTED_OUTPUT
from app.domain.errors import Conflict, CvError, IdentityNumberFound, Missing, PremiumRequired
from app.schemas.cv import validate_item_dates
from app.domain.attachments import source_fingerprint
from app.domain.storage import UploadCapacity
from app.domain.answer_capacity import reserved_bytes, release as release_answer_capacity, CAPACITY_MESSAGE
from app.domain.model_usage import ModelUsage
from app.domain.deletion import CvDeletion
from app.domain.review_summary import review_summary
from app.domain.baseline import baseline_estimates, visible_baseline_estimates
from app.domain.skill_levels import apply_skill_level_reviews
from app.schemas.cv import Mutation
from elo_shared.pii import contains_identity_number
from app.parsing.process import isolated_parse
from elo_shared.task_times import apply_task_times, stamp_task_times


REVIEW_FINISHED = {'reviewed', 'reviewed_with_gaps'}


HISTORY_LIMIT_BYTES = 12 * 1024 * 1024
OPERATIONAL_ALLOWANCE_BYTES = 8 * 1024


def now(): return datetime.now(timezone.utc).timestamp()
def iso(value): return datetime.fromtimestamp(value, timezone.utc).isoformat()


def bump(document, visible=True, *, operational=False):
    document['revision'] += 1
    operation = document.get('operation')
    if operation and operation.get('id'):
        operation['task_times'] = stamp_task_times(processing_tasks(operation), operation.get('task_times', {}))
    if visible: document['version'] += 1
    document['updated_at'] = now()
    maximum = HISTORY_LIMIT_BYTES + (OPERATIONAL_ALLOWANCE_BYTES if operational else 0)
    size = len(BSON.encode(document))
    if size > maximum:
        raise CvError('This CV has reached its saved history limit. Keep this source for history and upload a new copy.', 409)
    if not operational and size + reserved_bytes(document) > HISTORY_LIMIT_BYTES:
        raise CvError(CAPACITY_MESSAGE, 409)


PROCESSING_TASKS = (
    ('read_file', 'Read your saved file'),
    ('extract', 'Identify your experience and skills'),
    ('check', 'Check facts against your CV'),
    ('save', 'Save your CV review'),
)
_TASK_BY_STAGE = {
    'source_read': 0, 'document_parse': 0, 'model_request': 1,
    'model_repair': 1, 'extraction_validation': 2, 'publication': 3,
}


def processing_tasks(operation):
    status = operation['status']
    stage = operation.get('stage')
    if status == 'failed':
        failure_stage = (operation.get('error') or {}).get('failure_stage')
        stage = stage or (failure_stage if failure_stage in _TASK_BY_STAGE else 'source_read')
    active = len(PROCESSING_TASKS) if status == 'ready' else _TASK_BY_STAGE.get(stage, -1)
    active_status = 'pending'
    if status == 'failed':
        active_status = 'failed'
    elif status == 'processing' or operation.get('retry_at') is not None:
        active_status = 'running'
    return [
        {'id': identifier, 'label': label,
         'status': 'done' if index < active else active_status if index == active else 'pending',
         'detail': 'Refining the response…' if index == active and stage == 'model_repair' and active_status == 'running' else None}
        for index, (identifier, label) in enumerate(PROCESSING_TASKS)
    ]


def timed_processing_tasks(operation):
    tasks = processing_tasks(operation)
    apply_task_times(tasks, operation.get('task_times', {}))
    return tasks


def source_available(document):
    expiry = document.get('original_expires_at')
    return document['original_available'] and (expiry is None or expiry > now())


def summary(document):
    operation = document['operation']
    return {'id': document['_id'], 'file_name': document['file_name'], 'display_name': document.get('display_name'), 'file_type': document['file_type'],
        'tasks': timed_processing_tasks(operation),
        'status': operation['status'], 'operation_id': operation['id'], 'version': document['version'],
        'extraction_version': document['extraction_version'], 'effective_version': document['effective_version'],
        'profile_version': document['profile_version'],
        'profile_reviewed_effective_version': document.get('profile_reviewed_effective_version'),
        'created_at': iso(document['created_at']), 'updated_at': iso(document['updated_at']),
        'error': operation.get('error'), 'source_available': source_available(document),
        'unretrieved': document.get('unretrieved', [])}


def detail(document):
    items = effective_items(document)
    for item in items: item['source_fingerprint'] = source_fingerprint(item)
    apply_skill_level_reviews(document, items)
    return {**summary(document),
        'skill_estimates': visible_baseline_estimates(baseline_estimates(items)),
        'other_information': document.get('other_information', []),
        'items': items, 'skills': skills_for(items), 'original_items': document['original_items'],
        'clarifications': document['clarifications'], 'extraction': document['extraction'],
        'notices': document.get('notices', []), 'reconciliation': document.get('reconciliation', []),
        'review_required': document['effective_version'] > 1,
        'review_summary': review_summary(document, items),
        'reconciliation_candidate_id': document.get('candidate', {}).get('id')}


def selection_view(selection): return {'cv_id': selection['selected_cv_id'], 'version': selection['version']}


class CvService:
    def __init__(self, repository, files, settings, parser=isolated_parse):
        self.repository, self.files, self.settings, self.parser = repository, files, settings, parser
        self.capacity = UploadCapacity(repository, files, settings)
        self.deletion = CvDeletion(repository, files, self.capacity)
        self.model_usage = ModelUsage(files.root, settings)

    def get(self, owner, identifier):
        document = self.repository.get(owner, identifier)
        if not document: raise Missing()
        return document

    def download(self, owner, identifier):
        with self.files.lock(identifier):
            document = self.get(owner, identifier)
            if not source_available(document) or document.get('cleanup_token'):
                raise Missing()
            try:
                data = self.files.read(identifier)
            except FileNotFoundError:
                raise Missing() from None
            if hashlib.sha256(data).hexdigest() != document.get('source_hash'):
                raise Missing()
            return document['file_type'], data

    def rename(self, owner, identifier, mutation):
        def transform(document):
            document['display_name'] = mutation.display_name
        return self.mutate(owner, identifier, mutation, 'rename', transform, record_history=False, metadata=True)

    def mark_profile_reviewed(self, owner, identifier, mutation):
        def transform(document):
            if document['operation']['status'] != 'ready' or document.get('candidate'):
                raise Conflict('Finish processing or source reconciliation before saving this reviewed profile.')
            if any(q.get('interpretation_status') in {'pending', 'failed'} and not q.get('reconciliation_required')
                   for q in document['clarifications']):
                raise Conflict('Finish or retry saved interpretations before saving this reviewed profile.')
            document['profile_reviewed_effective_version'] = document['effective_version']
        return self.mutate(owner, identifier, mutation, 'profile-review', transform)

    def complete_review(self, owner, document, conversation):
        if document.get('profile_reviewed_effective_version') == document['effective_version']: return document
        identifier = document['_id']
        latest = self.repository.conversations.latest(owner, identifier)
        if (latest is None or latest['_id'] != conversation['_id'] or latest['revision'] != conversation['revision']
                or latest.get('purpose') != 'skills_profile'
                or (latest.get('interview_memory') or {}).get('status') not in REVIEW_FINISHED):
            return document
        mutation = Mutation(expected_version=document['version'],
            mutation_id=uuid5(NAMESPACE_URL, f"elo:review-complete:{identifier}:{document['version']}"))
        return self.mark_profile_reviewed(owner, identifier, mutation)

    def reopen_topic_skips(self, owner, identifier, item_id, mutation_id):
        """Let a skipped topic be reviewed again. The skipped questions stay in history but stop closing its targets."""
        def transform(document):
            for question in document['clarifications']:
                if question['item_id'] == item_id and question['status'] == 'skipped': question['reopened'] = True
            document['profile_reviewed_effective_version'] = None
        current = self.get(owner, identifier)
        return self.mutate(owner, identifier, Mutation(expected_version=current['version'], mutation_id=mutation_id),
                           'reopen-skips:' + item_id, transform)

    def operation(self, owner, identifier):
        document = self.repository.by_operation(owner, identifier)
        if not document: raise Missing()
        return document

    def screen(self, file_type, data):
        """Reject a file whose readable text contains an NRIC or FIN number before anything is stored."""
        try:
            parsed = self.parser(data, '.' + file_type, self.settings.max_file_bytes)
        except ValueError:
            return
        if any(contains_identity_number(block['text']) for block in parsed['blocks']):
            raise IdentityNumberFound()

    def upload(self, owner, profile_version, name, file_type, data, mutation_id, cv_id=None, expected_version=None, *, plan=None):
        self.screen(file_type, data)
        source_hash = hashlib.sha256(data).hexdigest()
        fingerprint = digest({'name': name, 'file_type': file_type, 'hash': source_hash,
                              'cv_id': cv_id, 'expected_version': expected_version})
        previous = None if cv_id else self.repository.by_upload_key(owner, mutation_id)
        if previous and previous.get('deletion'):
            raise Conflict('Something went wrong saving this. Refresh the page and try again.')
        identifier = cv_id or (previous['_id'] if previous else str(uuid5(NAMESPACE_URL, 'elo:cv:' + owner + ':' + mutation_id)))
        with self.files.lock(identifier):
            self.capacity.recover_one(identifier)
            try:
                return self._upload(owner, profile_version, name, file_type, data, mutation_id,
                                    cv_id, expected_version, source_hash, fingerprint, identifier, plan)
            except Exception:
                try: self.capacity.recover_one(identifier)
                except Exception: pass
                raise

    def _upload(self, owner, profile_version, name, file_type, data, mutation_id,
                cv_id, expected_version, source_hash, fingerprint, identifier, plan):
        if cv_id:
            previous = self.get(owner, cv_id)
            replay = previous['receipts'].get(mutation_id)
            if replay:
                if replay != fingerprint: raise Conflict('Something went wrong saving this. Refresh the page and try again.')
                return previous
            if plan == 'free': raise PremiumRequired()
            if previous.get('cleanup_token'): raise Conflict('Still working on this — it’ll update automatically when it’s ready.')
            if previous.get('candidate'): raise Conflict('Resolve the saved source comparison before reprocessing.')
            if previous['version'] != expected_version: raise Conflict()
            if source_hash != previous['source_hash']:
                raise Conflict('This file differs from the saved source. Upload it as a new CV; previous corrections remain with the original.')
            if previous['operation']['status'] in {'queued', 'processing'}:
                raise Conflict('This source is already processing. Check its saved status.')
            self.reject_while_another_processes(owner, cv_id)
            generation = self.capacity.reserve(owner, cv_id, len(data), mutation_id, fingerprint, existing=True)
            document = deepcopy(previous)
            document.pop('original_expires_at', None)
            document.update(original_available=True, source_bytes=len(data), storage_generation=generation)
            document['operation'] = self.new_operation()
            document['receipts'][mutation_id] = fingerprint
            bump(document)
            self.files.write(cv_id, data)
            saved = self.repository.replace(previous, document)
            self.capacity.commit(cv_id, generation)
            return saved
        previous = self.repository.by_upload_key(owner, mutation_id)
        if previous:
            if previous.get('deletion'):
                raise Conflict('Something went wrong saving this. Refresh the page and try again.')
            if previous['upload_fingerprint'] != fingerprint: raise Conflict('Something went wrong saving this. Refresh the page and try again.')
            return previous
        self.reject_while_another_processes(owner, identifier)
        timestamp = now()
        generation = self.capacity.reserve(owner, identifier, len(data), mutation_id, fingerprint, plan=plan, admitted_at=timestamp)
        document = {'_id': identifier, 'user_id': owner, 'file_name': name, 'file_type': file_type,
            'source_hash': source_hash, 'upload_key': mutation_id, 'upload_fingerprint': fingerprint,
            'revision': 1, 'version': 1, 'effective_version': 0, 'extraction_version': 0,
            'profile_version': profile_version, 'created_at': timestamp, 'updated_at': timestamp,
            'original_available': True,
            'source_bytes': len(data), 'storage_generation': generation,
            'operation': self.new_operation(), 'original_items': [], 'overlays': {}, 'clarifications': [],
            'extraction': None, 'receipts': {}, 'history': [], 'reconciliation': [], 'notices': [],
            'prepared_context': None}
        self.files.write(identifier, data)
        saved = self.repository.insert(document)
        if saved['_id'] != identifier:
            self.capacity.recover_one(identifier)
            return saved
        self.capacity.commit(identifier, generation)
        return saved

    def reject_while_another_processes(self, owner, identifier,
                                       message='Another CV is still being analysed. Upload a new CV once it reaches review.'):
        if self.repository.has_processing(owner, exclude_id=identifier):
            raise Conflict(message)

    def upload_allowance(self, owner, plan):
        return self.capacity.upload_allowance(owner, plan, now())

    @staticmethod
    def new_operation():
        return {'id': str(uuid4()), 'status': 'queued', 'attempt': 0, 'lease_token': None,
                'lease_until': 0, 'error': None}

    def mutate(self, owner, identifier, mutation, operation, transform, *, record_history=True, metadata=False):
        previous = self.get(owner, identifier)
        key = str(mutation.mutation_id)
        fingerprint = digest({'operation': operation, 'data': mutation.model_dump(mode='json', exclude_unset=True)})
        if key in previous['receipts']:
            if previous['receipts'][key] != fingerprint: raise Conflict('Something went wrong saving this. Refresh the page and try again.')
            return previous
        if previous['version'] != mutation.expected_version: raise Conflict()
        if not metadata and previous['operation']['status'] != 'ready':
            raise Conflict('Wait for this CV to finish processing before editing or clarifying it.')
        if not metadata and previous.get('candidate'):
            raise Conflict('Resolve the saved source comparison before changing this CV.')
        document = deepcopy(previous)
        before = effective_fingerprint(document)
        transform(document)
        changed = document != previous
        after = effective_fingerprint(document)
        if before != after: document['effective_version'] += 1
        if changed and record_history:
            document['history'].append({'version': previous['version'], 'effective_version': previous['effective_version'],
                'operation': operation, 'overlays': deepcopy(previous['overlays']),
                'clarifications': deepcopy(previous['clarifications']),
                'prepared_context': deepcopy(previous.get('prepared_context')), 'at': now()})
        document['receipts'][key] = fingerprint
        bump(document, visible=changed)
        try: return self.repository.replace(previous, document)
        except Conflict:
            latest = self.get(owner, identifier)
            if latest['receipts'].get(key) == fingerprint: return latest
            raise

    def edit(self, owner, identifier, item_id, mutation):
        def transform(document):
            item = next((item for item in effective_items(document) if item['id'] == item_id), None)
            if item is None: raise Missing()
            if mutation.action == 'remove':
                if item['removed']: return
                patch = {'removed': True, 'provenance': 'user_corrected'}
            else:
                if item['removed']: raise Conflict('This item was removed. Its source and history are retained.')
                patch = mutation.model_dump(exclude_unset=True, exclude={'expected_version', 'mutation_id', 'action'})
                patch = {key: value for key, value in patch.items() if item.get(key) != value}
                if not patch: return
                try: validate_item_dates({**item, **patch})
                except ValueError as exc: raise CvError(str(exc), 422) from exc
                patch['provenance'] = 'user_corrected'
                if 'description' in patch:
                    patch['support_uncertain'] = True
                    patch['evidence'] = [{'id': 'correction:' + item_id, 'location': 'Your correction', 'excerpt': patch['description'][:500]}]
                if item['kind'] == 'skill' and 'title' in patch:
                    patch['skill_ids'] = [skill_id(patch['title'])]
                    patch['skill_names'] = [patch['title']]
                    patch['evidence'] = [{'id': 'correction:' + item_id, 'location': 'Your correction', 'excerpt': patch.get('description', patch['title'])[:500]}]
            overlay = document['overlays'].setdefault(item_id, {})
            overlay.update(patch)
            overlay.setdefault('_field_sequences', {}).update({field: document['version'] + 1 for field in patch})
            broad_change = bool(set(patch) & {'description', 'removed'}) or (
                'title' in patch and normalized_name(patch['title']) != normalized_name(item['title']))
            affected_uncertainties = set()
            if 'proficiency' in patch: affected_uncertainties.add('proficiency')
            if 'experience_months' in patch: affected_uncertainties.add('duration')
            if set(patch) & {'start_date', 'end_date', 'ongoing'}: affected_uncertainties.add('date')
            if broad_change or affected_uncertainties:
                document['prepared_context'] = None
            for question in document['clarifications']:
                if question['item_id'] == item_id and (broad_change or question['uncertainty'] in affected_uncertainties):
                    question['reconciliation_required'] = True
                    release_answer_capacity(question)
        return self.mutate(owner, identifier, mutation, 'item:' + item_id, transform)

    def retry(self, owner, operation_id, mutation):
        previous = self.operation(owner, operation_id)
        fingerprint = digest({'retry': operation_id, 'data': mutation.model_dump(mode='json')})
        key = str(mutation.mutation_id)
        if key in previous['receipts']:
            if previous['receipts'][key] != fingerprint: raise Conflict('Something went wrong saving this. Refresh the page and try again.')
            return previous
        if previous['version'] != mutation.expected_version: raise Conflict()
        if previous.get('candidate'): raise Conflict('Review the saved comparison instead of retrying extraction.')
        if previous['operation']['status'] != 'failed': raise Conflict('Check saved status; only failed operations need retry.')
        if previous.get('cleanup_token'): raise Conflict('Still working on this — it’ll update automatically when it’s ready.')
        self.reject_while_another_processes(owner, previous['_id'], 'Another CV is still being analysed. Retry this CV once it reaches review.')
        if not source_available(previous) or not self.files.exists(previous['_id']):
            raise CvError('The original file is unavailable. Reupload the same file to this CV to preserve its corrections.', 409)
        document = deepcopy(previous)
        document['operation'].update(status='queued', attempt=0, lease_until=0, lease_token=None, error=None, auto_retries=0)
        if (previous['operation'].get('error') or {}).get('failure_category') in REJECTED_OUTPUT:
            document['operation']['stage'] = 'model_request'
        document['operation'].pop('retry_at', None)
        document['operation'].pop('retry_reason', None)
        document['operation'].pop('model_call_attempts', None)
        document['receipts'][key] = fingerprint
        bump(document)
        return self.repository.replace(previous, document)

    def select(self, owner, mutation):
        self.get(owner, mutation.cv_id)
        with self.files.lock(mutation.cv_id):
            return self._select(owner, mutation)

    def _select(self, owner, mutation):
        previous = self.repository.selection(owner)
        key = str(mutation.mutation_id)
        fingerprint = digest(mutation.model_dump(mode='json'))
        if key in previous['receipts']:
            if previous['receipts'][key] != fingerprint: raise Conflict('Something went wrong saving this. Refresh the page and try again.')
            return previous
        if previous['version'] != mutation.expected_version: raise Conflict('Selection changed. Refresh before selecting a CV.')
        cv = self.get(owner, mutation.cv_id)
        if cv['operation']['status'] != 'ready' or not cv['original_items']:
            raise Conflict('Choose a successfully extracted CV before continuing.')
        document = deepcopy(previous)
        if previous['selected_cv_id'] != mutation.cv_id:
            document['selected_cv_id'] = mutation.cv_id
            document['version'] += 1
        document['receipts'][key] = fingerprint
        document['revision'] = previous.get('revision', 0) + 1
        try: return self.repository.select(previous, document)
        except Conflict:
            latest = self.repository.selection(owner)
            if latest['receipts'].get(key) == fingerprint: return latest
            raise
