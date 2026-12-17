import os
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pyotp
import pytest
from fastapi.testclient import TestClient
from pymongo import MongoClient

from admin_portal.access import COOKIE, ORIGIN, invite
from admin_portal.main import app
from admin_portal.reports import traffic
from app.core.security import now


class Mail:
    def send_message(self, _address, _title, message):
        self.ticket = message.split('#invite=')[1].split()[0]


@pytest.fixture
def portal():
    uri = os.getenv('MONGODB_TEST_URI')
    if not uri:
        pytest.skip('Requires disposable real MongoDB')
    with MongoClient(uri, tz_aware=True) as mongo:
        database = 'elo_admin_test_' + uuid4().hex
        app.state.db = mongo[database]
        app.state.mailer = Mail()
        try:
            yield app.state.db, app.state.mailer
        finally:
            mongo.drop_database(database)


def enroll(client, mail):
    ticket = {'invitation': mail.ticket}
    info = client.post('/api/enroll', json=ticket).json()
    credentials = dict(email=info['email'], password='synthetic fixture only', code=pyotp.TOTP(info['secret']).now())
    assert client.post('/api/login', json={**credentials, **ticket}).status_code == 200
    assert client.post('/api/enroll', json=ticket).status_code == 404
    assert client.post('/api/login', json=credentials).status_code == 401
    assert client.cookies.get(COOKIE)


def test_enrollment_origin_permissions_and_live_revocation(portal):
    db, mail = portal
    client = TestClient(app, base_url=ORIGIN, headers={'Origin': ORIGIN})
    assert client.get('/api/me').status_code == 401
    assert client.get('/api/team', headers={'host': 'other.test'}).status_code == 400
    assert client.post('/api/enroll', headers={'origin': 'https://other.test'}, json={}).status_code == 403
    invite(db, mail, 'owner@example.test', 'owner')
    enroll(client, mail)
    viewer = TestClient(app, base_url=ORIGIN, headers={'Origin': ORIGIN})
    email = 'viewer@example.test'
    assert client.post('/api/invite', json={'email': email, 'role': 'owner'}).status_code == 422
    assert client.post('/api/invite', json={'email': email, 'role': 'viewer'}).status_code == 200
    enroll(viewer, mail)
    assert viewer.get('/api/me').json()['role'] == 'viewer'
    assert viewer.get('/api/team').status_code == 403
    assert viewer.get('/api/requests?offset=0').status_code == 403
    assert viewer.post('/api/grant', json={'request_id': 'a'*24, 'through': '2030-01-01'}).status_code == 403
    assert client.post('/api/revoke', json={'email': email}).status_code == 200
    assert viewer.get('/api/me').status_code == 401
    assert client.post('/api/logout', json={}).status_code == 200
    assert client.get('/api/me').status_code == 401


def test_umami_scoped_report_and_outage(monkeypatch):
    website = str(uuid4())
    monkeypatch.setenv('UMAMI_WEBSITE_ID', website)
    monkeypatch.setenv('UMAMI_REPORT_USER', 'synthetic')
    monkeypatch.setenv('UMAMI_REPORT_PASSWORD', 'fixture')
    metrics = SimpleNamespace(start=now(), end=now())

    def umami(request):
        if request.url.path == '/api/auth/login':
            return httpx.Response(200, json={'token': 'fixture'})
        assert request.headers['Authorization'] == 'Bearer fixture'
        assert request.url.path == '/api/websites/' + website + '/stats'
        return httpx.Response(200, json=dict(pageviews=28, visits=7, visitors=5, bounces=1, totaltime=200))

    with httpx.Client(transport=httpx.MockTransport(umami)) as client:
        assert traffic(client, metrics).visits == 7
    with httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(503))) as client:
        assert traffic(client, metrics) is None


def test_admin_contract():
    import json
    from pathlib import Path
    contract = Path(__file__).resolve().parents[3] / 'contracts/api/admin.yaml'
    assert app.openapi() == json.loads(contract.read_text())
