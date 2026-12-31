"""Owner-scoped background jobs keep quota waits outside gateway request timeouts.

Records live in the operation store for at most 24 hours, so any process can answer a poll and
restart an interrupted job from its saved input. Memory holds only the jobs this process is running.
"""
import asyncio
import math
import time
import logging
import re
from contextvars import ContextVar
from contextlib import suppress
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from uuid import uuid4
from pymongo.errors import PyMongoError
from starlette.concurrency import run_in_threadpool as thread
from app.ai.waiting import quota_progress,quota_reason
from app.ai.recovery import recover_responses,validation_progress
from app.repositories.goals import GoalError, MonthlyGoalLimit
from app.repositories.account_deletion import OPERATION_LIFETIME
from app.repositories.operations import ACTIVE, MemoryOperationStore
from app.schemas.workspace import ProgressTask
from app.workflows.activity import activity_observer,LABELS
from app.workflows.setup_tasks import operation_tasks
from elo_shared.task_times import stamp_task_times
from app.ai.errors import AIError
from app.ai.jd_scope import CareerScopeError
from app.workflows.boundaries import UnexpectedFailure, contained
from app.core.user_messages import AI_BUSY, AI_FAILED, NOT_FOUND, SAVE_FAILED, STILL_WORKING, TIMED_OUT

MAX_FAILURE_MESSAGE = 1024
ERROR_STATUSES = range(400, 600)

extraction_steps = ContextVar('career_extraction_steps', default=None)
operation_times = ContextVar('career_operation_times', default=None)
resumed_operation = ContextVar('career_resumed_operation', default=False)
operation_deadline = ContextVar('career_operation_deadline', default=None)

GENERIC_FAILURE = AI_FAILED

LEASE_SECONDS = 60


class OperationConflict(GoalError):
    def __init__(self,code,message,status=409):
        self.code=code
        super().__init__(message,status)


@dataclass(frozen=True)
class Failure:
    """Retain bounded public diagnostics, never an exception or request frames."""
    kind: str
    values: dict
    retry_at: float | None = None

    @classmethod
    def capture(cls, error):
        if isinstance(error, AIError):
            code=error.code if isinstance(error.code,str) and re.fullmatch(r'[a-z_]{1,80}',error.code) else 'unavailable'
            safe = AIError(code, bool(error.retryable), reason=error.reason,
                fields=error.fields, violations=error.violations, provider=error.provider,
                provider_error=error.provider_error, limit_scope=error.limit_scope,
                retry_after=error.retry_after, input_count=error.input_count)
            retry_at = time.time() + safe.retry_after if code == 'model_daily_allowance' and safe.retry_after else None
            return cls('ai', {name: getattr(safe, name) for name in
                ('code','retryable','reason','fields','violations','provider','provider_error',
                 'limit_scope','retry_after','input_count')}, retry_at)
        if isinstance(error, CareerScopeError): return cls('scope', {})
        if isinstance(error, MonthlyGoalLimit): return cls('monthly_goal', {})
        if isinstance(error, GoalError):
            if not isinstance(error.message,str) or len(error.message)>MAX_FAILURE_MESSAGE:
                return cls('goal', {'message':GENERIC_FAILURE,'status':503})
            values = {'message': error.message, 'status': error.status if type(error.status) is int and error.status in ERROR_STATUSES else 503}
            if isinstance(error, OperationConflict):
                code=error.code if isinstance(error.code,str) and re.fullmatch(r'[a-z_]{1,80}',error.code) else 'operation_failed'
                return cls('operation', {**values, 'code': code})
            return cls('goal', values)
        return cls('goal', {'message': GENERIC_FAILURE, 'status': 503})

    def exception(self):
        if self.retry_at is not None:
            return AIError(**{**self.values, 'retry_after': max(0, math.ceil(self.retry_at - time.time()))})
        if self.kind == 'ai': return AIError(**self.values)
        if self.kind == 'scope': return CareerScopeError()
        if self.kind == 'monthly_goal': return MonthlyGoalLimit()
        if self.kind == 'operation': return OperationConflict(**self.values)
        return GoalError(**self.values)


