import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Event
from uuid import uuid4

import pytest
from pymongo.errors import AutoReconnect

from elo_shared.content_safety import ALLOW, EXPLICIT_CONTENT, SafetyVerdict
from app.api.v1 import workspace as api
from app.repositories import account_deletion
from app.repositories.goals import GoalError, now
from tests.test_workspace import BASE, OTHER, OWNER, flow, headers, ingest


def queued(client, key=None, other=False):
    return client.post(BASE + '/jd', headers={**headers(key, other), 'Prefer': 'respond-async'},
                       json={'text': 'SQL is required.'})


def assert_no_jd(db):
    assert db.career_state.find_one({'_id': OWNER}) is None
    assert db.career_goals.find_one({'user_id': OWNER}) is None
    assert db.career_operations.find_one({'user_id': OWNER}) is None


def test_erasure_during_safety_prevents_a_first_input_lease(flow, monkeypatch):
    client, db, ai, _ = flow
    entered, resume = Event(), Event()

    async def screen(*args, **kwargs):
        entered.set()
        assert await asyncio.to_thread(resume.wait, 10)
        return ALLOW

    monkeypatch.setattr(api, 'check_career_safety', screen)
    with ThreadPoolExecutor(max_workers=1) as pool:
        request = pool.submit(ingest, flow)
        assert entered.wait(timeout=10)
        try:
            assert client.delete('/internal/v1/career/account', headers=headers()).status_code == 204
        finally:
            resume.set()
        assert request.result(timeout=10).status_code == 409
    assert_no_jd(db)
    assert not ai.calls


@pytest.mark.parametrize('resume_job', [False, True])
def test_queued_screening_cannot_restart_after_remote_purge(flow, monkeypatch, resume_job):
    client, db, ai, _ = flow
    operations = client.app.state.operations
    entered, resume = Event(), Event()

    async def screen(*args, **kwargs):
        entered.set()
        assert await asyncio.to_thread(resume.wait, 10)
        return ALLOW

    monkeypatch.setattr(api, 'check_career_safety', screen)
    with monkeypatch.context() as patch:
        if resume_job:
            patch.setattr(operations, 'launch', lambda *args: None)
        started = queued(client)
    assert started.status_code == 202
    identifier = started.json()['operation_id']
    path = BASE + '/operations/' + identifier
    if resume_job:
        db.career_operations.update_one({'_id': identifier}, {'$set': {'lease_until': now() - timedelta(seconds=1)}})
        assert client.get(path, headers=headers()).status_code == 200
    assert entered.wait(timeout=10)
    task = operations.tasks[identifier]
    try:
        account_deletion.delete_account_data(db, OWNER)
    finally:
        resume.set()
    client.portal.call(asyncio.wait_for, task, 10)
    assert client.get(path, headers=headers()).status_code == 404
    assert_no_jd(db)
    assert not ai.calls


@pytest.mark.parametrize('lose_ack', [False, True])
@pytest.mark.parametrize('kind', ['state', 'operation'])
def test_late_first_write_cannot_survive_purge(flow, monkeypatch, kind, lose_ack):
    client, db, ai, _ = flow
    state = client.app.state
    rows, method = ((state.workspace_store.rows, 'update_one') if kind == 'state'
                    else (state.operations.store.rows, 'insert_one'))
    write = getattr(rows, method)

    def interrupted(*args, **kwargs):
        monkeypatch.setattr(rows, method, write)
        account_deletion.delete_account_data(db, OWNER)
        result = write(*args, **kwargs)
        if lose_ack:
            raise AutoReconnect('Lost first write acknowledgement')
        return result

    monkeypatch.setattr(rows, method, interrupted)
    result = ingest(flow) if kind == 'state' else queued(client)
    assert result.status_code in (409, 503)
    assert_no_jd(db)
    assert not ai.calls


@pytest.mark.parametrize('remote', [False, True])
def test_account_erasure_cancels_only_its_own_live_operations(flow, monkeypatch, remote):
    client, db, _, _ = flow
    operations = client.app.state.operations
    entered, cancelled = Event(), Event()

    async def pause_screening(*args, **kwargs):
        entered.set()
        try:
            await asyncio.Event().wait()
        finally:
            cancelled.set()

    with monkeypatch.context() as patch:
        patch.setattr(api, 'check_career_safety', pause_screening)
        started = queued(client)
        assert started.status_code == 202
        assert entered.wait(timeout=10)
    other_key = str(uuid4())
    other = queued(client, other_key, other=True)
    assert other.status_code == 202
    identifier = started.json()['operation_id']
    path = BASE + '/operations/' + identifier
    assert client.get(path, headers=headers()).json()['status'] == 'running'
    for _ in range(2):
        if remote:
            account_deletion.delete_account_data(db, OWNER)
        else:
            assert client.delete('/internal/v1/career/account', headers=headers()).status_code == 204
    assert client.get(path, headers=headers()).status_code == 404
    assert cancelled.wait(timeout=10)
    assert identifier not in operations.live
    assert queued(client).status_code == 409
    assert_no_jd(db)
    kept = other.json()['operation_id']
    assert queued(client, other_key, other=True).json()['operation_id'] == kept
    assert db.career_operations.find_one({'_id': kept, 'user_id': OTHER})


