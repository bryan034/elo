from uuid import uuid4
import pytest

from tests.conftest import docx, mutation, ready, upload
from tests.test_storage_capacity import expire, limits


@pytest.mark.parametrize('file_type, data, mime', [
    ('pdf', b'%PDF-1.7\nsynthetic', 'application/pdf'),
    ('docx', docx(), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
])
def test_original_is_private_durable_and_deleted_with_saved_cv(harness, monkeypatch, file_type, data, mime):
    client, app, *_ = harness
    assert client.get('/api/v1/cv/policy').json()['original_retention_hours'] is None
    cv = upload(client, name=f'private; name.{file_type}', data=data).json()
    path = f"/api/v1/cv/{cv['id']}"
    download = path + '/download'
    monkeypatch.setattr('app.workers.ingestion.now', lambda: 4102444800)
    app.state.worker.cleanup()
    assert app.state.service.capacity.entry(cv['id'])['bytes'] == len(data)
    assert client.get(download, headers={'Authorization': ''}).status_code == 401
    assert client.get(download, headers={'Authorization': 'Bearer owner-b'}).status_code == 404
    result = client.get(download)
    assert result.status_code == 200 and result.content == data
    assert result.headers['content-type'] == mime
    assert result.headers['content-disposition'] == f'attachment; filename="CV.{file_type}"'
    assert result.headers['x-content-type-options'] == 'nosniff'
    assert result.headers['cache-control'] == 'no-store'
    assert client.request('DELETE', path, json=mutation(cv['version'])).status_code == 200
    assert client.get(download).status_code == 404
    assert not app.state.files.exists(cv['id'])
    assert app.state.service.capacity.entry(cv['id']) is None


def test_expired_original_inaccessible_before_cleanup_replay_and_explicit_resupply(harness):
    client, app, *_ = harness
    key = str(uuid4())
    cv = upload(client, mutation_id=key).json()
    app.state.worker.run_once()
    path = f"/api/v1/cv/{cv['id']}"
    expire(app.state.repository, 'owner-a', cv['id'])
    assert app.state.files.exists(cv['id'])
    assert client.get('/api/v1/cv').json()['cvs'][0]['source_available'] is False
    assert upload(client, mutation_id=key).json()['source_available'] is False
    assert client.get(path + '/download').status_code == 404
    app.state.worker.cleanup()
    assert not app.state.files.exists(cv['id'])
    saved = client.get(path).json()
    assert saved['items'] and not saved['source_available']
    assert client.get(path + '/download').status_code == 404
    assert upload(client, cv_id=cv['id'], expected_version=saved['version']).status_code == 202
    assert client.get(path + '/download').content == docx()
    assert 'original_expires_at' not in app.state.repository.get('owner-a', cv['id'])


def test_missing_or_wrong_bytes_are_never_downloaded(harness):
    client, app, *_ = harness
    cv = ready(harness)
    path = f"/api/v1/cv/{cv['id']}/download"
    app.state.files.remove(cv['id'])
    assert client.get(path).status_code == 404
    app.state.files.write(cv['id'], docx(['A different file']))
    assert client.get(path).status_code == 404


def test_saved_bytes_count_until_deletion_and_account_erasure(harness):
    client, app, *_ = harness
    if not hasattr(app.state.repository, 'collection'):
        pytest.skip('Account deletion requires MongoDB.')
    limits(app, max_original_bytes_per_owner=len(docx()))
    cv = ready(harness)
    denied = upload(client)
    assert denied.status_code == 409 and 'Delete a saved CV' in denied.json()['detail']
    other = app.state.service.upload('owner-b', 1, 'other.docx', 'docx', docx(), str(uuid4()))
    assert client.delete('/internal/v1/cv/account').status_code == 204
    assert not app.state.files.exists(cv['id'])
    assert app.state.service.capacity.entry(cv['id']) is None
    assert app.state.files.exists(other['_id'])
