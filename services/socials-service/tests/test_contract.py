import json
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import app, create_app


def test_published_contract_matches_the_running_service():
    contract = Path(__file__).resolve().parents[3] / 'contracts/api/socials.yaml'
    assert json.loads(contract.read_text()) == app.openapi()


def test_both_event_features_extend_the_same_contract(monkeypatch):
    contracts = Path(__file__).resolve().parents[3] / 'contracts/api'
    document = json.loads((contracts / 'socials.yaml').read_text(encoding='utf-8'))
    for name in ('socials-external-events.yaml', 'socials-community.yaml'):
        extension = json.loads((contracts / name).read_text(encoding='utf-8'))
        assert document['paths'].keys().isdisjoint(extension['paths'])
        document['paths'].update(extension['paths'])
        for kind, definitions in extension['components'].items():
            shared = document['components'][kind]
            for key in shared.keys() & definitions.keys():
                assert shared[key] == definitions[key]
            shared.update(definitions)

    monkeypatch.setenv('APP_ENV', 'development')
    monkeypatch.setenv('ELO_EVENT_DISCOVERY', 'true')
    monkeypatch.setenv('ELO_EVENT_HOSTING', 'true')
    assert create_app().openapi() == document


def test_socials_requires_an_authenticated_session():
    with TestClient(create_app(recover=False)) as client:
        for path in ('workspace', 'profile', 'agenda', 'expert/listing', 'expert/requests', 'operator/reports', 'expert-application',
                     'expert-application/status', 'operator/expert-applications', 'operator/expert-applications/member'):
            response = client.get(f'/api/v1/socials/{path}')
            assert response.status_code == 401
            assert response.headers['Cache-Control'] == 'no-store'
        for method, path in (
            ('PUT', 'profile'), ('PUT', 'expert/listing'), ('PUT', 'expert/availability'),
            ('PUT', 'expert-application'), ('POST', 'expert-application/work-email/code'),
            ('POST', 'expert-application/work-email/verify'), ('POST', 'expert-application/submit'),
            ('POST', 'operator/expert-applications/member/decision'),
        ):
            response = client.request(method, f'/api/v1/socials/{path}', json={})
            assert response.status_code == 401
            assert response.headers['Cache-Control'] == 'no-store'
