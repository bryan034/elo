"""OS-held CV provider concurrency, without providers."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
import fcntl
import multiprocessing
import os
from threading import Event
from uuid import uuid4
import pytest
from app.core.config import Settings
from app.domain.model_usage import ModelAdmissionError, ModelUsage
from tests.conftest import mutation, upload
from tests.test_conversation import Router, source_chat
from tests.test_conversation_security import open_chat, send, settled, PREFIX
from tests.test_interpretation import project_question, PERSONAL


def usage(directory, **settings):
    return ModelUsage(directory, replace(Settings(), **settings))


def test_one_owner_cannot_take_all_slots_and_busy_denials_are_free(tmp_path):
    first, second = usage(tmp_path), usage(tmp_path)
    entered, release = Event(), Event()
    def blocked():
        entered.set()
        assert release.wait(5)
    with ThreadPoolExecutor(max_workers=1) as executor:
        pending = executor.submit(first.run, 'owner-a', blocked)
        try:
            assert entered.wait(5)
            with pytest.raises(ModelAdmissionError, match='account is still running'):
                second.run('owner-a', lambda: pytest.fail('Owner concurrency bypass'))
            assert second.run('owner-b', lambda: 'independent') == 'independent'
        finally: release.set()
        pending.result(timeout=5)


def test_active_accounts_do_not_block_new_accounts_and_locks_are_private(tmp_path):
    guard = usage(tmp_path)
    entered, release = [Event() for _ in range(3)], Event()
    def blocked(index):
        entered[index].set()
        assert release.wait(5)
    with ThreadPoolExecutor(max_workers=3) as executor:
        pending = [executor.submit(guard.run, 'owner-' + str(i), blocked, i) for i in range(3)]
        try:
            assert all(event.wait(5) for event in entered)
            assert guard.run('owner-other', lambda: 'independent') == 'independent'
        finally: release.set()
        for future in pending: future.result(timeout=5)
    assert guard.run('owner-other', lambda: 'released') == 'released'
    assert len(list(guard.directory.iterdir())) == 4
    assert guard.directory.stat().st_mode & 0o777 == 0o700
    assert all(path.stat().st_mode & 0o777 == 0o600 for path in guard.directory.iterdir())


def test_legacy_slots_do_not_block_account_slots(tmp_path):
    guard = usage(tmp_path)
    descriptor = os.open(guard.directory / '0', os.O_RDWR | os.O_CREAT, 0o600)
    fcntl.flock(descriptor, fcntl.LOCK_EX)
    try:
        assert guard.run('owner-a', lambda: 'independent') == 'independent'
    finally:
        os.close(descriptor)


def test_async_cancellation_does_not_release_a_running_provider_thread(tmp_path):
    guard = usage(tmp_path)
    entered, release, finished = Event(), Event(), Event()
    def blocked():
        entered.set()
        try: assert release.wait(5)
        finally: finished.set()
    async def scenario():
        task = asyncio.create_task(asyncio.to_thread(guard.run, 'owner-a', blocked))
        try:
            assert await asyncio.to_thread(entered.wait, 5)
            task.cancel()
            with pytest.raises(asyncio.CancelledError): await task
            with pytest.raises(ModelAdmissionError, match='account is still running'):
                await asyncio.to_thread(guard.run, 'owner-a', lambda: None)
            assert await asyncio.to_thread(guard.run, 'owner-b', lambda: 'other') == 'other'
        finally: release.set()
        assert await asyncio.to_thread(finished.wait, 5)
    asyncio.run(scenario())


def child_provider(directory, entered):
    from time import sleep
    guard = ModelUsage(directory, Settings())
    def hold():
        entered.set()
        sleep(20)
    guard.run('owner-a', hold)


def test_process_death_releases_slot_without_an_expiring_lease(tmp_path):
    context = multiprocessing.get_context('spawn')
    entered = context.Event()
    process = context.Process(target=child_provider, args=(str(tmp_path), entered))
    process.start()
    guard = usage(tmp_path)
    try:
        assert entered.wait(10)
        with pytest.raises(ModelAdmissionError, match='account is still running'): guard.run('owner-a', lambda: None)
        process.terminate()
        process.join(10)
        assert not process.is_alive()
        assert guard.run('owner-a', lambda: 'after crash') == 'after crash'
    finally:
        if process.is_alive(): process.terminate()
        process.join(10)


def test_disabled_chat_interpreter_does_not_consume_an_extra_attempt(harness):
    client, app, *_ = harness
    _, question, chat = source_chat(harness)
    app.state.conversations.provider = Router([{'kind': 'clarify', 'item_id': question['item_id'],
        'question_id': question['id'], 'excerpt': PERSONAL}])
    app.state.interpreter.configured = False
    app.state.interpreter.failure = 'Interpretation is not configured.'
    chat = send(client, chat, PERSONAL)
    assert app.state.interpreter.calls == 1
    assert any(action['status'] == 'failed' for message in chat['messages'] for action in message['actions'])


def test_chat_receipt_replay_and_local_commands_do_not_consume_calls(harness):
    client, app, *_ = harness
    chat = open_chat(client)
    router = app.state.conversations.provider = Router()
    request = {'text': 'Explain the process', 'mutation_id': str(uuid4()), 'expected_revision': chat['revision']}
    assert client.post(PREFIX + '/' + chat['id'] + '/messages', json=request).status_code == 200
    settled(client, chat['id'])
    assert len(router.calls) == 1
    assert client.post(PREFIX + '/' + chat['id'] + '/messages', json=request).status_code == 200
    assert client.get(PREFIX + '/' + chat['id']).status_code == 200
    current = client.get(PREFIX + '/' + chat['id']).json()
    send(client, current, 'Review', command='review')
    assert len(router.calls) == 1


def test_parser_failures_do_not_dispatch_model_calls(harness, monkeypatch):
    client, app, *_ = harness
    def fail_if_called(*args, **kwargs):
        pytest.fail('Invalid documents must not reach the model')
    monkeypatch.setattr(app.state.extractor, 'extract', fail_if_called)
    saved = upload(client, b'PK\x03\x04broken synthetic archive').json()
    app.state.worker.run_once()
    assert client.get('/api/v1/cv/' + saved['id']).json()['status'] == 'failed'


def test_routing_blocks_same_owner_extraction_and_answers_but_other_owner_runs(harness):
    client, app, *_ = harness
    cv, question, answer_path = project_question(harness)
    chat = open_chat(client, cv['id'])
    router = app.state.conversations.provider = Router()
    entered, release = Event(), Event()
    def hold():
        entered.set()
        assert release.wait(5)
    router.callback = hold
    response = client.post(PREFIX + '/' + chat['id'] + '/messages', json={
        'text': 'Explain this source', 'mutation_id': str(uuid4()), 'expected_revision': chat['revision']})
    assert response.status_code == 200
    try:
        assert entered.wait(5)
        answered = client.put(answer_path, json=mutation(cv['version'], action='answer', answer=PERSONAL)).json()
        saved = next(q for q in answered['clarifications'] if q['id'] == question['id'])
        assert saved['answer'] == PERSONAL and 'account is still running' in saved['interpretation_error']
        assert app.state.interpreter.calls == 0
        own_upload = upload(client).json()
        app.state.worker.run_once()
        app.state.worker.run_once()
        failed = client.get('/api/v1/cv/' + own_upload['id']).json()
        assert failed['status'] == 'failed' and 'account is still running' in failed['error']['message']
        client.headers['Authorization'] = 'Bearer owner-b'
        other = upload(client).json()
        app.state.worker.run_once()
        app.state.worker.run_once()
        assert client.get('/api/v1/cv/' + other['id']).json()['status'] == 'ready'
    finally:
        release.set()
        client.headers['Authorization'] = 'Bearer owner-a'
    settled(client, chat['id'])


@pytest.mark.parametrize('name,value', [
    ('CV_MODEL_CONCURRENT_PER_OWNER', '32'),
])
def test_model_configuration_rejects_unbounded_or_unfair_limits(monkeypatch, name, value):
    monkeypatch.setenv(name, value)
    with pytest.raises(RuntimeError): Settings.environment()




def test_many_same_account_calls_ignore_the_retired_daily_limit(tmp_path, monkeypatch):
    monkeypatch.setenv('CV_MODEL_CALLS_PER_OWNER_PER_DAY', '1')
    guard = ModelUsage(tmp_path, Settings.environment())
    assert [guard.run('owner', lambda: 'called') for _ in range(130)] == ['called'] * 130