def test_account_barrier_expires_without_storing_the_owner_or_blocking_future_work(flow):
    client, db, _, _ = flow
    before = now()
    assert client.delete('/internal/v1/career/account', headers=headers()).status_code == 204
    marker, = db.account_erasures.find()
    assert set(marker) == {'_id', 'expires_at'} and OWNER not in marker['_id']
    assert abs((marker['expires_at'].replace(tzinfo=before.tzinfo) - before) - timedelta(hours=24)) < timedelta(seconds=5)
    assert db.account_erasures.index_information()['expires_at_1']['expireAfterSeconds'] == 0
    assert ingest(flow).status_code == 409
    assert_no_jd(db)
    db.account_erasures.update_one({'_id': marker['_id']}, {'$set': {'expires_at': before}})
    assert ingest(flow).status_code == 202


@pytest.mark.parametrize('purged', [False, True])
def test_resumed_screening_does_not_outlive_its_original_operation(flow, monkeypatch, purged):
    client, db, ai, _ = flow
    operations = client.app.state.operations
    with monkeypatch.context() as patch:
        patch.setattr(operations, 'launch', lambda *args: None)
        identifier = queued(client).json()['operation_id']
    end = now() + timedelta(seconds=30)
    db.career_operations.update_one({'_id': identifier}, {'$set': {
        'created_at': end - timedelta(hours=24), 'expires_at': end, 'lease_until': now() - timedelta(seconds=1)}})

    async def suspended(*args, **kwargs):
        if purged:
            account_deletion.delete_account_data(db, OWNER)
        else:
            db.career_operations.delete_one({'_id': identifier})
        monkeypatch.setattr(account_deletion, 'now', lambda: end + timedelta(hours=24 if purged else 0))
        return ALLOW

    monkeypatch.setattr(api, 'check_career_safety', suspended)
    assert client.get(BASE + '/operations/' + identifier, headers=headers()).status_code == 200
    task = operations.tasks.get(identifier)
    if task:
        client.portal.call(asyncio.wait_for, task, 10)
    assert_no_jd(db)
    assert not ai.calls


def test_queued_refusal_drops_the_input_without_claiming_state(flow, monkeypatch):
    client, db, ai, _ = flow
    decisions = []

    async def block(*args, **kwargs):
        decisions.append(kwargs['surface'])
        return SafetyVerdict(blocked=True, category=EXPLICIT_CONTENT)

    monkeypatch.setattr(api, 'check_career_safety', block)
    response = queued(client)
    assert response.status_code == 202
    identifier = response.json()['operation_id']
    task = client.app.state.operations.tasks.get(identifier)
    if task:
        client.portal.call(asyncio.wait_for, task, 10)
    assert client.get(BASE + '/operations/' + identifier, headers=headers()).status_code == 422
    record = db.career_operations.find_one({'_id': identifier})
    assert record['input'] is None and 'SQL is required.' not in str(record)
    assert decisions == ['jd_ingest'] and not ai.calls
    assert db.career_state.find_one({'_id': OWNER}) is None
    assert db.career_goals.find_one({'user_id': OWNER}) is None


@pytest.mark.parametrize('erase', [False, True])
def test_ambiguous_jd_insert_keeps_only_an_active_draft(flow, monkeypatch, erase):
    client, db, _, _ = flow
    rows = client.app.state.workspace_store.reviews.rows
    insert = rows.insert_one
    key = str(uuid4())

    def lose_acknowledgement(*args, **kwargs):
        if erase:
            account_deletion.delete_account_data(db, OWNER)
        insert(*args, **kwargs)
        raise AutoReconnect('Synthetic lost acknowledgement')

    with monkeypatch.context() as patch:
        patch.setattr(rows, 'insert_one', lose_acknowledgement)
        assert ingest(flow, key=key).status_code == 503
    draft = db.career_goals.find_one({'user_id': OWNER})
    if erase:
        assert draft is None
        assert db.career_state.find_one({'_id': OWNER}) is None
    else:
        assert draft['record_type'] == 'requirement_review'
        retry = ingest(flow, key=key)
        assert retry.status_code == 202, retry.text
        assert retry.json()['current']['goal']['_id'] == str(draft['_id'])


