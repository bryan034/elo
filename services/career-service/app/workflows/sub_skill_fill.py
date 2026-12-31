"""Background sub-skill pass: asks the model for sub-skills of goal skills that have none and writes them into the goal."""
import asyncio
import logging
from itertools import batched
from math import ceil
from uuid import uuid4
from pymongo.errors import PyMongoError
from starlette.concurrency import run_in_threadpool as thread
from elo_shared.leases import leased
from app.ai.adapter import Operation
from app.ai.contracts import AIInput
from app.ai.errors import AIError
from app.ai.recovery import validation_feedback
from app.ai.routing import chat_models
from app.ai.sub_skill_contracts import MAX_FILL_SKILLS
from app.domain.sub_skill_fill import (attempt_key, model_context, pending, proposals_by_attempt, retry_at, target_refs,
                                       validator, with_sub_skills)
from app.repositories.goals import now
from app.repositories.sub_skill_fills import SubSkillFillStore, LEASE_SECONDS
from app.workflows.boundaries import UnexpectedFailure, contained

log = logging.getLogger('uvicorn.error.sub_skill_fill')
STAGE = 'sub_skill_fill'
MAX_PASSES = 3
MODEL_REPAIRS = 1
COMMIT_ATTEMPTS = 3
PARALLEL_FILLS = 2
MIN_PARALLEL_SKILLS = 12


def fill_batches(targets):
    if len(targets) < MIN_PARALLEL_SKILLS:
        return batched(targets, MAX_FILL_SKILLS)
    count = max(PARALLEL_FILLS, ceil(len(targets) / MAX_FILL_SKILLS))
    return batched(targets, ceil(len(targets) / count))


class SubSkillFiller:
    def __init__(self, app, database):
        self.app, self.store = app, SubSkillFillStore(database)
        self.tasks, self.rerun, self.loop, self.stopping = {}, set(), asyncio.get_running_loop(), False

    @property
    def available(self):
        return getattr(getattr(self.app.state.ai, 'settings', None), 'enabled', True)

    def notify_threadsafe(self, owner):
        if not self.stopping:
            self.loop.call_soon_threadsafe(self.launch, owner)

    def ensure(self, owner, goal):
        if goal and any(not skill.sub_skills for skill in goal.skills):
            self.launch(owner)

    def launch(self, owner):
        if self.stopping or not self.available:
            return
        if owner in self.tasks:
            self.rerun.add(owner)
            return
        task = asyncio.create_task(self.run(owner))
        self.tasks[owner] = task

        def finished(done):
            self.tasks.pop(owner, None)
            if not done.cancelled() and done.exception():
                log.warning('sub_skill_fill_stopped error=%s', type(done.exception()).__name__)

        task.add_done_callback(finished)

    async def close(self):
        self.stopping = True
        tasks = list(self.tasks.values())
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    async def run(self, owner):
        token, goal_id = uuid4().hex, None
        try:
            for _ in range(MAX_PASSES):
                self.rerun.discard(owner)
                goal_id = await self.pass_over(owner, token, goal_id)
                if goal_id is None or owner not in self.rerun:
                    break
        except (PyMongoError, UnexpectedFailure) as error:
            log.warning('sub_skill_fill_unavailable error=%s', type(error.__cause__ or error).__name__)
        finally:
            if goal_id:
                await asyncio.shield(self.release(goal_id, token))

    async def release(self, goal_id, token):
        try:
            await thread(self.store.release, goal_id, token)
        except PyMongoError:
            log.warning('sub_skill_fill_release_failed')

    async def pass_over(self, owner, token, held):
        """One pass over the owner's goal; returns the goal id whose lease is held, or None when there is nothing to continue."""
        goal = await thread(self.app.state.goal_store.stored, owner)
        if goal is None:
            return None
        attempts = await thread(self.store.attempts, goal.id)
        targets = pending(goal, attempts, now())
        if not targets:
            return held
        if held != goal.id and not await thread(self.store.claim, goal.id, owner, token):
            return None
        keys = {attempt_key(skill) for skill in goal.skills}

        async def renew():
            await thread(self.store.renew, goal.id, token)

        async with leased(renew, LEASE_SECONDS):
            proposals, results = {}, {}
            for group in batched(fill_batches(targets), PARALLEL_FILLS):
                outputs = await asyncio.gather(*(contained(self.generate(owner, goal, batch),
                    (AIError, ValueError, TimeoutError)) for batch in group), return_exceptions=True)
                for batch, output in zip(group, outputs, strict=True):
                    if isinstance(output, asyncio.CancelledError):
                        raise output
                    if isinstance(output, AIError) and output.code == 'stale_input':
                        return goal.id
                    if isinstance(output, Exception):
                        results.update(self.failures(batch, attempts, output))
                    else:
                        proposals.update(proposals_by_attempt(goal, batch, output))
            if proposals and await self.commit(owner, goal, proposals):
                results.update({key: {'state': 'done', 'failures': 0, 'retry_at': None} for key in proposals})
            if results:
                await thread(self.store.record, goal.id, token, results, keys)
        return goal.id

    async def generate(self, owner, goal, targets):
        revision = f'{goal.id}:{goal.version}'
        validate = validator(target_refs(goal, targets))
        context = model_context(goal, targets)

        async def current():
            if not await thread(self.app.state.goal_store.goal_is_current, owner, goal):
                raise AIError('stale_input', True)
            return revision

        feedback = None
        for repair in range(MODEL_REPAIRS + 1):
            scope = validation_feedback.set(feedback)
            try:
                result = await chat_models(self.app.state).generate(
                    AIInput(stage=STAGE, context=context), Operation(owner, revision, STAGE), current_revision=current)
                validate(result.data)
                return result.data
            except AIError as error:
                if error.code != 'invalid_output' or repair == MODEL_REPAIRS:
                    raise
                feedback = {'reason': error.reason or 'response_envelope', 'fields': list(error.fields), 'violations': list(error.violations)}
            finally:
                validation_feedback.reset(scope)

    async def commit(self, owner, original, proposals):
        """Write the proposals onto the latest goal; false when the goal vanished or kept changing so the skills stay eligible."""
        store = self.app.state.goal_store
        for _ in range(COMMIT_ATTEMPTS):
            read = await thread(store.skills_for_update, owner)
            if read is None or read[0].id != original.id or read[0].target_revision != original.target_revision:
                return False
            goal, stored = read
            revised = with_sub_skills(goal, proposals, now())
            if revised is None or await thread(store.commit_skills, owner, goal, stored, revised):
                return True
        return False

    def failures(self, targets, attempts, error):
        code = getattr(error, 'code', type(error).__name__)
        log.warning('sub_skill_fill_failed error_code=%s', code)
        if code in ('not_configured', 'cancelled'):
            return {}
        stamp = now()
        failed = {}
        for skill in targets:
            key = attempt_key(skill)
            failures = attempts.get(key, {}).get('failures', 0) + 1
            failed[key] = {'state': 'failed', 'failures': failures, 'retry_at': retry_at(failures, stamp)}
        return failed
