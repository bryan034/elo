from types import SimpleNamespace

import pytest
import requests

from app.clients.account_purge import PurgeFailed, purge_account


def test_every_service_is_purged_with_the_owner_bearer_and_assessment_last(monkeypatch):
    calls = []

    def delete(_session, url, **kwargs):
        calls.append((url, kwargs['headers']))
        return SimpleNamespace(status_code=204)

    for name in ('SOCIALS', 'JOBS', 'ROADMAP', 'CAREER', 'CV', 'ASSESSMENT'):
        monkeypatch.delenv(f'{name}_SERVICE_URL', raising=False)
    monkeypatch.setenv('NOTIFICATION_SERVICE_URL', 'http://notification.test:9000/')
    monkeypatch.setattr(requests.Session, 'delete', delete)
    purge_account('Bearer synthetic')
    assert [url for url, _ in calls] == [
        'http://socials-service:8000/internal/v1/socials/account',
        'http://jobs-service:8000/internal/v1/jobs/account',
        'http://roadmap-service:8000/internal/v1/roadmaps/account',
        'http://career-service:8000/internal/v1/career/account',
        'http://cv-service:8000/internal/v1/cv/account',
        'http://notification.test:9000/internal/v1/notifications/account',
        'http://assessment-service:8000/internal/v1/assessments/account',
    ]
    assert {headers['Authorization'] for _, headers in calls} == {'Bearer synthetic'}


def test_a_refused_notification_purge_stops_before_assessment(monkeypatch):
    calls = []

    def delete(_session, url, **kwargs):
        calls.append(url)
        return SimpleNamespace(status_code=503 if '/notifications/' in url else 204)

    monkeypatch.setattr(requests.Session, 'delete', delete)
    with pytest.raises(PurgeFailed):
        purge_account('Bearer synthetic')
    assert calls[-1].endswith('/internal/v1/notifications/account')
    assert not any('/assessments/' in url for url in calls)