@dataclass
class Pending:
    owner: str
    key: str
    digest: str
    kind: str
    id: str = field(default_factory=lambda: uuid4().hex)
    created: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    worker: str = field(default_factory=lambda: uuid4().hex)
    input: dict | None = None
    resumed: bool = False
    status: str = 'running'
    resume_at: float | None = None
    limit_scope: str | None = None
    provider: str | None = None
    validation_feedback: dict | None = None
    result: dict | None = None
    error: Failure | None = None
    activities: list[str] = field(default_factory=list)
    setup: tuple = ()
    extraction: dict = field(default_factory=dict)
    aliases: set[str] = field(default_factory=set)
    times: dict = field(default_factory=dict)

    @classmethod
    def from_record(cls, row):
        error=row['error']
        return cls(row['user_id'], row['key'], row['digest'], row['kind'], id=row['_id'], created=row['created_at'],
            worker=row['worker'], input=row['input'], status=row['status'], resume_at=row['resume_at'],
            limit_scope=row['limit_scope'], provider=row['provider'], validation_feedback=row['validation_feedback'],
            result=row['result'], error=Failure(**error) if error else None, activities=row['activities'],
            setup=tuple(ProgressTask.model_validate(task) for task in row['setup']), extraction=row['extraction'],
            aliases=set(row['aliases']), times=row['times'])

    def state(self):
        """The fields that change while the job runs."""
        self.progress_tasks()
        error=self.error
        return {'status': self.status, 'resume_at': self.resume_at, 'limit_scope': self.limit_scope,
            'provider': self.provider, 'validation_feedback': self.validation_feedback, 'result': self.result,
            'error': {'kind': error.kind, 'values': error.values, 'retry_at': error.retry_at} if error else None,
            'activities': list(self.activities), 'extraction': dict(self.extraction), 'times': dict(self.times),
            'input': self.input if self.status in ACTIVE else None}

    def progress_tasks(self):
        if self.kind=='jd' and self.status=='succeeded' and 'tasks' in (self.result or {}):tasks=self.result['tasks']
        else:tasks=operation_tasks(self.kind,self.status,self.activities,self.setup)
        tasks=[task.model_dump() if hasattr(task,'model_dump') else dict(task) for task in tasks]
        self.times=stamp_task_times(tasks,self.times)
        return tasks

    def view(self):
        return {'tasks':self.progress_tasks(),'operation_id': self.id, 'status': self.status,
                'retry_after': max(0, math.ceil(self.resume_at-time.time())) if self.resume_at else None,
                'result': self.result if self.status == 'succeeded' else None,
                'activities':self.activities,'validation_feedback': self.validation_feedback,'limit_scope':self.limit_scope,'provider':self.provider}


