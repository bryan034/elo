import asyncio
import time
import httpx
import pytest
from app.clients.assessment import AssessmentNotifier, ChangeBatch
from tests.conftest import ready, mutation, select, upload, allow_parallel_analysis
from tests.test_interpretation import project_question, mixed_output, PERSONAL
from tests.test_review_completion import finished_review


def test_a_delayed_change_cannot_start_a_notification_after_shutdown():
    calls = []

    def receive(request):
        calls.append(request.url.path)
        return httpx.Response(202)

    async def run():
        async with httpx.AsyncClient(base_url='http://assessment.test', transport=httpx.MockTransport(receive)) as client:
            notifier = AssessmentNotifier(client, coalesce_seconds=0)
            batch = ChangeBatch(notifier, 'Bearer synthetic', asyncio.get_running_loop())
            batch.mark()
            await asyncio.sleep(0)
            await notifier.close()
            await asyncio.sleep(.01)
            assert not notifier.tasks

    asyncio.run(run())
    assert not calls


def recorder(app):
    notifier = app.state.assessment_notifier
    notifier.coalesce_seconds = 0
    transport = notifier.client._transport.handler
    quiet(transport)
    transport.calls.clear()
    return transport


def notified(transport, count=1, wait=2.0):
    deadline = time.monotonic() + wait
    while len(transport.calls) < count and time.monotonic() < deadline: time.sleep(.01)
    return transport.calls


def quiet(transport, wait=.3):
    time.sleep(wait)
    return transport.calls


def test_selection_change_notifies_assessment_with_the_callers_bearer(harness, monkeypatch):
    client, app, *_ = harness
    allow_parallel_analysis(app, monkeypatch)
    first, second = ready(harness), ready(harness)
    transport = recorder(app)
    assert select(client, first['id']).status_code == 200
    calls = notified(transport)
    assert calls == [{'path': '/internal/v1/assessments/inputs-changed', 'authorization': 'Bearer owner-a',
                      'body': b'{"source":"cv"}'}]
    transport.calls.clear()
    assert select(client, second['id']).status_code == 200
    assert len(notified(transport)) == 1


def test_reads_replays_and_rejected_writes_do_not_notify(harness, monkeypatch):
    client, app, *_ = harness
    allow_parallel_analysis(app, monkeypatch)
    cv, other = ready(harness), ready(harness)
    version = client.get('/api/v1/cv').json()['selection']['version']
    body = mutation(version, cv_id=cv['id'])
    assert client.put('/api/v1/cv/selection', json=body).json()['version'] == version + 1
    transport = recorder(app)
    assert client.put('/api/v1/cv/selection', json=body).status_code == 200
    assert client.put('/api/v1/cv/selection', json=mutation(version + 1, cv_id=cv['id'])).status_code == 200
    assert client.put('/api/v1/cv/selection', json=mutation(version, cv_id=other['id'])).status_code == 409
    assert client.get('/api/v1/cv').status_code == 200
    assert client.get('/api/v1/cv/' + cv['id']).status_code == 200
    item = cv['items'][0]
    assert client.patch(f"/api/v1/cv/{cv['id']}/items/{item['id']}",
                        json=mutation(cv['version'] + 5, action='update', title='Stale')).status_code == 409
    assert client.patch(f"/api/v1/cv/{cv['id']}/items/{item['id']}",
                        json=mutation(cv['version'], action='update', title=item['title'])).status_code == 200
    assert quiet(transport) == []


def test_item_edit_notifies_assessment(harness):
    client, app, *_ = harness
    cv = ready(harness)
    transport = recorder(app)
    item = cv['items'][0]
    saved = client.patch(f"/api/v1/cv/{cv['id']}/items/{item['id']}", json=mutation(cv['version'], action='update', title='Corrected title'))
    assert saved.status_code == 200 and saved.json()['effective_version'] > cv['effective_version']
    assert len(notified(transport)) == 1


def test_review_completion_notifies_assessment(harness):
    client, app, *_ = harness
    cv, question, path = project_question(harness)
    finished_review(app, cv['id'])
    app.state.interpreter.payload = mixed_output
    transport = recorder(app)
    saved = client.put(path, json=mutation(cv['version'], action='answer', answer=PERSONAL)).json()
    assert saved['profile_reviewed_effective_version'] == saved['effective_version']
    assert notified(transport)[0]['authorization'] == 'Bearer owner-a'


def test_deleting_the_selected_cv_notifies_assessment(harness):
    client, app, *_ = harness
    cv = ready(harness)
    assert select(client, cv['id']).status_code == 200
    transport = recorder(app)
    notified(transport)
    transport.calls.clear()
    response = client.request('DELETE', '/api/v1/cv/' + cv['id'], json=mutation(cv['version']))
    assert response.status_code == 200 and response.json()['selection']['cv_id'] is None
    assert len(notified(transport)) == 1


def test_upload_notifies_but_worker_completion_without_a_bearer_does_not(harness):
    client, app, *_ = harness
    transport = recorder(app)
    assert upload(client).status_code == 202
    assert len(notified(transport)) == 1
    transport.calls.clear()
    app.state.worker.run_once()
    assert quiet(transport) == []


@pytest.mark.parametrize('failure', ['status', 'network'])
def test_a_failing_assessment_never_fails_the_users_write(harness, caplog, failure):
    client, app, *_ = harness
    cv = ready(harness)
    transport = recorder(app)
    if failure == 'status': transport.status = 503
    else: transport.failure = httpx.ConnectError('unreachable')
    with caplog.at_level('WARNING', logger='app.clients.assessment'):
        item = cv['items'][0]
        assert client.patch(f"/api/v1/cv/{cv['id']}/items/{item['id']}",
                            json=mutation(cv['version'], action='update', title='Corrected title')).status_code == 200
        notified(transport)
        deadline = time.monotonic() + 2
        while not caplog.records and time.monotonic() < deadline: time.sleep(.01)
    assert 'Assessment inputs-changed notification' in caplog.text
    assert 'owner-a' not in caplog.text


def test_a_slow_assessment_is_abandoned_after_the_timeout():
    class Slow:
        async def post(self, *_args, **_kwargs): await asyncio.sleep(10)
    started = time.monotonic()
    asyncio.run(AssessmentNotifier(Slow()).notify('Bearer owner-a'))
    assert time.monotonic() - started < 3
