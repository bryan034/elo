"""Only one CV per account can be analysed at a time."""
from uuid import uuid4
import pytest
from tests.conftest import docx, mutation, upload


BUSY = 'Another CV is still being analysed. Upload a new CV once it reaches review.'


def status(client, cv_id):
    return client.get('/api/v1/cv/' + cv_id).json()


@pytest.mark.parametrize('stage', ['queued', 'processing'])
def test_new_upload_is_rejected_while_another_cv_is_analysed(harness, stage):
    client, app, *_ = harness
    first = upload(client).json()
    if stage == 'processing':
        worker = app.state.worker
        assert worker.claim(app.state.repository.get('owner-a', first['id']))
        assert app.state.repository.get('owner-a', first['id'])['operation']['status'] == 'processing'
    second = upload(client, data=docx(['A different synthetic CV']))
    assert second.status_code == 409 and second.json()['detail'] == BUSY
    assert [cv['id'] for cv in client.get('/api/v1/cv').json()['cvs']] == [first['id']]


def test_new_upload_is_allowed_once_the_previous_cv_reaches_review(harness):
    client, app, *_ = harness
    first = upload(client).json()
    app.state.worker.run_once()
    assert status(client, first['id'])['status'] == 'ready'
    second = upload(client, data=docx(['A different synthetic CV']))
    assert second.status_code == 202, second.text


def test_new_upload_is_allowed_once_the_previous_cv_fails(harness):
    client, app, extractor, *_ = harness
    first = upload(client).json()
    extractor.failure = 'Synthetic processing failure'
    app.state.worker.run_once()
    assert status(client, first['id'])['status'] == 'failed'
    second = upload(client, data=docx(['A different synthetic CV']))
    assert second.status_code == 202, second.text


def test_new_upload_is_allowed_once_the_analysed_cv_is_deleted(harness):
    client, *_ = harness
    first = upload(client).json()
    assert client.request('DELETE', '/api/v1/cv/' + first['id'], json=mutation(first['version'])).status_code == 200
    assert upload(client, data=docx(['A different synthetic CV'])).status_code == 202


def test_replaying_the_analysed_upload_still_returns_it(harness):
    client, *_ = harness
    key = str(uuid4())
    first = upload(client, mutation_id=key)
    assert first.status_code == 202
    replay = upload(client, mutation_id=key)
    assert replay.status_code == 202 and replay.json()['id'] == first.json()['id']


def test_reupload_of_another_source_is_rejected_while_a_cv_is_analysed(harness):
    client, app, _, _, profile = harness
    profile.account_type = 'premium'
    saved = upload(client).json()
    app.state.worker.run_once()
    saved = status(client, saved['id'])
    assert upload(client, data=docx(['A different synthetic CV'])).status_code == 202
    reupload = upload(client, cv_id=saved['id'], expected_version=saved['version'])
    assert reupload.status_code == 409 and reupload.json()['detail'] == BUSY
    assert status(client, saved['id'])['status'] == 'ready'


def test_retrying_a_failed_cv_is_rejected_while_another_cv_is_analysed(harness):
    client, app, extractor, *_ = harness
    failed = upload(client).json()
    extractor.failure = 'Synthetic processing failure'
    app.state.worker.run_once()
    failed = status(client, failed['id'])
    assert failed['status'] == 'failed'
    assert upload(client, data=docx(['A different synthetic CV'])).status_code == 202
    retry = client.post('/api/v1/cv/operations/' + failed['operation_id'] + '/retry', json=mutation(failed['version']))
    assert retry.status_code == 409
    assert retry.json()['detail'] == 'Another CV is still being analysed. Retry this CV once it reaches review.'
    assert status(client, failed['id'])['status'] == 'failed'