class Operations:
    lifetime = int(OPERATION_LIFETIME.total_seconds())

    def __init__(self, store=None, *, max_jobs=128, max_owner_jobs=16, max_aliases=32):
        if any(type(value) is not int or value < 1 for value in (max_jobs,max_owner_jobs,max_aliases)):
            raise ValueError('Operation capacities must be positive integers.')
        self.max_jobs, self.max_owner_jobs, self.max_aliases = max_jobs,max_owner_jobs,max_aliases
        self.store = store if store is not None else MemoryOperationStore()
        self.live, self.tasks = {}, {}
        self.admission = asyncio.Lock()
        self.closing = False

    def lease(self):
        return datetime.now(timezone.utc)+timedelta(seconds=LEASE_SECONDS)

    def interrupted(self, job, lease_until):
        return job.status in ACTIVE and job.id not in self.live and lease_until <= datetime.now(timezone.utc)

    async def alias(self, job, key):
        if key != job.key and key not in job.aliases:
            if len(job.aliases) >= self.max_aliases:
                raise OperationConflict('operation_capacity', AI_BUSY, 429)
            job.aliases.add(key)
            await thread(self.store.update, job.id, {'aliases': sorted(job.aliases)})

    async def make_room(self, jobs):
        if sum(not task.done() for task in self.tasks.values()) >= self.max_jobs:
            raise OperationConflict('operation_capacity', AI_BUSY, 429)
        if len(jobs) < self.max_owner_jobs: return
        terminal = next((job for job in jobs if job.status in ('succeeded','failed')), None)
        if terminal is None:
            raise OperationConflict('operation_capacity', AI_BUSY, 429)
        await thread(self.store.delete, terminal.id)

    async def submit(self, owner, key, digest, kind, execute, *, setup=(), payload=None):
        async with self.admission:
            return await self.admit(owner, key, digest, kind, execute, setup, payload)

    async def admit(self, owner, key, digest, kind, execute, setup, payload):
        rows = await thread(self.store.owned, owner)
        jobs = [self.live.get(row['_id']) or Pending.from_record(row) for row in rows]
        leases = {row['_id']: row['lease_until'] for row in rows}
        extraction = {}
        for job in list(jobs):
            interrupted = self.interrupted(job, leases[job.id])
            if job.key == key or key in job.aliases:
                if job.digest != digest or job.kind != kind:
                    raise OperationConflict('operation_key_reused',SAVE_FAILED)
                if job.error is not None:
                    if job.error.retry_at is not None and job.error.retry_at > time.time():
                        raise job.error.exception()
                    extraction = job.extraction
                    await thread(self.store.delete, job.id)
                    jobs.remove(job)
                    break
                if interrupted: await self.resume(job, execute)
                return job.view()
            if job.kind == kind and job.status in ACTIVE:
                if kind in ('jd','summary') and job.digest==digest:
                    await self.alias(job,key)
                    if interrupted: await self.resume(job, execute)
                    return job.view()
                if not interrupted:
                    raise OperationConflict('operation_in_progress',STILL_WORKING)
                await thread(self.store.delete, job.id)
                jobs.remove(job)
        if kind == 'summary':
            for job in jobs:
                if job.kind == kind and job.digest == digest and job.error is None:
                    await self.alias(job,key)
                    return job.view()
        await self.make_room(jobs)
        job = Pending(owner, key, digest, kind, setup=setup, extraction=extraction, input=payload)
        if extraction.get('identified'):job.activities.append('extracting_requirements')
        await thread(self.store.insert, {**job.state(), '_id': job.id, 'user_id': owner, 'key': key, 'digest': digest,
            'kind': kind, 'aliases': [], 'setup': [task.model_dump(mode='json') for task in setup],
            'created_at': job.created, 'expires_at': job.created+timedelta(seconds=self.lifetime),
            'worker': job.worker, 'lease_until': self.lease()})
        self.launch(job, execute)
        return job.view()

    async def resume(self, job, execute):
        worker = uuid4().hex
        if not await thread(self.store.claim, job.id, worker, self.lease()): return
        job.worker, job.status, job.resume_at, job.resumed = worker, 'running', None, True
        self.launch(job, execute)

    def launch(self, job, execute):
        self.live[job.id] = job
        task = self.tasks[job.id] = asyncio.create_task(self.run(job, execute))
        task.add_done_callback(lambda _: self.tasks.pop(job.id, None))

    async def save(self, job, lease_until):
        try:
            await thread(self.store.update, job.id, {**job.state(), 'lease_until': lease_until}, worker=job.worker)
        except PyMongoError:
            logging.getLogger('uvicorn.error').warning('operation_save_failed operation_id=%s', job.id)

    async def keep(self, job, changed, finished):
        """Save progress as it happens and renew the lease while the job is quiet."""
        while not finished.is_set():
            with suppress(TimeoutError):
                await asyncio.wait_for(changed.wait(), LEASE_SECONDS/4)
            changed.clear()
            if not finished.is_set(): await self.save(job, self.lease())

    async def run(self, job, execute):
        loop = asyncio.get_running_loop()
        changed, finished = asyncio.Event(), asyncio.Event()
        def dirty(): loop.call_soon_threadsafe(changed.set)
        def progress(seconds):
            reason=quota_reason.get() or {}
            job.limit_scope=reason.get('limit_scope');job.provider=reason.get('provider')
            job.status = 'waiting_quota' if seconds is not None else 'repairing' if job.validation_feedback else 'running'
            job.resume_at = time.time()+seconds if seconds is not None else None
            dirty()
        def repairing(feedback):
            job.validation_feedback = feedback
            if job.status != 'waiting_quota': job.status = 'repairing' if feedback else 'running'
            dirty()
        def observed(stage):
            if stage in LABELS and stage not in job.activities:job.activities=(job.activities+[stage])[-12:]
            dirty()
        def stamped_times():
            job.progress_tasks()
            return dict(job.times)
        extraction_context=extraction_steps.set(job.extraction if job.kind=='jd' else None)
        times_context=operation_times.set(stamped_times)
        resumed_context=resumed_operation.set(job.resumed)
        deadline_context=operation_deadline.set(job.created + OPERATION_LIFETIME)
        activity_context=activity_observer.set(observed)
        context = quota_progress.set(progress)
        recovery = recover_responses.set(True)
        observer = validation_progress.set(repairing)
        keeper = asyncio.create_task(self.keep(job, changed, finished))
        shutdown = False
        try:
            async with asyncio.timeout(self.lifetime):
                job.result = await contained(execute(), (AIError, GoalError))
            job.status = 'succeeded'
        except asyncio.CancelledError:
            shutdown = self.closing
            if not shutdown:
                job.status = 'failed'
                job.error = Failure.capture(GoalError(TIMED_OUT, 409))
            raise
        except (AIError, GoalError, TimeoutError, UnexpectedFailure) as error:
            job.status, job.error = 'failed', Failure.capture(error)
            if isinstance(error,AIError):
                job.validation_feedback={'reason':error.reason,'fields':list(error.fields),'violations':list(error.violations)}
            logging.getLogger('uvicorn.error.ai_usage').warning(
                'operation_failed operation_id=%s kind=%s error_code=%s reason=%s',
                job.id,job.kind,error.code if isinstance(error,AIError) else 'operation_failed',
                error.reason if isinstance(error,AIError) else None)
        finally:
            job.resume_at = None
            if job.status=='succeeded':job.extraction.clear()
            extraction_steps.reset(extraction_context)
            operation_times.reset(times_context)
            resumed_operation.reset(resumed_context)
            operation_deadline.reset(deadline_context)
            activity_observer.reset(activity_context)
            quota_progress.reset(context)
            recover_responses.reset(recovery)
            validation_progress.reset(observer)
            finished.set()
            changed.set()
            await keeper
            if not shutdown:
                await self.save(job, self.lease())
                self.live.pop(job.id, None)

    async def read(self, owner, id, on_failure=None, resume=None):
        job = self.live.get(id)
        if job is not None and job.owner == owner and not await thread(self.store.exists, owner, id):
            self.cancel(id)
            raise GoalError(NOT_FOUND, 404)
        if job is None:
            row = await thread(self.store.get, owner, id)
            if row is not None:
                job = Pending.from_record(row)
                if resume and job.input is not None and self.interrupted(job, row['lease_until']):
                    await self.resume(job, resume(job.kind, job.input))
        if job is None or job.owner != owner:
            raise GoalError(NOT_FOUND, 404)
        if job.error is not None:
            if on_failure: on_failure(job.progress_tasks())
            raise job.error.exception()
        return job.view()

    def cancel(self, identifier):
        self.live.pop(identifier, None)
        if task := self.tasks.get(identifier):
            task.cancel()

    def cancel_owner(self, owner):
        for identifier, job in list(self.live.items()):
            if job.owner == owner:
                self.cancel(identifier)

    async def close(self):
        """Stop running jobs but leave them unfinished, so the next process can restart them."""
        self.closing = True
        tasks = list(self.tasks.values())
        for task in tasks: task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        for job in list(self.live.values()):
            await self.save(job, datetime.now(timezone.utc))
        self.live.clear()
