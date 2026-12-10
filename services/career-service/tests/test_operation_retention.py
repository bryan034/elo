"""Bounded stored jobs preserve retries without retaining raised exceptions."""
import asyncio
import os
import traceback
from uuid import uuid4
import pytest
from pymongo import MongoClient
from app.ai.errors import AIError
from app.ai.jd_scope import CareerScopeError
from app.repositories.goals import GoalError
from app.repositories.operations import MemoryOperationStore, MongoOperationStore
from app.workflows.operations import Failure, Operations, OperationConflict
from tests.operation_helpers import settled


@pytest.mark.parametrize('error,kind,status', [
    (AIError('invalid_output', True, reason='provenance', fields=('reply',),
             violations=({'field':'reply','issue':'missing_finding_citation'},)), AIError, None),
    (GoalError('Your career goal changed. Reload its latest version.'), GoalError, 409),
    (OperationConflict('operation_key_reused', 'This request changed.'), OperationConflict, 409),
    (CareerScopeError(), CareerScopeError, 422),
    (RuntimeError('PRIVATE_PROVIDER_BODY'), GoalError, 503),
])
def test_failed_polling_raises_fresh_errors_with_bounded_tracebacks(error,kind,status):
    async def run():
        jobs = Operations()
        async def fail(): raise error
        accepted = await jobs.submit('owner','key','digest','chat',fail)
        job = await settled(jobs,accepted)
        assert isinstance(job.error, Failure) and not isinstance(job.error, BaseException)
        caught = []
        for _ in range(200):
            with pytest.raises(kind) as outcome: await jobs.read('owner',job.id)
            caught.append(outcome.value)
        assert len({id(item) for item in caught}) == 200
        assert len({len(traceback.extract_tb(item.__traceback__)) for item in caught}) == 1
        assert all(item is not error for item in caught)
        if status is not None: assert all(item.status == status for item in caught)
        if isinstance(error, AIError):
            assert caught[-1].violations == error.violations
            assert caught[-1].code == error.code and caught[-1].retryable
        if isinstance(error, OperationConflict): assert caught[-1].code == error.code
        assert 'PRIVATE_PROVIDER_BODY' not in str(job.error)
        with pytest.raises(GoalError) as hidden: await jobs.read('stranger',job.id)
        assert hidden.value.status == 404
        await jobs.close()
    asyncio.run(run())


def test_owner_terminal_retention_remains_bounded():
    async def run():
        jobs = Operations(max_owner_jobs=2)
        async def done(): return {'saved': True}
        oldest = None
        for index in range(30):
            owner = 'owner-a' if index < 15 else 'owner-b'
            accepted = await jobs.submit(owner,str(index),str(index),'chat',done)
            await settled(jobs,accepted)
            oldest = oldest or accepted['operation_id']
            assert len(jobs.store.owned(owner)) <= 2
        assert oldest not in jobs.store.rows and not jobs.live
        assert (await jobs.read('owner-b',accepted['operation_id']))['result'] == {'saved': True}
        await jobs.close()
    asyncio.run(run())


def test_active_capacity_rejection_does_not_cancel_owned_work():
    async def run():
        jobs = Operations(max_jobs=2,max_owner_jobs=1)
        release = asyncio.Event()
        async def pending(): await release.wait(); return {}
        first = await jobs.submit('owner-a','a','a','jd',pending)
        second = await jobs.submit('owner-b','b','b','jd',pending)
        with pytest.raises(OperationConflict) as full:
            await jobs.submit('owner-c','c','c','jd',pending)
        assert full.value.code == 'operation_capacity' and full.value.status == 429
        with pytest.raises(OperationConflict): await jobs.submit('owner-a','other','other','chat',pending)
        assert (await jobs.submit('owner-a','a','a','jd',pending))['operation_id'] == first['operation_id']
        assert set(jobs.live) == {first['operation_id'],second['operation_id']}
        assert all(not task.cancelled() for task in jobs.tasks.values())
        release.set()
        await asyncio.gather(*jobs.tasks.values())
        await jobs.close()
    asyncio.run(run())


