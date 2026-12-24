import json
import os
from pathlib import Path
from secrets import token_urlsafe
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app.core.security import digest
from app.domain.legal import PRIVACY_VERSION, TERMS_VERSION
from app.feedback.access import Operator
from app.feedback.console import create_console
from app.feedback.demo import check_reviewer
from app.feedback.intake import enabled
from app.main import create_app
from app.schemas.product_feedback import FeedbackReceipt, ProductFeedback

GATES = {'AUTH_MODE': 'local_test', 'APP_ENV': 'development', 'STRIPE_PAYMENTS_ENABLED': 'false',
         'PRODUCT_FEEDBACK_ENABLED': '1', 'ELO_SYNTHETIC_TEST_FIXTURES': '1'}
ORIGIN = 'http://127.0.0.1:8787'
PATH = '/api/v1/profile/product-feedback'


def enable(monkeypatch):
    for key, value in GATES.items():
        monkeypatch.setenv(key, value)
    monkeypatch.setenv('FEEDBACK_CONSOLE_PORT', '8787')


def test_review_requires_exact_effective_collection_permissions():
    resource = {'db': 'elo_profile', 'collection': 'product_feedback'}
    privilege = {'resource': resource, 'actions': ['find', 'insert', 'update', 'remove', 'createIndex']}
    check_reviewer([privilege])
    for privileges in ([], [privilege, privilege], [{**privilege, 'resource': {**resource, 'collection': ''}}],
                       [{**privilege, 'resource': {**resource, 'db': 'elo_jobs'}}],
                       [{**privilege, 'actions': [*privilege['actions'], 'dropDatabase']}]):
        with pytest.raises(RuntimeError):
            check_reviewer(privileges)


@pytest.mark.parametrize('missing', GATES)
def test_no_partial_gate(monkeypatch, missing):
    enable(monkeypatch)
    assert enabled()
    monkeypatch.delenv(missing)
    assert not enabled()
    with pytest.raises(RuntimeError):
        create_console()
    monkeypatch.setenv(missing, {'APP_ENV': 'production', 'AUTH_MODE': 'email',
                                'STRIPE_PAYMENTS_ENABLED': 'true'}.get(missing, '0'))
    assert not enabled()


@pytest.mark.parametrize('production', [True, False])
def test_public_app_off_and_no_review_endpoints(monkeypatch, production):
    monkeypatch.delenv('ADMIN_INTERNAL_TOKEN', raising=False)
    monkeypatch.delenv('GOOGLE_CLIENT_ID', raising=False)
    monkeypatch.setenv('STRIPE_PAYMENTS_ENABLED', 'false')
    if production:
        for name, value in {
            'APP_ENV': 'production', 'AUTH_MODE': 'email', 'OTP_HASH_SECRET': 'x' * 48,
            'SMTP_HOST': 'smtp.example.test', 'SMTP_PORT': '587', 'SMTP_SECURITY': 'starttls',
            'SMTP_USERNAME': 'synthetic', 'SMTP_PASSWORD': 'synthetic', 'SMTP_FROM': 'no-reply@example.test',
        }.items():
            monkeypatch.setenv(name, value)
        monkeypatch.setenv('PRODUCT_FEEDBACK_ENABLED', '1')
        monkeypatch.setenv('ELO_SYNTHETIC_TEST_FIXTURES', '1')
    else:
        monkeypatch.setenv('AUTH_MODE', 'local_test')
        monkeypatch.delenv('PRODUCT_FEEDBACK_ENABLED', raising=False)
    with TestClient(create_app(repository=object())) as client:
        assert client.get('/api/v1/profile/auth-config?mode=local_test').json() == {
            'mode': 'email' if production else 'local_test', 'email_password_enabled': True,
            'google_enabled': False, 'linkedin_enabled': False, 'email_verification_required': True,
            'development_tools_enabled': not production, 'admin_enabled': False,
            'product_feedback_enabled': False, 'payments_enabled': False,
            'terms_version': TERMS_VERSION, 'privacy_version': PRIVACY_VERSION,
        }
        command = {'mutation_id': str(uuid4()), 'area': 'settings', 'text': 'synthetic'}
        assert client.post(PATH, json=command, headers={'X-Operator': 'true'}).status_code == 404
        assert client.post('/unlock', json={}).status_code == 404
        assert client.get('/review/inbox').status_code == 404
        assert client.get('/api/v1/profile/product-feedback/review').status_code == 404


