import os
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pyotp
import pytest
from fastapi.testclient import TestClient
from pymongo import MongoClient

from admin_portal.access import ORIGIN, invite
from admin_portal.entry import COOKIE
from admin_portal.main import app
from admin_portal.reports import traffic
from app.core.security import now


class Mail:
    def send_message(self, _address, _title, message):
        self.ticket = message.split('#invite=')[-1].split('code: ')[-1].split()[0]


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


def test_only_owner_can_delegate_and_withdraw_grants_in_live_sessions(portal, monkeypatch):
    from app.core.security import digest

    db, mail = portal
    owner = TestClient(app, base_url=ORIGIN, headers={'Origin': ORIGIN})
    admin = TestClient(app, base_url=ORIGIN, headers={'Origin': ORIGIN})
    email = 'member@example.test'
    permission = {'email': email, 'role': 'manager'}
    grant = {'email': ' Learner@example.test ', 'through': '2030-01-01'}
    forwarded = []

    def profile(_client, path, *, body):
        assert path == 'grant'
        forwarded.append(body)
        return {'ok': True}

    monkeypatch.setattr('admin_portal.main.profile', profile)
    monkeypatch.setattr(app.state, 'http', None, raising=False)
    assert admin.post('/api/grant', json=grant).status_code == 401
    invite(db, mail, 'owner@example.test', 'owner')
    enroll(owner, mail)
    assert owner.post('/api/invite', json={'email': email, 'role': 'viewer'}).status_code == 200
    assert owner.post('/api/role', json=permission).status_code == 409
    enroll(admin, mail)
    assert admin.post('/api/grant', json=grant).status_code == 403
    assert admin.post('/api/role', json=permission).status_code == 403
    assert owner.post('/api/role', json={**permission, 'role': 'owner'}).status_code == 422
    assert owner.post('/api/role', json={'email': 'owner@example.test', 'role': 'viewer'}).status_code == 409
    assert owner.post('/api/role', json=permission).status_code == 200
    assert admin.get('/api/me').json()['role'] == 'manager'
    assert admin.post('/api/role', json=permission).status_code == 403
    assert admin.post('/api/invite', json=permission).status_code == 403
    for extra in [{'actor': 'f' * 64}, {'request_id': 'a' * 24}, {'email': 'bad address'}]:
        assert admin.post('/api/grant', json={**grant, **extra}).status_code == 422
    assert admin.post('/api/grant', json=grant).status_code == 200
    assert owner.post('/api/role', json={'email': email, 'role': 'viewer'}).status_code == 200
    assert admin.post('/api/grant', json=grant).status_code == 403
    assert admin.post('/api/grant', json={'request_id': 'a' * 24, 'through': grant['through']}).status_code == 403
    assert owner.post('/api/grant', json=grant).status_code == 200
    assert forwarded == [dict(email='learner@example.test', through=grant['through'], actor=digest(actor))
                         for actor in [email, 'owner@example.test']]
    assert db.audit.count_documents({'action': 'grant completed', 'target': digest('learner@example.test')}) == 2


def test_workspace_entry_requires_same_live_member_and_separate_totp(portal, monkeypatch):
    from admin_portal.entry import ENTRY, PUBLIC, SESSION
    from app.core.security import digest

    db, mail = portal
    address = 'lead@example.test'
    monkeypatch.setenv('ADMIN_OWNER_EMAIL', address)
    monkeypatch.setenv('ADMIN_INTERNAL_TOKEN', uuid4().hex)
    monkeypatch.setattr(app.state, 'http', None, raising=False)
    identities = {digest('first'): address, digest('other'): 'other@example.test', digest('second'): address}

    def identity(_http, path, body):
        assert path == 'identity'
        return SimpleNamespace(email=identities[body['session_id']])

    monkeypatch.setattr('admin_portal.entry.profile', identity)
    browser = TestClient(app, base_url=PUBLIC, headers={'Origin': PUBLIC})

    def check(token):
        return browser.post('/api/v1/admin/access', json={}, headers={'Authorization': 'Bearer ' + token}).json()['ok']

    def request(method, path, **kwargs):
        cookies = '; '.join(f'{key}={browser.cookies[key]}' for key in [ENTRY, SESSION] if key in browser.cookies)
        return browser.request(method, path, headers={'Cookie': cookies}, **kwargs)

    for path in ['/', '/assets/admin.js', '/api/me']:
        assert request('GET', path).status_code == 404
    assert not check('first')
    invite(db, mail, address, 'owner')
    ticket = mail.ticket
    assert check('first')
    assert request('GET', '/').status_code == 200
    assert request('GET', '/api/me').status_code == 401
    invite(db, mail, 'other@example.test', 'manager', True)
    assert request('POST', '/api/enroll', json={'invitation': mail.ticket}).status_code == 404
    info = request('POST', '/api/enroll', json={'invitation': ticket}).json()
    data = dict(email=address, invitation=ticket, password='synthetic fixture only', code=pyotp.TOTP(info['secret']).now())
    assert request('POST', '/api/login', json={**data, 'code': str((int(data['code']) + 1) % 1000000).zfill(6)}).status_code == 401
    assert request('POST', '/api/login', json=data).status_code == 200
    assert request('GET', '/api/me').json()['role'] == 'owner'
    assert check('other')
    assert request('GET', '/api/me').status_code == 401
    assert check('second')
    assert request('GET', '/api/me').status_code == 401
    assert check('first')
    db.members.delete_one({'_id': address})
    assert request('GET', '/').status_code == 404
    assert request('GET', '/api/me').status_code == 404


def test_owner_can_grant_record_permission_without_grant_rights(portal, monkeypatch):
    db, mail = portal
    owner = TestClient(app, base_url=ORIGIN, headers={'Origin': ORIGIN})
    invite(db, mail, 'owner@example.test', 'owner')
    enroll(owner, mail)
    analyst = TestClient(app, base_url=ORIGIN, headers={'Origin': ORIGIN})
    email = 'analyst@example.test'
    invite(db, mail, email, 'viewer')
    enroll(analyst, mail)
    search = {'search': 'learner', 'purpose': 'support'}
    permission = {'email': email, 'records': True}
    monkeypatch.setattr(app.state, 'http', None, raising=False)
    monkeypatch.setattr('admin_portal.main.profile', lambda *_args, **_kwargs: {'rows': [], 'total': 0})
    assert analyst.post('/api/record-permission', json=permission).status_code == 403
    assert analyst.post('/api/users', json=search).status_code == 403
    assert owner.post('/api/record-permission', json=permission).status_code == 200
    assert analyst.post('/api/users', json={'search': 'learner'}).status_code == 422
    assert analyst.post('/api/users', json=search).status_code == 200
    assert analyst.get('/api/requests?offset=0').status_code == 403
    assert owner.post('/api/record-permission', json={**permission, 'records': False}).status_code == 200
    assert analyst.post('/api/users', json=search).status_code == 403
    assert db.audit.count_documents({'action': 'search users support'}) == 1