@pytest.mark.parametrize('complete',[False,True])
def test_alias_capacity_preserves_every_accepted_retry(complete):
    async def run():
        jobs = Operations(max_aliases=2)
        release = asyncio.Event()
        async def pending(): await release.wait(); return {'saved': True}
        original = await jobs.submit('owner','original','same','summary',pending)
        if complete:
            release.set(); await settled(jobs,original)
        for key in ('alias-one','alias-two'):
            assert (await jobs.submit('owner',key,'same','summary',pending))['operation_id'] == original['operation_id']
        with pytest.raises(OperationConflict) as full:
            await jobs.submit('owner','too-many','same','summary',pending)
        assert full.value.code == 'operation_capacity'
        for key in ('original','alias-one','alias-two'):
            assert (await jobs.submit('owner',key,'same','summary',pending))['operation_id'] == original['operation_id']
            with pytest.raises(OperationConflict) as mismatch:
                await jobs.submit('owner',key,'changed','summary',pending)
            assert mismatch.value.code == 'operation_key_reused'
        assert jobs.store.rows[original['operation_id']]['aliases'] == ['alias-one','alias-two']
        release.set(); await settled(jobs,original)
        await jobs.close()
    asyncio.run(run())


def test_same_key_after_failed_work_can_start_a_fresh_attempt():
    async def run():
        jobs = Operations(max_jobs=1,max_owner_jobs=1)
        async def fail(): raise AIError('unavailable', True)
        first = await jobs.submit('owner','same-key','same','chat',fail)
        await settled(jobs,first)
        async def done(): return {'saved':True}
        second = await jobs.submit('owner','same-key','same','chat',done)
        assert second['operation_id'] != first['operation_id'] and len(jobs.store.rows) == 1
        await settled(jobs,second)
        assert (await jobs.read('owner',second['operation_id']))['result'] == {'saved':True}
        await jobs.close()
    asyncio.run(run())


def test_daily_allowance_retry_retains_deadline_until_reset(monkeypatch):
    from types import SimpleNamespace
    from app.workflows import operations
    clock = [100.0]
    monkeypatch.setattr(operations, 'time', SimpleNamespace(time=lambda: clock[0]))
    async def run():
        jobs = Operations()
        async def denied(): raise AIError('model_daily_allowance', True, retry_after=30)
        first = await jobs.submit('owner', 'key', 'digest', 'chat', denied)
        await settled(jobs,first)
        async def done(): return {'saved': True}
        clock[0] += 10
        with pytest.raises(AIError) as blocked:
            await jobs.submit('owner', 'key', 'digest', 'chat', done)
        assert blocked.value.retry_after == 20
        with pytest.raises(AIError) as polled:
            await jobs.read('owner', first['operation_id'])
        assert polled.value.retry_after == 20
        clock[0] += 20
        second = await jobs.submit('owner', 'key', 'digest', 'chat', done)
        await settled(jobs,second)
        assert (await jobs.read('owner', second['operation_id']))['result'] == {'saved': True}
        await jobs.close()
    asyncio.run(run())


def test_jd_operation_hands_its_step_times_to_the_running_work():
    from app.workflows.operations import operation_times
    async def run():
        jobs = Operations()
        seen = {}
        async def extract():
            jobs.live[accepted['operation_id']].activities.append('extracting_requirements')
            seen.update(operation_times.get()())
            return {}
        accepted = await jobs.submit('owner','key','digest','jd',extract)
        await settled(jobs,accepted)
        assert seen['read_jd']['started_at'] and seen['read_jd']['finished_at']
        assert seen['skills']['started_at'] and seen['skills']['finished_at'] is None
        assert operation_times.get() is None
    asyncio.run(run())


