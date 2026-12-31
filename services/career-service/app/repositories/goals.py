"""Atomic private draft updates and the account's single goal.

Each account has at most one goal document (`record_type: 'goal'`). Every change is merged into it
under a version check before the selection pointer moves; drafts are deleted once merged.
"""
import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from bson import ObjectId
from bson.codec_options import CodecOptions
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from pydantic import ValidationError
from app.schemas.analysis import CareerGoal, mongo_document, goal_skill_groups
from app.schemas.goals import GoalDraft
from app.domain.goal_changes import revise, same_target, with_research
from app.assessment.inputs import inputs_changed
from elo_shared.skills import MAPPING_VERSION
from elo_shared.plans import singapore_month, singapore_month_start
from app.core.user_messages import FREE_PLAN_GOAL_LIMIT, NEWER_CONVERSATION, NOT_FOUND, SAVE_FAILED, UPDATED_ELSEWHERE

FREE_MONTHLY_GOALS = 1

TURN_LEASE_SECONDS = 75

class GoalError(Exception):
    def __init__(self, message, status=409):
        self.message, self.status = message, status
        super().__init__(message)


class MonthlyGoalLimit(GoalError):
    code = 'career_monthly_allowance'

    def __init__(self):
        super().__init__(FREE_PLAN_GOAL_LIMIT, 429)


def discovery_cleanup(goal, discovery_id=None):
    """Marks every discovery saved so far, except the one behind the goal, as replaced by this goal activation."""
    return {'at': now(), 'keep': discovery_id or (goal.discovery.research_id.split(':')[0] if goal.discovery else None)}


def now():
    value = datetime.now(timezone.utc)
    return value.replace(microsecond=value.microsecond // 1000 * 1000)


def following_month(month):
    year, number = map(int, month.split('-'))
    return f'{year + number // 12}-{number % 12 + 1:02d}'


def fingerprint(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, default=str).encode()).hexdigest()


def stable_id(owner, key, prefix):
    return str(ObjectId(hashlib.sha256(f'{prefix}:{owner}:{key}'.encode()).hexdigest()[:24]))


def load_goal(row):
    return CareerGoal.model_validate({k: v for k, v in row.items() if k in CareerGoal.model_fields or k == '_id'})


