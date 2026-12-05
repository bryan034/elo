"""Disposable MongoDB checks; never use an application database or inherited URI."""
import os
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
import pytest
from pymongo import MongoClient
from elo_shared.runtime import MemoryStore,Store,Problem,begin
from pydantic import BaseModel

@pytest.fixture
def store():
    uri=os.getenv('MONGODB_TEST_URI')
    if not uri:pytest.skip('Set an explicit disposable MONGODB_TEST_URI.')
    client=MongoClient(uri,serverSelectionTimeoutMS=3000)
    name='elo_planning_test_'+uuid4().hex
    try:
        client.admin.command('ping')
        yield Store(client[name],'skill_gap_analyses')
    finally:client.drop_database(name);client.close()

def test_mongo_cas_has_one_winner_and_never_overwrites_unrelated_owner(store):
    def attempt(value):
        try:return store.cas('owner',0,{'messages':[value],'receipts':[]})
        except Problem:return None
    with ThreadPoolExecutor(max_workers=2) as executor:results=list(executor.map(attempt,['a','b']))
    assert sum(r is not None for r in results)==1
    assert store.load('owner')['version']==1
    assert store.load('another')['version']==0

def test_immutable_result_recovers_after_lost_pointer_commit_and_is_owner_scoped(store):
    original={'id':'result1','request_hash':'same-request','created_at':'2030-01-01','input_hash':'source'}
    store.save_result('owner',original)
    recovered=store.save_result('owner',{**original,'created_at':'2030-02-01'})
    assert recovered==original
    assert store.result('owner','result1')==original
    with pytest.raises(Problem):store.result('another','result1')
    with pytest.raises(Problem):store.save_result('owner',{**original,'request_hash':'different'})

def prune_scenario(store):
    for identifier,created in (('old','2030-01-01'),('kept','2030-01-02'),('current','2030-01-03'),('newer','2030-01-04')):
        store.save_result('owner',{'id':identifier,'request_hash':identifier,'created_at':created})
    store.save_result('another',{'id':'theirs','request_hash':'theirs','created_at':'2030-01-01'})
    assert store.prune_results('owner',{'current','kept'},'2030-01-03')==1
    with pytest.raises(Problem):store.result('owner','old')
    assert [store.result('owner',i)['id'] for i in ('kept','current','newer')]==['kept','current','newer']
    assert store.result('another','theirs')['id']=='theirs'

def test_pruning_keeps_listed_newer_and_other_owners_results(store):
    prune_scenario(store)

def test_memory_pruning_matches_mongo():
    prune_scenario(MemoryStore())

def test_checkpoint_survives_repository_recreation_and_preserves_fencing(store):
    row=store.cas('owner',0,{'messages':[],'receipts':[],'pending':{'id':'operation','kind':'week_generate','token':'lease1','checkpoint':{'outcomes':['done']}}})
    store.checkpoint('owner',row)
    reopened=Store(store.database,'skill_gap_analyses')
    assert reopened.load('owner')['pending']['checkpoint']['outcomes']==['done']
    assert reopened.progress('owner')['pending']=={'id':'operation','kind':'week_generate'}
    with pytest.raises(Problem):reopened.cas('owner',1,{'messages':[]})

def test_oversized_history_is_rejected_before_publication(store):
    with pytest.raises(Problem) as error:store.cas('owner',0,{'messages':['x'*(4*1024*1024)]})
    assert error.value.status==413 and store.load('owner')['version']==0


def test_same_request_identity_cannot_rebind_an_immutable_result_to_different_inputs(store):
    store.save_result('owner',{'id':'result1','request_hash':'same','input_hash':'old'})
    with pytest.raises(Problem):store.save_result('owner',{'id':'result1','request_hash':'same','input_hash':'new'})


def test_an_operation_can_request_a_longer_work_budget_without_changing_the_default():
    from elo_shared.runtime import MemoryStore
    class Body(BaseModel):
        expected_version:int
        mutation_id:str
    store=MemoryStore()
    row=begin(store,'owner',Body(expected_version=0,mutation_id='one'),'plan',330)
    assert row['pending']['work_seconds']==330
    store=MemoryStore()
    assert 'work_seconds' not in begin(store,'owner',Body(expected_version=0,mutation_id='one'),'plan')['pending']