def test_workspace_keeps_step_times_from_the_jd_operation():
    from types import SimpleNamespace
    from app.workflows.setup_tasks import timed_workspace_tasks
    saved = {'read_jd':{'started_at':'2020-01-01T00:00:00+00:00','finished_at':'2020-01-01T00:00:20+00:00'},
             'skills':{'started_at':'2020-01-01T00:00:20+00:00','finished_at':None}}
    workspace = {'session_id':'s','run_id':'r','task_times':saved,'task_times_key':'s:r'}
    goal = SimpleNamespace(requirements_source='job_description', skills=[object()])
    updates = []
    store = SimpleNamespace(rows=SimpleNamespace(update_one=lambda *args: updates.append(args)))
    tasks = timed_workspace_tasks(store, 'owner', workspace, goal, None, 'research_pending')
    read, skills = tasks[:2]
    assert (read['started_at'], read['finished_at']) == ('2020-01-01T00:00:00+00:00', '2020-01-01T00:00:20+00:00')
    assert skills['started_at'] == '2020-01-01T00:00:20+00:00' and skills['finished_at'] > skills['started_at']


@pytest.fixture(params=['memory','mongo'])
def store(request):
    if request.param == 'memory':
        yield MemoryOperationStore(); return
    uri = os.getenv('MONGODB_TEST_URI')
    if not uri: pytest.skip('Requires disposable MongoDB')
    client = MongoClient(uri, serverSelectionTimeoutMS=3000)
    database = client['elo_operations_test_'+uuid4().hex]
    stored = MongoOperationStore(database)
    stored.ensure_indexes()
    try: yield stored
    finally:
        client.drop_database(database.name)
        client.close()


def test_a_restart_resumes_an_interrupted_operation_from_its_saved_input(store):
    async def run():
        first = Operations(store)
        async def hang(): await asyncio.Event().wait()
        accepted = await first.submit('owner','key','digest','chat',hang,payload={'message':'synthetic'})
        await asyncio.sleep(0)
        await first.close()
        second = Operations(first.store)
        seen = []
        def resume(kind, payload):
            async def execute():
                seen.append((kind, payload))
                return {'saved': True}
            return execute
        polled = await second.read('owner',accepted['operation_id'],resume=resume)
        assert polled['operation_id'] == accepted['operation_id'] and polled['status'] == 'running'
        await asyncio.gather(*second.tasks.values())
        assert seen == [('chat',{'message':'synthetic'})]
        assert (await second.read('owner',accepted['operation_id'],resume=resume))['result'] == {'saved': True}
        assert store.get('owner',accepted['operation_id'])['input'] is None
        await second.close()
    asyncio.run(run())


def test_a_finished_result_and_a_failure_survive_a_restart(store):
    async def run():
        first = Operations(store)
        async def done(): return {'saved': True}
        async def fail(): raise AIError('unavailable', True)
        good = await first.submit('owner','good','good','chat',done)
        await asyncio.gather(*first.tasks.values())
        bad = await first.submit('owner','bad','bad','chat',fail)
        await asyncio.gather(*first.tasks.values())
        second = Operations(first.store)
        assert (await second.read('owner',good['operation_id']))['result'] == {'saved': True}
        with pytest.raises(AIError) as failed: await second.read('owner',bad['operation_id'])
        assert failed.value.code == 'unavailable'
    asyncio.run(run())


def test_another_process_does_not_restart_work_whose_lease_is_current(store):
    async def run():
        first = Operations(store)
        release = asyncio.Event()
        async def pending(): await release.wait(); return {}
        accepted = await first.submit('owner','key','digest','jd',pending,payload={})
        second = Operations(first.store)
        def resume(kind, payload): raise AssertionError('Running work must not restart')
        assert (await second.read('owner',accepted['operation_id']))['status'] == 'running'
        async def other(): raise AssertionError('Running work must not restart')
        assert (await second.submit('owner','key','digest','jd',other))['operation_id'] == accepted['operation_id']
        assert not second.tasks
        release.set(); await asyncio.gather(*first.tasks.values())
        await first.close()
    asyncio.run(run())


def test_an_abandoned_interrupted_operation_does_not_block_new_input(store):
    async def run():
        first = Operations(store)
        async def hang(): await asyncio.Event().wait()
        abandoned = await first.submit('owner','old','old','jd',hang)
        await first.close()
        second = Operations(first.store)
        async def done(): return {'saved': True}
        fresh = await second.submit('owner','new','new','jd',done)
        await asyncio.gather(*second.tasks.values())
        assert store.get('owner',abandoned['operation_id']) is None
        await second.close()
    asyncio.run(run())
