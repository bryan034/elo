from copy import deepcopy
import logging
from uuid import uuid4
import pytest
from pydantic import BaseModel, ValidationError, field_validator
from pydantic_core import PydanticCustomError
from app.domain.service import detail, now
from app.domain.errors import Conflict
from app.workers.ingestion import _log_invalid_extraction
from tests.conftest import allow_parallel_analysis, ready, upload, mutation, docx, select


def test_saved_sparse_upload_reload_and_idempotency(harness):
    client, app, *_ = harness
    key = str(uuid4())
    first = upload(client, docx(['Education: Example University']), mutation_id=key)
    assert first.status_code == 202
    assert first.json()['status'] == 'queued'
    assert upload(client, docx(['Education: Example University']), mutation_id=key).json()['id'] == first.json()['id']
    assert upload(client, docx(['Different file']), mutation_id=key).status_code == 409
    app.state.worker.run_once()
    result = client.get('/api/v1/cv/operations/' + first.json()['operation_id'])
    assert result.status_code == 200
    assert result.json()['status'] == 'ready'
    assert result.json()['skills'] == []
    assert result.json()['items'][0]['kind'] == 'education'
    assert result.headers['cache-control'] == 'no-store'
    assert client.get('/api/v1/cv').json()['selection'] == {'cv_id': first.json()['id'], 'version': 1}
    saved = app.state.repository.get('owner-a', first.json()['id'])
    assert 'blocks' not in saved and 'text' not in saved and 'file_url' not in saved


def test_owner_isolation_revocation_and_onboarding(harness):
    client, app, _, _, profile = harness
    cv = ready(harness)
    client.headers['Authorization'] = 'Bearer owner-b'
    assert client.get('/api/v1/cv').json()['cvs'] == []
    assert client.get('/api/v1/cv/' + cv['id']).status_code == 404
    assert client.get('/api/v1/cv/operations/' + cv['operation_id']).status_code == 404
    assert client.put('/api/v1/cv/selection', json=mutation(0, cv_id=cv['id'])).status_code == 404
    assert client.patch(f"/api/v1/cv/{cv['id']}/items/{cv['items'][0]['id']}", json=mutation(cv['version'], action='remove')).status_code == 404
    profile.onboarding = False
    assert client.get('/api/v1/cv').status_code == 403
    profile.revoked = True
    assert client.get('/api/v1/cv').status_code == 401
    client.headers.pop('Authorization')
    assert client.get('/api/v1/cv').status_code == 401


def test_newest_ready_upload_is_selected_once_and_an_explicit_choice_stays(harness):
    client, app, *_ = harness
    first, second = ready(harness), ready(harness)
    assert client.get('/api/v1/cv').json()['selection']['cv_id'] == second['id']
    chosen = select(client, first['id']).json()
    assert chosen['cv_id'] == first['id']
    assert upload(client, cv_id=second['id'], expected_version=second['version']).status_code == 202
    app.state.worker.run_once()
    assert client.get('/api/v1/cv/' + second['id']).json()['status'] == 'ready'
    assert client.get('/api/v1/cv').json()['selection'] == chosen


def test_corrections_noops_replay_stale_write_and_reprocessing(harness):
    client, app, *_ = harness
    cv = ready(harness)
    item = cv['items'][1]
    path = f"/api/v1/cv/{cv['id']}/items/{item['id']}"
    unchanged = client.patch(path, json=mutation(cv['version'], action='update', title=item['title'])).json()
    assert unchanged['version'] == cv['version'] and unchanged['effective_version'] == cv['effective_version']
    request = mutation(cv['version'], action='update', description='I built the Python API with supervision.')
    edited = client.patch(path, json=request).json()
    assert edited['version'] > cv['version']
    assert edited['items'][1]['provenance'] == 'user_corrected'
    assert client.patch(path, json=request).json()['version'] == edited['version']
    assert client.patch(path, json=mutation(cv['version'], action='remove')).status_code == 409
    removed = client.patch(path, json=mutation(edited['version'], action='remove')).json()
    assert removed['items'][1]['removed']
    repeated = client.patch(path, json=mutation(removed['version'], action='remove')).json()
    assert repeated['effective_version'] == removed['effective_version']
    queued = upload(client, cv_id=cv['id'], expected_version=removed['version'])
    assert queued.status_code == 202, queued.text
    app.state.worker.run_once()
    reprocessed = client.get('/api/v1/cv/' + cv['id']).json()
    assert reprocessed['items'][1]['removed']
    assert reprocessed['extraction_version'] == 2
    assert reprocessed['effective_version'] == removed['effective_version']
    assert upload(client, docx(['different']), cv_id=cv['id'], expected_version=reprocessed['version']).status_code == 409
    assert app.state.repository.get('owner-a', cv['id'])['history']


def test_model_failure_does_not_publish_partial_extraction(harness):
    client, app, extractor, *_ = harness
    extractor.payload = {'items': [{'kind': 'skill', 'title': 'Invented', 'description': 'invalid source', 'explicit': True,
        'evidence': [{'block_id': 'b1', 'excerpt': 'never appeared'}]}]}
    cv = upload(client).json()
    app.state.worker.run_once()
    result = client.get('/api/v1/cv/' + cv['id']).json()
    assert result['status'] == 'failed'
    assert result['items'] == [] and result['extraction_version'] == 0


def test_upload_enforces_exact_file_limit_and_actual_format(harness):
    from dataclasses import replace
    from app.main import create_app
    from fastapi.testclient import TestClient
    client, app, extractor, targets, _ = harness
    settings = replace(app.state.settings, max_file_bytes=2048)
    small = create_app(repository=app.state.repository, profile_client=app.state.profile_client,
        extractor=extractor, target_provider=targets, settings=settings, start_worker=False)
    with TestClient(small) as limited:
        limited.headers['Authorization'] = 'Bearer owner-a'
        exact = docx().ljust(2048, b' ')
        response = upload(limited, exact)
        assert response.status_code == 202
        small.state.worker.run_once()
        assert limited.get('/api/v1/cv/' + response.json()['id']).json()['status'] == 'ready'
        assert upload(limited, exact + b' ').status_code == 413
        assert upload(limited, b'fake PDF', name='resume.pdf').status_code == 422
        assert upload(limited, b'plain text').status_code == 422
        assert limited.get('/api/v1/cv/policy').json()['max_file_bytes'] == 2048