class GoalStore:
    def __init__(self, database, pip_chats=None):
        self.db = database.with_options(codec_options=CodecOptions(tz_aware=True))
        self.pip_chats = pip_chats
        self.goals, self.state = self.db.career_goals, self.db.career_state
        self.after_save = None

    def ensure_indexes(self):
        self.goals.create_index([('user_id', 1), ('created_at', -1)])
        self.goals.create_index([('user_id', 1), ('record_type', 1), ('updated_at', -1)])
        self.migrate_single_goal()
        self.goals.create_index([('user_id', 1)], unique=True, name='one_goal_per_account',
                                partialFilterExpression={'record_type': 'goal'})

    def migrate_single_goal(self):
        """Keep each account's selected goal as its one goal and delete the goals it replaced. Safe to rerun."""
        unmarked = {'record_type': {'$exists': False}}
        if not self.goals.count_documents(unmarked, limit=1):
            return
        stamp, selected = now(), []
        for state in self.state.find({'goal_id': {'$ne': None}}, {'goal_id': 1}):
            selected.append(state['goal_id'])
            row = self.goals.find_one({'_id': state['goal_id'], 'user_id': state['_id'], **unmarked})
            try:
                load_goal(row or {})
            except ValidationError:
                continue
            entry = {'version': row['version'], 'target_revision': 1, 'at': stamp, 'kind': 'migration', 'source': 'migration',
                     'fields': [], 'skills': [], 'skills_omitted': 0}
            self.goals.update_one({'_id': row['_id'], **unmarked}, {'$set': {
                'record_type': 'goal', 'target_revision': 1, 'changes': [entry],
                'skills': [{**skill, 'version': 1} for skill in row.get('skills', [])]}})
        self.goals.delete_many({**unmarked, '_id': {'$nin': selected}})

    def draft(self, identifier, owner):
        data = self.goals.find_one({'_id': ObjectId(identifier), 'user_id': owner, 'record_type': 'exploration_draft'})
        if not data:
            raise GoalError(NOT_FOUND, 404)
        for key in ('processing', 'receipts', 'start_hash'):
            data.pop(key, None)
        return GoalDraft.model_validate(data)

    def start(self, owner, key, body, cv):
        identifier = stable_id(owner, key, 'draft')
        digest = fingerprint(body)
        existing = self.goals.find_one({'_id': ObjectId(identifier), 'user_id': owner})
        if existing:
            if existing.get('start_hash') != digest:
                raise GoalError(SAVE_FAILED)
            return self.draft(identifier, owner)
        stamp = now()
        data = GoalDraft(_id=identifier, user_id=owner, version=1, skill_mapping_version=MAPPING_VERSION,
            created_at=stamp, updated_at=stamp, cv=cv)
        payload = mongo_document(data); payload.update(start_hash=digest, receipts=[])
        try:
            self.goals.insert_one(payload)
        except DuplicateKeyError:
            return self.start(owner, key, body, cv)
        return data

    def replay_turn(self, identifier, owner, key, digest):
        data = self.goals.find_one({'_id': ObjectId(identifier), 'user_id': owner, 'record_type': 'exploration_draft'})
        if not data:
            raise GoalError(NOT_FOUND, 404)
        receipt = next((r for r in data.get('receipts', []) if r['key'] == key), None)
        if receipt:
            if receipt['hash'] != digest:
                raise GoalError(SAVE_FAILED)
            return self.draft(identifier, owner)
        return None

    def claim_turn(self, identifier, owner, version, key, digest):
        lease = {'key': key, 'hash': digest, 'expires_at': now() + timedelta(seconds=TURN_LEASE_SECONDS)}
        data = self.goals.find_one_and_update({'_id': ObjectId(identifier), 'user_id': owner,
            'record_type': 'exploration_draft', 'version': version,
            '$or': [{'processing': {'$exists': False}}, {'processing.expires_at': {'$lt': now()}}]},
            {'$set': {'processing': lease}}, return_document=ReturnDocument.AFTER)
        if not data:
            raise GoalError(UPDATED_ELSEWHERE)
        return self.draft(identifier, owner)

    def renew_turn(self, identifier, owner, key):
        self.goals.update_one({'_id': ObjectId(identifier), 'user_id': owner, 'processing.key': key},
            {'$set': {'processing.expires_at': now() + timedelta(seconds=TURN_LEASE_SECONDS)}})

    def release_turn(self, identifier, owner, key):
        self.goals.update_one({'_id': ObjectId(identifier), 'user_id': owner, 'processing.key': key}, {'$unset': {'processing': ''}})

    def finish_turn(self, draft, owner, expected, key, digest):
        payload = mongo_document(draft)
        payload.pop('_id')
        changed = self.goals.update_one({'_id': ObjectId(draft.id), 'user_id': owner,
            'version': expected, 'processing.key': key}, {'$set': payload, '$unset': {'processing': ''},
            '$push': {'receipts': {'$each': [{'key': key, 'hash': digest}], '$slice': -100}}}).modified_count
        if not changed:
            raise GoalError(UPDATED_ELSEWHERE)
        return draft

    def current(self, owner, *, for_assessment=False):
        fields = {'version': 1, 'goal_id': 1, 'dependent_results_need_review': 1, 'selected_review': 1}
        if for_assessment:
            fields.update({'research_links': 1, 'workspace.revision': 1, 'workspace.review_id': 1,
                           'workspace.phase': 1, 'workspace.run_id': 1, 'workspace.research_id': 1})
        state = self.state.find_one({'_id': owner}, fields) or {'version': 0, 'goal_id': None}
        goal = self.goals.find_one({'_id': state['goal_id'], 'user_id': owner}, {'receipts': 0}) if state.get('goal_id') else None
        saved = load_goal(goal) if goal else None
        result = {'selection_version': state['version'], 'goal': saved, 'skill_groups': goal_skill_groups(saved),
                'dependent_results_need_review': state.get('dependent_results_need_review', False),
                'review_selection':state.get('selected_review') or ({'id':str(goal['source_review_id']),'version':goal['source_review_version']} if goal and goal.get('source_review_id') else None)}
        if for_assessment and saved:
            workspace = state.get('workspace') or {}
            revision = workspace.get('revision', saved.version)
            result.update(
                research_pending=bool(workspace.get('review_id') and (
                    workspace.get('phase') in ('research_pending', 'researching', 'waiting_quota')
                    or not same_target(saved, revision))),
                research_ids=state.get('research_links', {}).get(saved.id, []),
                research_run=workspace.get('run_id'),
                workspace_research_id=workspace.get('research_id'),
            )
        return result

    def last_goal_month(self, owner, state):
        if state.get('last_goal_month'):
            return state['last_goal_month']
        if state.get('goal_id'):
            goal = self.goals.find_one({'_id': state['goal_id'], 'user_id': owner}, {'created_at': 1})
            if goal and goal.get('created_at'):
                return singapore_month(goal['created_at'])
        return None

    def goal_used(self, owner, state, month):
        return (self.last_goal_month(owner, state) or '') >= month

    def require_new_goal(self, owner, plan, state, month):
        if plan == 'free' and self.goal_used(owner, state, month):
            raise MonthlyGoalLimit()

    def goal_allowance(self, owner, plan):
        if plan != 'free':
            return None
        month = singapore_month(now())
        state = self.state.find_one({'_id': owner}, {'goal_id': 1, 'last_goal_month': 1}) or {}
        return {'monthly_limit': FREE_MONTHLY_GOALS, 'used': int(self.goal_used(owner, state, month)),
                'resets_at': singapore_month_start(following_month(month))}

    def check_replacement(self, owner, plan):
        if plan == 'free':
            state = self.state.find_one({'_id': owner}, {'goal_id': 1, 'last_goal_month': 1}) or {}
            self.require_new_goal(owner, plan, state, singapore_month(now()))

    def delete_current(self, owner, key, goal_id, expected_version):
        goal_id = str(ObjectId(goal_id))
        state = self.state.find_one({'_id': owner}) or {}
        receipt = {'key': key, 'goal_id': goal_id, 'version': expected_version}
        previous = state.get('goal_deletion') or {}
        if previous and {**previous, 'goal_id': previous['goal_id'].lower()} == receipt:
            return self.finish_delete(owner, goal_id)
        if previous.get('key') == key:
            raise GoalError(SAVE_FAILED)
        if state.get('goal_id') != ObjectId(goal_id) or state.get('version') != expected_version:
            raise GoalError(UPDATED_ELSEWHERE)
        month = self.last_goal_month(owner, state) or singapore_month(now())
        changed = self.state.update_one({'_id': owner, 'goal_id': ObjectId(goal_id), 'version': expected_version},
            {'$set': {'goal_id': None, 'last_goal_month': month, 'goal_deletion': receipt,
                      'dependent_results_need_review': True, 'discovery_cleanup': {'at': now(), 'keep': None}},
             '$unset': {'workspace': '', 'selected_review': '', 'cv_confirmation': '', 'active_discovery': '', 'incoming': ''},
             '$inc': {'version': 1}})
        if not changed.matched_count and not self.state.find_one({'_id': owner, 'goal_deletion': receipt}):
            raise GoalError(UPDATED_ELSEWHERE)
        if changed.matched_count:
            inputs_changed()
        return self.finish_delete(owner, goal_id)

    def finish_delete(self, owner, goal_id):
        if self.state.find_one({'_id': owner, 'goal_id': ObjectId(goal_id)}, {'_id': 1}):
            return self.current(owner)
        self.goals.delete_one({'_id': ObjectId(goal_id), 'user_id': owner})
        self.db.sub_skill_fills.delete_one({'_id': goal_id, 'owner': owner})
        self.clear_discoveries(owner)
        return self.current(owner)

    def target_row(self, owner):
        """Finish any interrupted deletion before a new target can inherit its ID."""
        row = self.goals.find_one({'user_id': owner, 'record_type': 'goal'})
        if row and self.deleted_target(owner, row['_id']):
            self.finish_delete(owner, str(row['_id']))
            return None
        return row

    def deleted_target(self, owner, goal_id):
        state = self.state.find_one({'_id': owner, 'goal_id': None}, {'goal_deletion': 1})
        receipt = (state or {}).get('goal_deletion') or {}
        return receipt.get('goal_id', '').lower() == str(goal_id).lower()

    def stored(self, owner):
        """The account's single goal, or None."""
        row = self.target_row(owner)
        return load_goal(row) if row else None

    def merged(self, goal, source, *, kind=None):
        """`goal` as the next revision of the account's single goal, and whether it sets a new target.

        Returns (None, False) when `goal` is the content the stored goal already holds.
        """
        return self.revised(self.stored(goal.user_id), goal, source, kind)

    def revised(self, previous, goal, source, kind):
        if previous and previous.source_review_id and (previous.source_review_id, previous.source_review_version) == (goal.source_review_id, goal.source_review_version):
            return None, False
        return revise(previous, goal, source, now(), kind=kind)

    def saved(self, owner):
        inputs_changed()
        if self.after_save:
            self.after_save(owner)

    def persist_target(self, goal, source, *, kind=None, check_target=None):
        """Write `goal` into the account's single goal document and return (payload, new_target).

        The stored goal keeps its id and is replaced under a version check; the account's first goal
        takes the id of the draft it came from. Replaying an applied draft returns the stored goal.
        """
        for _ in range(2):
            row = self.target_row(goal.user_id)
            previous = load_goal(row) if row else None
            revised, new_target = self.revised(previous, goal, source, kind)
            if revised is None:
                return mongo_document(previous), False
            payload = {**mongo_document(revised), 'record_type': 'goal'}
            if not previous:
                if self.deleted_target(goal.user_id, goal.id):
                    raise GoalError(UPDATED_ELSEWHERE)
                break
            if check_target:
                check_target(previous)
            result = self.goals.replace_one({'_id': row['_id'], 'user_id': goal.user_id,
                                             'version': previous.version, 'skills': row['skills']}, payload)
            if result.matched_count:
                self.saved(goal.user_id)
                return payload, new_target
            latest = self.stored(goal.user_id)
            if not latest or latest.version != previous.version:
                if latest and (latest.source_review_id, latest.source_review_version) == (goal.source_review_id, goal.source_review_version):
                    return mongo_document(latest), new_target
                raise GoalError(UPDATED_ELSEWHERE)
        else:
            raise GoalError(UPDATED_ELSEWHERE)
        draft = self.goals.find_one({'_id': payload['_id'], 'user_id': goal.user_id})
        if draft:
            payload.update({k: draft[k] for k in ('source_hash', 'receipts') if k in draft})
            if check_target:
                check_target(None)
            try:
                promoted = self.goals.replace_one({'_id': payload['_id'], 'user_id': goal.user_id, 'record_type': {'$ne': 'goal'}}, payload)
            except DuplicateKeyError:
                if check_target is None:
                    raise
                raise GoalError(UPDATED_ELSEWHERE) from None
            if not promoted.matched_count:
                existing = self.goals.find_one({'_id': payload['_id'], 'user_id': goal.user_id})
                if not existing:
                    raise GoalError(NOT_FOUND)
                return existing, new_target
            self.saved(goal.user_id)
            return payload, new_target
        if source == 'jd':
            raise GoalError(UPDATED_ELSEWHERE)
        try:
            self.goals.insert_one(payload)
        except DuplicateKeyError:
            existing = self.goals.find_one({'_id': payload['_id'], 'user_id': goal.user_id})
            if not existing:
                raise GoalError(NOT_FOUND)
            return existing, new_target
        self.saved(goal.user_id)
        return payload, new_target

    def save_context(self, goal):
        """Store the chosen direction as a draft that a guidance review builds on; it never becomes the goal."""
        try:
            self.goals.insert_one({**mongo_document(goal), 'record_type': 'exploration_context'})
        except DuplicateKeyError:
            existing = self.goals.find_one({'_id': ObjectId(goal.id), 'user_id': goal.user_id, 'record_type': 'exploration_context'})
            if not existing or (existing['role'], existing['field']) != (goal.role, goal.field):
                raise GoalError(SAVE_FAILED) from None

    def discard_draft(self, owner, draft_id, goal_id):
        """Delete a draft once its content lives in the goal; never the goal itself."""
        if draft_id and str(draft_id) != str(goal_id):
            self.goals.delete_one({'_id': ObjectId(draft_id), 'user_id': owner, 'record_type': {'$in': ['requirement_review', 'exploration_context']}})

    def confirm(self, owner, key, data, goal, *, discovery_id=None, plan=None):
        digest = fingerprint(data.model_dump(mode='json'))
        self.state.update_one({'_id': owner}, {'$setOnInsert': {'version': 0, 'goal_id': None, 'receipts': []}}, upsert=True)
        state = self.state.find_one({'_id': owner})
        receipt = next((r for r in state.get('receipts', []) if r['key'] == key), None)
        if receipt:
            if receipt['hash'] != digest:
                raise GoalError(SAVE_FAILED)
            self.clear_discoveries(owner)
            return self.current(owner)
        month = singapore_month(now())
        if discovery_id and state.get('active_discovery')!=discovery_id:
            raise GoalError(NEWER_CONVERSATION)
        selection_query={'_id':owner,'version':state['version']}
        if discovery_id:selection_query['active_discovery']=discovery_id
        if state['version'] != data.expected_selection_version:
            raise GoalError(UPDATED_ELSEWHERE)
        previous = self.current(owner)['goal']
        revised, new_target = self.merged(goal, 'discovery')
        if new_target:
            self.require_new_goal(owner, plan, state, month)
        if revised is None:
            receipt={'key':key,'hash':digest}
            changed=self.state.update_one({**selection_query,'receipts.key':{'$ne':key}},
                {'$set':{'selected_review':{'id':previous.id,'version':previous.version}},'$push':{'receipts':{'$each':[receipt],'$slice':-100}}})
            if not changed and not self.state.find_one({'_id':owner,'receipts':{'$elemMatch':receipt}}):
                raise GoalError(UPDATED_ELSEWHERE)
            self.discard_draft(owner, goal.source_review_id, previous.id)
            return self.current(owner)
        payload, new_target = self.persist_target(goal, 'discovery')
        receipt = {'key': key, 'hash': digest}
        discovery_workspace={}
        if goal.discovery:
            discovery_workspace={'workspace':{'session_id':str(payload['_id']),'kind':'exploration','review_id':str(payload['_id']),'revision':payload['version'],
                'run_id':str(ObjectId()),'phase':'ready','research_id':None,'coverage':[],'error':None,'error_code':None,'retry_after':None}}
        allowance = {'last_goal_month': month} if plan is not None and new_target else {}
        cleanup = {'discovery_cleanup': discovery_cleanup(goal, discovery_id)} if new_target else {}
        changed = self.state.update_one(selection_query,
            {'$set': {**discovery_workspace, **allowance, **cleanup, 'goal_id': payload['_id'], 'dependent_results_need_review': bool(previous),
                       'selected_review':{'id':str(payload['_id']),'version':payload['version']}},
             '$inc': {'version': 1}, '$push': {'receipts': {'$each': [receipt], '$slice': -100}}}).modified_count
        if changed:
            inputs_changed()
        else:
            replay = self.state.find_one({'_id': owner, 'receipts': {'$elemMatch': receipt}})
            if not replay:
                raise GoalError(UPDATED_ELSEWHERE)
        self.discard_draft(owner, goal.source_review_id, payload['_id'])
        self.clear_discoveries(owner)
        return self.current(owner)

    def clear_discoveries(self, owner):
        """Delete the discovery chats the latest goal activation replaced, with their saved graph state.

        Their research workers stop once the row is gone. Rerunning converges on the same result.
        """
        cleanup = (self.state.find_one({'_id': owner}, {'discovery_cleanup': 1}) or {}).get('discovery_cleanup')
        if not cleanup:
            return
        if self.pip_chats is not None and not cleanup['keep']:
            self.pip_chats.forget_discovery(owner, None)
        rows = self.db.research_contexts
        query = {'owner': owner, 'kind': 'career_discovery', 'created_at': {'$lte': cleanup['at']}, '_id': {'$ne': cleanup['keep']}}
        for row in rows.find(query, {'_id': 1}):
            if self.pip_chats is not None:
                self.pip_chats.forget_discovery(owner, row['_id'])
            threads = {'thread_id': {'$regex': '^discovery(-conversation)?:' + re.escape(row['_id']) + ':'}}
            for collection in ('career_checkpoints', 'career_checkpoint_writes'):
                self.db[collection].delete_many(threads)
            rows.delete_one({'_id': row['_id'], 'owner': owner, 'kind': 'career_discovery'})

    def record_research(self, owner, goal_id, target_revision, expectations):
        """Write research expectations into the goal when it still has the researched target; returns the stored goal or None.

        The goal version stays, so a concurrent user change wins the compare-and-swap and research retries once on top of it.
        """
        for _ in range(2):
            row = self.goals.find_one({'_id': ObjectId(goal_id), 'user_id': owner, 'record_type': 'goal'})
            if not row:
                return None
            goal = load_goal(row)
            if goal.target_revision != target_revision:
                return None
            revised = with_research(goal, expectations, now())
            if revised is None:
                return None
            payload = mongo_document(revised)
            written = self.goals.update_one({'_id': row['_id'], 'user_id': owner, 'version': goal.version, 'skills': row['skills']},
                                            {'$set': {'skills': payload['skills'], 'changes': payload['changes']}})
            if written.matched_count:
                inputs_changed()
                return revised
        return None

    def skills_for_update(self, owner):
        """The account's goal with its stored skills, as the compare-and-swap in `commit_skills` expects them, or None."""
        row = self.goals.find_one({'user_id': owner, 'record_type': 'goal'})
        return (load_goal(row), row['skills']) if row else None

    def commit_skills(self, owner, goal, stored_skills, revised):
        """Write `revised`'s skills and change log onto `goal` unless the goal changed since it was read; the goal version stays."""
        payload = mongo_document(revised)
        written = self.goals.update_one({'_id': ObjectId(goal.id), 'user_id': owner, 'record_type': 'goal', 'version': goal.version, 'skills': stored_skills},
                                        {'$set': {'skills': payload['skills'], 'changes': payload['changes']}})
        if written.matched_count:
            inputs_changed()
        return bool(written.matched_count)

    def goal_is_current(self, owner, goal):
        row = self.goals.find_one({'_id': ObjectId(goal.id), 'user_id': owner, 'record_type': 'goal',
                                   'version': goal.version}, {'_id': 1})
        return row is not None and not self.deleted_target(owner, goal.id)

    def target_revision(self, owner, identifier):
        row = self.goals.find_one({'_id': ObjectId(identifier), 'user_id': owner}, {'target_revision': 1})
        return row.get('target_revision', 1) if row else None
