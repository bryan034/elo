import json
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import app, create_app
from tests.conftest import TOKEN

INTERNAL = '/internal/v1/notifications'


def test_published_contract_matches_the_running_service():
    contract = Path(__file__).resolve().parents[3] / 'contracts/api/notification.yaml'
    assert json.loads(contract.read_text()) == app.openapi()


def test_notifications_require_an_authenticated_session():
    with TestClient(create_app(internal_token=TOKEN)) as client:
        for method, path in (('GET', ''), ('GET', '/unread-count'), ('POST', '/read-all'), ('POST', '/n1/read'),
                             ('DELETE', '/n1'), ('DELETE', '?section=roadmap')):
            response = client.request(method, f'/api/v1/notifications{path}')
            assert response.status_code == 401, (method, path)
            assert response.headers['Cache-Control'] == 'no-store'
        assert client.delete(f'{INTERNAL}/account').status_code == 401


def test_service_writes_need_the_configured_token():
    with TestClient(create_app(internal_token=TOKEN)) as client:
        for headers in ({}, {'X-Notification-Token': 'wrong'}, {'X-Notification-Token': ''},
                        {'Authorization': f'Bearer {TOKEN}'}):
            response = client.post(INTERNAL, headers=headers, json={})
            assert response.status_code == 401, headers
            assert response.json()['code'] == 'internal_token'
        assert client.post(INTERNAL, headers={'X-Notification-Token': TOKEN}, json={}).status_code == 503


def test_service_writes_are_refused_while_no_token_is_configured(monkeypatch):
    monkeypatch.setenv('NOTIFICATION_INTERNAL_TOKEN', '   ')
    with TestClient(create_app()) as client:
        for headers in ({}, {'X-Notification-Token': ''}, {'X-Notification-Token': '   '}):
            response = client.post(INTERNAL, headers=headers, json={})
            assert response.status_code == 503
            assert response.json()['code'] == 'internal_disabled'