def test_explicit_worker_budget_applies_without_changing_defaults(monkeypatch):
    import asyncio
    from types import SimpleNamespace
    from elo_shared.runtime import MemoryStore, run_operation
    budgets=[]
    async def wait_for(work,timeout):
        budgets.append(timeout)
        return await work
    monkeypatch.setattr('elo_shared.runtime.asyncio.wait_for',wait_for)
    async def exercise(explicit):
        store=MemoryStore()
        pending={'id':'run','hash':'synthetic','kind':'generate','lease':0}
        if explicit:pending['work_seconds']=240
        store.cas('owner',0,{'pending':pending,'receipts':[],'messages':[]})
        class Upstream:
            async def account(self,token):return {'id':'owner'}
        app=SimpleNamespace(state=SimpleNamespace(store=store,model=SimpleNamespace(),
            slots=asyncio.Semaphore(3),upstream=Upstream()))
        async def worker(row,account):return row
        await run_operation(app,'owner','synthetic',worker)
        assert store.load('owner')['last_operation']['status']=='succeeded'
    for explicit in (False,True):asyncio.run(exercise(explicit))
    assert budgets==[210,240]


def test_worker_keeps_private_error_on_owner_record_and_out_of_logs(caplog):
    import asyncio
    from types import SimpleNamespace
    from elo_shared.runtime import MemoryStore, Problem, run_operation
    store = MemoryStore()
    pending = {'id':'fixture', 'hash':'fixture', 'kind':'month_generate', 'lease':0}
    store.cas('owner', 0, {'pending':pending, 'receipts':[], 'messages':[]})
    class Upstream:
        async def account(self, token):
            return {'id':'owner'}
    async def worker(row, account):
        assert account['id'] == 'owner'
        raise Problem('Private fixture activity and date.', 409, 'routine_conflict')
    app = SimpleNamespace(state=SimpleNamespace(store=store, model=object(), slots=asyncio.Semaphore(1), upstream=Upstream()))
    with caplog.at_level('WARNING', logger='uvicorn.error'):
        asyncio.run(run_operation(app, 'owner', 'synthetic', worker))
    assert 'routine_conflict' in caplog.text and 'Private fixture activity' not in caplog.text
    assert store.load('owner')['last_operation']['error']['detail'] == 'Private fixture activity and date.'


def test_unbounded_operation_has_no_budget_and_keeps_renewing_its_lease(monkeypatch):
    import asyncio
    import time
    from types import SimpleNamespace
    from elo_shared.runtime import UNBOUNDED, MemoryStore, run_operation
    class Body(BaseModel):
        expected_version:int
        mutation_id:str
    monkeypatch.setattr('elo_shared.runtime.LEASE_SECONDS',0.2)
    async def wait_for(work,timeout):raise AssertionError('unbounded work has no time limit')
    monkeypatch.setattr('elo_shared.runtime.asyncio.wait_for',wait_for)
    store=MemoryStore()
    pending=begin(store,'owner',Body(expected_version=0,mutation_id='one'),'outline_generate',UNBOUNDED)['pending']
    assert pending['unbounded'] is True and 'work_seconds' not in pending
    leases=[]
    class Upstream:
        async def account(self,token):return {'id':'owner'}
    async def worker(row,account):
        for _ in range(4):
            await asyncio.sleep(0.1)
            leases.append(store.load('owner')['pending']['lease'])
        return row
    app=SimpleNamespace(state=SimpleNamespace(store=store,model=SimpleNamespace(),slots=asyncio.Semaphore(1),upstream=Upstream()))
    started=time.time()
    asyncio.run(run_operation(app,'owner','synthetic',worker))
    assert store.load('owner')['last_operation']['status']=='succeeded'
    assert leases[-1]>leases[0] and all(lease>started for lease in leases)


def test_lease_renewal_is_fenced_by_the_running_token():
    from elo_shared.runtime import MemoryStore
    store=MemoryStore()
    store.cas('owner',0,{'pending':{'id':'run','token':'current','lease':5},'receipts':[],'messages':[]})
    store.renew('owner','stale',60)
    assert store.load('owner')['pending']['lease']==5
    store.renew('owner','current',60)
    row=store.load('owner')
    assert row['pending']['lease']>60 and row['version']==1


def test_mongo_lease_renewal_keeps_the_version_and_ignores_stale_tokens(store):
    store.cas('owner',0,{'pending':{'id':'run','token':'current','lease':5},'receipts':[],'messages':[]})
    store.renew('owner','stale',60)
    assert store.load('owner')['pending']['lease']==5
    store.renew('owner','current',60)
    row=store.load('owner')
    assert row['pending']['lease']>60 and row['version']==1