@pytest.mark.parametrize('has_goal', [False, True])
@pytest.mark.parametrize('pause_before', ['persist_target', 'replace_one'])
def test_superseded_jd_cannot_overwrite_the_winning_target(flow, monkeypatch, has_goal, pause_before):
    client, db, _, _ = flow
    monkeypatch.setattr(client.app.state.workflow, 'launch', lambda *args, **kwargs: None)
    if has_goal:
        assert ingest(flow).status_code == 202
    store = client.app.state.workspace_store.goals
    target = store if pause_before == 'persist_target' else store.goals
    persist = getattr(target, pause_before)
    first, second = str(uuid4()), str(uuid4())
    text = 'Second job: SQL is required.'
    winner = []

    def finish_newer_request(*args, **kwargs):
        monkeypatch.setattr(target, pause_before, persist)
        response = ingest(flow, text, second)
        assert response.status_code == 202, response.text
        winner.append(response.json())
        return persist(*args, **kwargs)

    monkeypatch.setattr(target, pause_before, finish_newer_request)
    rejected = ingest(flow, 'Earlier job: SQL is required.', first)
    assert rejected.status_code == 409, rejected.text
    saved, = winner
    winning_goal = saved['current']['goal']
    stored, = db.career_goals.find({'user_id': OWNER})
    assert stored['role'] == winning_goal['role'] == 'Second Analyst'
    assert stored['version'] == winning_goal['version']
    assert str(stored['source_review_id']) == winning_goal['source_review_id']
    replay = ingest(flow, text, second)
    assert replay.status_code == 202, replay.text
    assert replay.json()['session_id'] == saved['session_id']
    assert replay.json()['current']['goal']['role'] == winning_goal['role']


@pytest.mark.parametrize('point', ['extraction', 'draft_insert', 'goal_commit'])
def test_interrupted_jd_cannot_recreate_erased_content(flow, monkeypatch, point):
    client, db, _, _ = flow
    workspace = client.app.state.workspace_store
    db.career_goals.insert_one({'user_id': OTHER, 'record_type': 'requirement_review'})
    if point == 'extraction':
        workflow = client.app.state.workflow
        extract = workflow.extract

        async def purge_during_extraction(*args, **kwargs):
            result = await extract(*args, **kwargs)
            account_deletion.delete_account_data(db, OWNER)
            return result

        monkeypatch.setattr(workflow, 'extract', purge_during_extraction)
    else:
        target, name = ((workspace.reviews.rows, 'insert_one') if point == 'draft_insert'
                        else (workspace.goals, 'persist_target'))
        write = getattr(target, name)

        def purge_before_write(*args, **kwargs):
            account_deletion.delete_account_data(db, OWNER)
            return write(*args, **kwargs)

        monkeypatch.setattr(target, name, purge_before_write)

    response = ingest(flow)
    assert response.status_code == 409, response.text
    assert db.career_state.find_one({'_id': OWNER}) is None
    assert db.career_goals.find_one({'user_id': OWNER}) is None
    assert db.career_goals.count_documents({'user_id': OTHER}) == 1


def test_erasure_revokes_the_jd_lease_before_sweeping_goals(flow, monkeypatch):
    client, db, _, _ = flow
    ready, resume = Event(), Event()
    workflow = client.app.state.workflow
    extract = workflow.extract

    async def paused(*args, **kwargs):
        result = await extract(*args, **kwargs)
        ready.set()
        assert resume.wait(timeout=10)
        return result

    def goals_first(database, owner):
        database.career_goals.delete_many({'user_id': owner})
        resume.set()
        response = pending.result(timeout=10)
        database.career_state.delete_one({'_id': owner})
        assert response.status_code == 409, response.text

    monkeypatch.setattr(workflow, 'extract', paused)
    monkeypatch.setattr(account_deletion, 'delete_owner_data', goals_first)
    with ThreadPoolExecutor(max_workers=1) as pool:
        pending = pool.submit(ingest, flow)
        assert ready.wait(timeout=10)
        account_deletion.delete_account_data(db, OWNER)
    assert db.career_goals.find_one({'user_id': OWNER}) is None


def test_superseded_jd_discards_only_its_own_new_draft(flow, monkeypatch):
    client, db, _, _ = flow
    workspace = client.app.state.workspace_store
    activate = workspace.activate
    newer = str(uuid4())
    kept = db.career_goals.insert_one({'user_id': OWNER, 'record_type': 'requirement_review'}).inserted_id

    def supersede(*args, **kwargs):
        assert workspace.claim_input(OWNER, newer, 'new-digest', 'premium')
        return activate(*args, **kwargs)

    monkeypatch.setattr(workspace, 'activate', supersede)
    assert ingest(flow).status_code == 409
    assert workspace.row(OWNER)['incoming']['key'] == newer
    assert [row['_id'] for row in db.career_goals.find({'user_id': OWNER})] == [kept]


def test_recoverable_activation_error_preserves_the_draft_for_retry(flow, monkeypatch):
    client, db, _, _ = flow
    workspace = client.app.state.workspace_store
    key = str(uuid4())

    def retry_later(*args, **kwargs):
        raise GoalError('Retry later')

    with monkeypatch.context() as patch:
        patch.setattr(workspace, 'activate', retry_later)
        assert ingest(flow, key=key).status_code == 409
    draft = db.career_goals.find_one({'user_id': OWNER, 'record_type': 'requirement_review'})
    assert draft is not None
    activate = workspace.activate

    def lose_replay(*args, **kwargs):
        workspace.release_input(OWNER, key)
        return activate(*args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(workspace, 'activate', lose_replay)
        assert ingest(flow, key=key).status_code == 409
    assert db.career_goals.find_one({'_id': draft['_id']}) == draft
    response = ingest(flow, key=key)
    assert response.status_code == 202, response.text
    assert response.json()['current']['goal']['_id'] == str(draft['_id'])
