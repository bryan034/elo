"""Profile tells Assessment after committed evidence changes, never at the owner's expense."""
import logging
import requests
from tests.test_capabilities import database, repo, client
from tests.test_skills_profile import entry, write

PATH = '/api/v1/profile/capabilities'
HEADERS = {'Authorization': 'Bearer alice'}
TARGET = 'http://assessment-service:8000/internal/v1/assessments/inputs-changed'


def create(client, version=0, key='add-one', name='SQL', headers=HEADERS):
    return client.post(PATH, headers=headers, json={'expected_version': version, 'mutation_id': key, 'name': name,
                                                    'description': 'Wrote synthetic joins.', 'mode': 'new'})


def test_declaration_change_notifies_with_the_forwarded_bearer(client, assessment_notifications):
    assert create(client).status_code == 200
    assert assessment_notifications == [{'url': TARGET, 'json': {'source': 'profile'},
        'headers': {'Authorization': 'Bearer alice'}, 'timeout': 2, 'allow_redirects': False}]


def test_configured_assessment_url_is_used(client, assessment_notifications, monkeypatch):
    monkeypatch.setenv('ASSESSMENT_SERVICE_URL', 'http://assessment.test:9000/')
    assert create(client).status_code == 200
    assert assessment_notifications[0]['url'] == 'http://assessment.test:9000/internal/v1/assessments/inputs-changed'


def test_attachment_and_withdrawal_changes_notify(client, assessment_notifications):
    row = create(client).json()['declarations'][0]
    detach = client.post(PATH + '/attachment', headers=HEADERS, json={'expected_version': 1, 'mutation_id': 'detach',
                                                                     'declaration_id': row['id'], 'cv_match': None})
    assert detach.status_code == 200 and detach.json()['version'] == 1
    assert len(assessment_notifications) == 1
    withdrawn = client.post(PATH + '/withdrawal', headers=HEADERS, json={'expected_version': 1, 'mutation_id': 'drop',
        'declaration_id': row['id'], 'contribution_id': row['contributions'][0]['id']})
    assert withdrawn.status_code == 200 and withdrawn.json()['declarations'] == []
    assert len(assessment_notifications) == 2


def test_internal_evidence_write_notifies_with_the_owner_bearer(client, assessment_notifications):
    roadmap = {'Authorization': 'Bearer bob'}
    response = client.post(PATH, headers=roadmap, json={'expected_version': 0, 'mutation_id': 'roadmap_' + 'a' * 64,
        'name': 'Docker', 'description': 'Containerised a synthetic practice service.', 'mode': 'new'})
    assert response.status_code == 200
    assert [call['headers'] for call in assessment_notifications] == [roadmap]


def test_confirmed_skills_profile_notifies_but_draft_does_not(client, assessment_notifications):
    path = '/api/v1/profile/skills-profile'
    draft = client.put(path, headers=HEADERS, json=write(status='draft', entries=[entry()]).model_dump(mode='json'))
    assert draft.status_code == 200 and assessment_notifications == []
    saved = client.put(path, headers=HEADERS, json=write(1, status='saved', entries=[entry()]).model_dump(mode='json'))
    assert saved.status_code == 200, saved.text
    assert client.get(PATH, headers=HEADERS).json()['version'] == 1
    assert [call['headers'] for call in assessment_notifications] == [HEADERS]


def test_rejected_replayed_and_read_requests_do_not_notify(client, assessment_notifications):
    assert create(client).status_code == 200
    assessment_notifications.clear()
    assert create(client).status_code == 200
    assert create(client, key='stale', name='Rust').status_code == 409
    assert create(client, version=1, key='again').status_code == 409
    assert create(client, headers={'Authorization': 'Bearer expired'}).status_code == 401
    assert client.get(PATH, headers=HEADERS).status_code == 200
    assert client.put('/api/v1/profile/skills-profile', headers=HEADERS,
                      json=write(5, status='saved', entries=[entry()]).model_dump(mode='json')).status_code == 409
    assert assessment_notifications == []


def test_failing_assessment_does_not_fail_the_owner_write(client, monkeypatch, caplog):
    def unavailable(_session, _url, **_kwargs):
        raise requests.ConnectionError('synthetic outage Bearer alice')
    monkeypatch.setattr(requests.Session, 'post', unavailable)
    with caplog.at_level(logging.WARNING, logger='app.clients.assessment'):
        response = create(client)
    assert response.status_code == 200 and response.json()['version'] == 1
    assert 'ConnectionError' in caplog.text and 'alice' not in caplog.text


def test_rejecting_assessment_is_logged_without_failing(client, monkeypatch, caplog):
    monkeypatch.setattr(requests.Session, 'post', lambda *_args, **_kwargs: type('R', (), {'status_code': 503})())
    with caplog.at_level(logging.WARNING, logger='app.clients.assessment'):
        assert create(client).status_code == 200
    assert 'HTTP 503' in caplog.text