def test_no_other_profile_models_in_feedback_schema():
    folder = Path(__file__).resolve().parents[3] / 'contracts/api/models'
    for name, schema in [('product-feedback', ProductFeedback), ('feedback-receipt', FeedbackReceipt)]:
        assert json.loads((folder / f'{name}.schema.json').read_text()) == schema.model_json_schema()


def test_operator_unlock_is_one_use_and_enforces_origin_host_and_csrf(tmp_path, monkeypatch):
    enable(monkeypatch)
    grant = tmp_path / 'grant'
    access = Operator(grant)
    with TestClient(create_console(object(), access), base_url=ORIGIN) as client:
        response = client.get('/')
        assert response.status_code == 200 and response.headers['cache-control'] == 'no-store'
        assert "frame-ancestors 'none'" in response.headers['content-security-policy']
        assert client.get('/review/inbox', headers={'Authorization': 'Bearer elo', 'X-Role': 'operator',
                                                   'Cookie': 'elo_session=spoofed'}).status_code == 401
        assert client.get('/review/inbox', headers={'Host': 'other.test'}).status_code == 403
        assert client.get('/', headers={'Origin': 'https://foreign.test'}).status_code == 403
        code = token_urlsafe(24)
        access.issue(digest(code))
        body = {'code': code}
        for headers in ({}, {'Origin': 'http://localhost:8787'}, {'Origin': ORIGIN, 'Sec-Fetch-Site': 'cross-site'}):
            assert client.post('/unlock', headers=headers, json=body).status_code == 403
        origin = {'Origin': ORIGIN}
        os.utime(grant / digest(code), (1, 1))
        assert client.post('/unlock', headers=origin, json=body).status_code == 401
        access.issue(digest(code))
        other = token_urlsafe(24)
        access.issue(digest(other))
        assert client.post('/unlock', headers=origin, json={'code': token_urlsafe(24)}).status_code == 401
        result = client.post('/unlock', headers=origin, json=body)
        assert result.status_code == 200
        assert client.post('/unlock', headers=origin, json=body).status_code == 401
        session = result.json()
        headers = {**origin, 'Authorization': 'Feedback ' + session['token']}
        csrf = {'X-Feedback-CSRF': session['csrf']}
        for path in ('/review/fixtures', *(f'/review/{uuid4()}/{verb}' for verb in ('reject', 'approve', 'investigate'))):
            assert client.post(path, headers=headers, json={}).status_code == 401
            assert client.post(path, headers={**headers, **csrf, 'Origin': 'null'}, json={}).status_code == 403
            denied = client.options(path, headers={'Origin': 'https://foreign.test'})
            assert denied.status_code == 403 and 'access-control-allow-origin' not in denied.headers
            invalid = client.post(path, headers={**headers, **csrf}, json={'private synthetic note': 'xxx'})
            assert invalid.status_code == 422 and 'private' not in invalid.text
        assert client.post('/review/fixtures', headers={**headers, **csrf}, json={'text': 'a' * 25000}).status_code == 400
        assert client.get('/docs', headers=headers).status_code == 404
        assert client.post('/review/lock', headers={**headers, **csrf}, json={}).status_code == 200
        assert client.get('/review/inbox', headers=headers).status_code == 401
        session = client.post('/unlock', headers=origin, json={'code': other}).json()
        headers['Authorization'] = 'Feedback ' + session['token']
        access.sessions[headers['Authorization']] = (0, session['csrf'])
        assert client.get('/review/inbox', headers=headers).status_code == 401
