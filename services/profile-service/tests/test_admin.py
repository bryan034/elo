import os
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

import httpx
import pyotp
import pytest
from fastapi.testclient import TestClient
from pymongo import MongoClient

from admin_portal.access import invite
from admin_portal.entry import PUBLIC, SESSION
from admin_portal.main import app
from admin_portal.reports import traffic
from app.core.security import now


class Mail:
    def send_message(self, _address, _title, message):
        self.address = _address
        assert 'invitation code' not in message.lower()

    def send_code(self, address, code, *, subject, purpose):
        assert address == self.address
        assert 'Admin' in subject and 'Admin' in purpose
        self.code = code


@pytest.fixture
def portal(monkeypatch):
    monkeypatch.setenv('ADMIN_OWNER_EMAIL', 'owner@example.test')
    monkeypatch.setenv('ADMIN_INTERNAL_TOKEN', uuid4().hex)
    monkeypatch.setattr('admin_portal.entry.profile', lambda _http, _path, body: SimpleNamespace(
        email=app.state.identities[body['session_id']]))
    monkeypatch.setattr(app.state, 'http', None, raising=False)
    app.state.identities = {}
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


def workspace():
    async def gateway(scope, receive, send):
        await app({**scope, 'path': scope['path'].removeprefix('/admin')}, receive, send)

    return TestClient(gateway, base_url=PUBLIC + '/admin/', headers={'Origin': PUBLIC})


def enroll(client, mail):
    from app.core.security import digest

    token = uuid4().hex
    app.state.identities[digest(token)] = mail.address
    response = client.post(PUBLIC + '/api/v1/admin/access', json={}, headers={'Authorization': 'Bearer ' + token})
    assert response.json()['ok']
    assert client.get('/api/me').status_code == 401
    info = client.post('/api/enroll', json={}).json()
    assert info['email'] == mail.address
    assert info['qr'] and len(info['qr']) == len(info['qr'][0])
    at = now()
    credentials = dict(email=info['email'], password='Fixture!', code=pyotp.TOTP(info['secret']).at(at))
    with patch('admin_portal.access.now', return_value=at):
        assert client.post('/api/login', json=credentials).status_code == 200
        assert client.post('/api/enroll', json={}).json() == {'email': mail.address}
        assert client.post('/api/login', json=credentials).status_code == 401
    assert client.cookies.get(SESSION)


def test_enrollment_origin_permissions_and_live_revocation(portal):
    db, mail = portal
    client = workspace()
    assert client.get('/api/me').status_code == 404
    assert client.get('/api/team', headers={'host': 'other.test'}).status_code == 400
    invite(db, mail, 'owner@example.test', 'owner')
    enroll(client, mail)
    assert client.post('/api/enroll', headers={'origin': 'https://other.test'}, json={}).status_code == 403
    viewer = workspace()
    email = 'viewer@example.test'
    assert client.post('/api/invite', json={'email': email, 'role': 'owner'}).status_code == 422
    assert client.post('/api/invite', json={'email': email, 'role': 'viewer'}).status_code == 200
    enroll(viewer, mail)
    assert viewer.get('/api/me').json()['role'] == 'viewer'
    assert viewer.get('/api/team').status_code == 403
    assert viewer.get('/api/requests?offset=0').status_code == 403
    assert viewer.post('/api/grant', json={'request_id': 'a'*24, 'through': '2030-01-01'}).status_code == 403
    assert client.post('/api/revoke', json={'email': email}).status_code == 200
    assert viewer.get('/api/me').status_code == 404
    assert viewer.get('/assets/admin.js').status_code == 404
    assert client.post('/api/logout', json={}).status_code == 200
    assert client.get('/api/me').status_code == 401


def test_umami_scoped_report_and_outage(monkeypatch):
    monkeypatch.delenv('UMAMI_REPORT_API_KEY', raising=False)
    website = str(uuid4())
    monkeypatch.setenv('UMAMI_WEBSITE_ID', website)
    monkeypatch.setenv('UMAMI_REPORT_USER', 'synthetic')
    monkeypatch.setenv('UMAMI_REPORT_PASSWORD', 'fixture')
    metrics = SimpleNamespace(start=now(), end=now())

    def umami(request):
        if request.url.path == '/api/auth/login':
            return httpx.Response(200, json={'token': 'fixture'})
        assert request.headers['Authorization'] == 'Bearer fixture'
        assert request.url.params['startAt'] == str(int(metrics.start.timestamp() * 1000))
        assert request.url.params['endAt'] == str(int(metrics.end.timestamp() * 1000))
        if request.url.path == f'/api/websites/{website}/performance/stats':
            return httpx.Response(200, json={'count': 7, 'lcp': {'p75': 2111}, 'inp': {'p75': 162}, 'ttfb': {'p75': 230}})
        if request.url.path == f'/api/websites/{website}/errors/stats':
            return httpx.Response(200, json={'occurrences': 5, 'visits': 3, 'series': []})
        assert request.url.path == '/api/websites/' + website + '/stats'
        return httpx.Response(200, json=dict(pageviews=28, visits=7, visitors=5, bounces=1, totaltime=200))

    with httpx.Client(transport=httpx.MockTransport(umami)) as client:
        report, status = traffic(client, metrics)
        assert status == 'connected'
        assert report.visits == 7
        assert report.performance.lcp.p75 == 2111
        assert report.errors.model_dump() == {'occurrences': 5, 'visits': 3}

    def partial(request):
        if request.url.path.endswith('/performance/stats'):
            return httpx.Response(200, json={'count': -1})
        if request.url.path.endswith('/errors/stats'):
            return httpx.Response(503)
        return umami(request)

    with httpx.Client(transport=httpx.MockTransport(partial)) as client:
        report, status = traffic(client, metrics)
        assert status == 'connected'
        assert report.visits == 7 and report.performance is None and report.errors is None
    with httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(503))) as client:
        assert traffic(client, metrics) == (None, 'unavailable')


def test_umami_key_only_reads_the_configured_site_and_never_falls_back(monkeypatch):
    website = str(uuid4())
    monkeypatch.setenv('UMAMI_WEBSITE_ID', website)
    monkeypatch.setenv('UMAMI_REPORT_API_KEY', 'synthetic-key')
    monkeypatch.setenv('UMAMI_REPORT_USER', 'synthetic')
    monkeypatch.setenv('UMAMI_REPORT_PASSWORD', 'fixture')
    metrics = SimpleNamespace(start=now(), end=now())

    def report(request):
        assert request.method == 'GET'
        assert request.url.path.startswith(f'/api/websites/{website}/')
        assert request.headers['Authorization'] == 'Bearer synthetic-key'
        if request.url.path == f'/api/websites/{website}/stats':
            return httpx.Response(200, json=dict(pageviews=0, visits=0, visitors=0, bounces=0, totaltime=0))
        return httpx.Response(404)

    with httpx.Client(transport=httpx.MockTransport(report)) as client:
        data, status = traffic(client, metrics)
        assert status == 'connected' and data.visitors == 0

    def denied(request):
        assert request.method == 'GET'
        return httpx.Response(401, json={'error': 'private details'})

    with httpx.Client(transport=httpx.MockTransport(denied)) as client:
        assert traffic(client, metrics) == (None, 'access')


def test_umami_reports_setup_and_authentication_failures(monkeypatch):
    metrics = SimpleNamespace(start=now(), end=now())
    for key in ('WEBSITE_ID', 'REPORT_API_KEY', 'REPORT_USER', 'REPORT_PASSWORD'):
        monkeypatch.delenv('UMAMI_' + key, raising=False)

    def login(request):
        assert request.url.path == '/api/auth/login'
        return httpx.Response(200, json={'requiresTwoFactor': True, 'partialToken': 'private'})

    with httpx.Client(transport=httpx.MockTransport(login)) as client:
        assert traffic(client, metrics) == (None, 'website')
        monkeypatch.setenv('UMAMI_WEBSITE_ID', str(uuid4()))
        assert traffic(client, metrics) == (None, 'credentials')
        monkeypatch.setenv('UMAMI_REPORT_USER', 'synthetic')
        monkeypatch.setenv('UMAMI_REPORT_PASSWORD', 'fixture')
        assert traffic(client, metrics) == (None, 'two_factor')
    with httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(401))) as client:
        assert traffic(client, metrics) == (None, 'login')
    with httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200, text='bad response'))) as client:
        assert traffic(client, metrics) == (None, 'invalid_report')


def test_admin_contract():
    import json
    from pathlib import Path
    contract = Path(__file__).resolve().parents[3] / 'contracts/api/admin.yaml'
    assert app.openapi() == json.loads(contract.read_text())


def test_only_owner_can_delegate_and_withdraw_grants_in_live_sessions(portal, monkeypatch):
    from app.core.security import digest

    db, mail = portal
    owner = workspace()
    admin = workspace()
    email = 'member@example.test'
    permission = {'email': email, 'role': 'manager'}
    grant = {'email': ' Learner@example.test ', 'through': '2030-01-01'}
    forwarded = []

    def profile(_client, path, *, body):
        assert path == 'grant'
        forwarded.append(body)
        return {'ok': True}

    monkeypatch.setattr('admin_portal.main.profile', profile)
    assert admin.post('/api/grant', json=grant).status_code == 404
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
    assert admin.post('/api/premium', json={'plan': 'free'}).status_code == 403
    assert admin.post('/api/premium-change', json={'action': 'add_email', 'email': email}).status_code == 403
    assert admin.post('/api/premium-change', json={'action': 'add', 'domain': 'example.test'}).status_code == 403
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
    assert browser.post('/api/v1/admin/access', json={}, headers={'Origin': 'https://other.test'}).status_code == 403
    assert not check('first')
    invite(db, mail, address, 'owner')
    assert check('first')
    assert request('GET', '/').status_code == 200
    assert request('GET', '/api/me').status_code == 401
    invite(db, mail, 'other@example.test', 'manager', True)
    info = request('POST', '/api/enroll', json={}).json()
    assert info['email'] == address
    assert info['secret'] != db.members.find_one({'_id': mail.address})['secret']
    at = now()
    monkeypatch.setattr('admin_portal.access.now', lambda: at)
    data = dict(email=address, password='Fixture!', code=pyotp.TOTP(info['secret']).at(at))
    for password in ('Short!', 'lowercase!', 'NoSpecial'):
        assert request('POST', '/api/login', json={**data, 'password': password}).status_code == 422
    assert request('POST', '/api/password-reset', json={}).status_code == 404
    assert request('POST', '/api/login', json={**data, 'code': str((int(data['code']) + 1) % 1000000).zfill(6)}).status_code == 401
    assert request('POST', '/api/login', json=data).status_code == 200
    assert request('GET', '/api/me').json()['role'] == 'owner'
    assert check('other')
    assert request('GET', '/api/me').status_code == 401
    assert check('second')
    assert request('GET', '/api/me').status_code == 401
    assert check('first')
    monkeypatch.delenv('ADMIN_OWNER_EMAIL')
    assert request('GET', '/').status_code == 404
    assert not check('first')
    monkeypatch.setenv('ADMIN_OWNER_EMAIL', address)
    assert check('first')
    db.members.delete_one({'_id': address})
    assert request('GET', '/').status_code == 404
    assert request('GET', '/api/me').status_code == 404


def test_owner_can_grant_record_permission_without_grant_rights(portal, monkeypatch):
    db, mail = portal
    owner = workspace()
    invite(db, mail, 'owner@example.test', 'owner')
    enroll(owner, mail)
    analyst = workspace()
    email = 'analyst@example.test'
    invite(db, mail, email, 'viewer')
    enroll(analyst, mail)
    search = {'search': 'learner', 'purpose': 'support'}
    permission = {'email': email, 'records': True}
    monkeypatch.setattr('admin_portal.main.profile', lambda *_args, **_kwargs: {'rows': [], 'total': 0})
    assert analyst.post('/api/record-permission', json=permission).status_code == 403
    assert analyst.post('/api/users', json=search).status_code == 403
    assert owner.post('/api/record-permission', json=permission).status_code == 200
    assert analyst.post('/api/users', json={'search': 'learner'}).status_code == 200
    assert db.audit.count_documents({'action': 'search users profile'}) == 1
    assert analyst.post('/api/users', json=search).status_code == 200
    assert analyst.get('/api/requests?offset=0').status_code == 403
    assert owner.post('/api/record-permission', json={**permission, 'records': False}).status_code == 200
    assert analyst.post('/api/users', json=search).status_code == 403
    assert db.audit.count_documents({'action': 'search users support'}) == 1


@pytest.fixture
def owner_directory(portal, monkeypatch):
    from app.main import create_app
    from app.repositories.accounts import AccountRepository

    db, mail = portal
    monkeypatch.setenv('ADMIN_INTERNAL_TOKEN', 'a' * 32)
    profile = create_app()
    profile.state.accounts = AccountRepository(db, billing_livemode=True)
    http = TestClient(profile)
    app.state.http = http
    client = workspace()
    invite(db, mail, 'owner@example.test', 'owner')
    enroll(client, mail)

    def account(email, **extra):
        db.accounts.insert_one({'id': str(uuid4()), 'identity': email, 'owner': email, 'email': email, 'name': 'Alex Tan',
                                'email_verified': True, 'created_at': now(), **extra})

    def listing(plan, search=''):
        response = client.post('/api/premium', json=dict(plan=plan, search=search))
        assert response.status_code == 200
        return response.json()

    def change(action, **body):
        return client.post('/api/premium-change', json=dict(action=action, **body)).status_code

    return db, profile, account, listing, change


def test_authorized_reader_can_read_account_details_without_supplying_a_reason(owner_directory):
    db, _, account, listing, _ = owner_directory
    account('learner@example.test')
    row, = listing('all')['rows']
    client = workspace()
    invite(db, app.state.mailer, 'reader@example.test', 'viewer', records=True)
    enroll(client, app.state.mailer)
    query = {'account_id': row['account_id'], 'section': 'account'}
    response = client.post('/api/records', json=query)
    assert response.status_code == 200
    assert response.json()['user']['email'] == 'learner@example.test'
    assert db.audit.count_documents({'action': 'view account profile'}) == 1


def test_owner_grants_exact_email_before_or_after_signup(owner_directory):
    _, _, account, listing, change = owner_directory
    assert change('add_email', email='school.test') == 422
    assert change('add_email', email='pending@school.test') == 200
    pending, = listing('all')['emails']
    assert change('remove_email', **pending) == 200
    account('pending@school.test')
    assert listing('free', 'pending@')['total'] == 1
    assert change('add_email', email=' Alex@School.TEST ') == 200
    rule, = listing('all')['emails']
    assert rule['email'] == 'alex@school.test'
    assert change('add_email', email=rule['email']) == 409
    account('alex@school.test')
    account('alex+other@school.test')
    row, = listing('premium')['rows']
    assert row['source'] == 'email'
    assert row['email'] == rule['email']
    assert change('remove_email', **rule) == 200
    assert listing('free')['total'] == 3
    assert change('add_email', email=rule['email']) == 200
    assert change('remove_email', **rule) == 409
    assert change('revoke', account_id=row['account_id'], revision=row['revision']) == 409
    assert change('remove_email', **listing('all')['emails'][0]) == 200
    assert listing('free')['total'] == 3


def test_owner_directory_and_domain_lifecycle(owner_directory):
    from datetime import timedelta
    from app.core.security import digest
    from app.domain.billing import effective_account_type
    from app.repositories.billing import BillingRepository

    db, profile, account, listing, change = owner_directory
    account('alex@school.test')
    account('sub@dept.school.test')
    account('pending@school.test', email_verified=False)
    account('deleted@school.test', deletion={})
    account('paid@school.test', billing={'subscription_state': 'active', 'livemode': True})
    assert TestClient(profile).post('/internal/v1/profile/admin/premium', json={'plan': 'free'}).status_code == 404
    assert listing('all')['total'] == 3
    assert [row['source'] for row in listing('all', 'TaN')['rows']] == ['free', 'subscription', 'free']
    assert listing('all', '.*')['total'] == 0
    assert listing('free', 'TaN')['total'] == 2
    assert listing('free', '.*')['total'] == 0
    for invalid in ['*.school.test', 'a@school.test', 'test', 'a..test']:
        assert change('add', domain=invalid) == 422
    assert change('add', domain=' @School.test ') == 200
    assert change('add', domain='school.test') == 409
    account('new@school.test')
    assert listing('premium')['total'] == 3
    assert listing('free')['total'] == 1
    paid, = listing('premium', 'paid@')['rows']
    assert change('revoke', account_id=paid['account_id'], revision=paid['revision']) == 409
    assert listing('premium', 'alex@')['rows'][0]['source'] == 'domain'
    assert change('add_email', email='alex@school.test') == 200
    result = listing('premium', 'alex@')
    rule, = result['domains']
    row, = result['rows']
    assert row['source'] == 'email'
    billing = BillingRepository(db.accounts)
    assert effective_account_type(billing.by_owner(row['email']), True) == 'premium'
    session_id = digest('fixture')
    db.auth_flows.insert_one(dict(_id='flow', active_session=session_id, status='completed'))
    db.auth_sessions.insert_one(dict(_id=session_id, flow='flow', revoked=False, account_id=row['account_id'],
                                     expires_at=now() + timedelta(hours=1)))
    assert profile.state.accounts.session('fixture')['account_type'] == 'premium'
    target = dict(account_id=row['account_id'], revision=row['revision'])
    assert change('revoke', **target) == 200
    assert change('revoke', **target) == 409
    assert effective_account_type(billing.by_owner(row['email']), True) == 'free'
    assert profile.state.accounts.session('fixture')['account_type'] == 'free'
    assert listing('free', 'alex@')['total'] == 1
    assert change('remove', **rule) == 200
    assert listing('premium')['total'] == 1
    assert change('add', domain=rule['domain']) == 200
    assert change('remove', **rule) == 409
    assert listing('premium')['total'] == 3
    assert listing('premium', 'alex@')['rows'][0]['source'] == 'domain'
    assert db.audit.count_documents({'action': 'add domain completed'}) == 2


def test_grant_expiry_stale_changes_and_invitation_revocation(portal):
    from datetime import timedelta
    from fastapi import HTTPException

    from app.domain.billing import singapore_date
    from app.repositories.billing import PremiumInviteRepository
    from app.repositories.premium_access import change_access, directory
    from app.schemas.premium_access import DirectoryQuery, GrantAccess, RevokeAccess

    db, _ = portal
    data = SimpleNamespace(accounts=db.accounts, live=True)
    email = 'member@example.test'
    account = dict(id=str(uuid4()), email=email, email_verified=True, created_at=now())
    db.accounts.insert_one(account)

    def target(plan):
        row, = directory(data, DirectoryQuery(plan=plan)).rows
        return dict(account_id=row.account_id, revision=row.revision)

    today = singapore_date(now())
    free = target('free')
    for days in (-1, 365):
        with pytest.raises(HTTPException) as error:
            change_access(db.accounts, GrantAccess(**free, action='grant', through=today + timedelta(days=days)))
        assert error.value.status_code == 422
    grant = GrantAccess(**free, action='grant', through=today)
    change_access(db.accounts, grant)
    change_access(db.accounts, RevokeAccess(**target('premium'), action='revoke'))
    with pytest.raises(HTTPException) as error:
        change_access(db.accounts, grant)
    assert error.value.status_code == 409
    change_access(db.accounts, GrantAccess(**target('free'), action='grant', through=None))
    assert directory(data, DirectoryQuery(plan='premium')).rows[0].source == 'perpetual'
    change_access(db.accounts, GrantAccess(**target('premium'), action='grant', through=today))
    assert directory(data, DirectoryQuery(plan='premium')).rows[0].through == today
    change_access(db.accounts, RevokeAccess(**target('premium'), action='revoke'))
    invites = PremiumInviteRepository(db.accounts)
    invites.add([email], 'uat')
    invites.claim(db.accounts.find_one())
    change_access(db.accounts, RevokeAccess(**target('premium'), action='revoke'))
    assert 'premium_trial_through' not in invites.claim(db.accounts.find_one())
    assert directory(data, DirectoryQuery(plan='free')).total == 1


def test_admin_password_reset_requires_mail_current_session_and_fresh_authenticator(portal, monkeypatch):
    from datetime import timedelta
    from app.core.passwords import password_matches
    from app.core.security import digest

    db, mail = portal
    address = 'owner@example.test'
    invite(db, mail, address, 'owner')
    client = workspace()
    enroll(client, mail)
    original = db.members.find_one()
    other = workspace()
    app.state.identities[digest('second')] = address
    other.post(PUBLIC + '/api/v1/admin/access', json={}, headers={'Authorization': 'Bearer second'})
    assert other.post('/api/password-reset', json={}).status_code == 200
    at = now() + timedelta(seconds=30)
    monkeypatch.setattr('admin_portal.access.now', lambda: at)
    totp = pyotp.TOTP(original['secret'])
    data = dict(email=address, password='NewPass!', reset_code=mail.code, code=totp.at(at))
    assert client.post('/api/login', json=data).status_code == 401
    assert other.post('/api/login', json={**data, 'password': 'noCapitalOrSymbol'}).status_code == 422

    def wrong(code):
        return str((int(code) + 1) % 1000000).zfill(6)

    for field in ['reset_code', 'code']:
        assert other.post('/api/login', json={**data, field: wrong(data[field])}).status_code == 401
    assert db.members.find_one()['password'] == original['password']
    assert other.post('/api/login', json=data).status_code == 200
    assert client.get('/api/me').status_code == 401
    assert other.get('/api/me').json()['role'] == 'owner'
    updated = db.members.find_one()
    assert updated['secret'] == original['secret']
    assert password_matches(updated['password'], data['password'])
    assert 'reset_hash' not in updated
    monkeypatch.setattr('admin_portal.access.time', lambda: at.timestamp())
    at += timedelta(minutes=5)
    data['code'] = totp.at(at)
    assert other.post('/api/login', json=data).status_code == 401
    del data['reset_code']
    assert other.post('/api/login', json=data).status_code == 200
    assert other.post('/api/password-reset', json={}).status_code == 200
    at += timedelta(minutes=11)
    assert other.post('/api/login', json={**data, 'reset_code': mail.code, 'code': totp.at(at)}).status_code == 401


def test_lost_authenticator_requires_separate_email_proof_and_verified_replacement(portal, monkeypatch):
    from datetime import timedelta
    from app.core.security import digest

    db, mail = portal
    address = 'owner@example.test'
    invite(db, mail, address, 'owner')
    original = workspace()
    enroll(original, mail)
    old = db.members.find_one()
    client = workspace()
    app.state.identities[digest('replacement')] = address
    client.post(PUBLIC + '/api/v1/admin/access', json={}, headers={'Authorization': 'Bearer replacement'})
    password = 'Fixture!'
    setup = '/api/authenticator-setup'
    assert client.post('/api/password-reset', json={}).status_code == 200
    assert client.post(setup, json=dict(password=password, email_code=mail.code)).status_code == 400
    assert client.post('/api/authenticator-reset', json={}).status_code == 200
    proof = dict(password=password, email_code=mail.code)
    assert original.post(setup, json=proof).status_code == 400
    assert client.post(setup, json={**proof, 'password': 'WrongPass!'}).status_code == 400
    info = client.post(setup, json=proof).json()
    assert info['qr'] and info['secret'] != old['secret']
    assert client.post(setup, json=proof).status_code == 400
    at = now() + timedelta(minutes=5)
    monkeypatch.setattr('admin_portal.access.now', lambda: at)
    monkeypatch.setattr('admin_portal.access.time', lambda: at.timestamp())
    fresh = pyotp.TOTP(info['secret'])
    credentials = dict(email=address, password=password, code=fresh.at(at), replace_authenticator=True)
    wrong = str((int(credentials['code']) + 1) % 1000000).zfill(6)
    assert client.post('/api/login', json={**credentials, 'code': wrong}).status_code == 401
    assert original.post('/api/login', json=credentials).status_code == 401
    assert db.members.find_one()['secret'] == old['secret']
    assert original.get('/api/me').status_code == 200
    assert client.post('/api/login', json=credentials).status_code == 200
    assert original.get('/api/me').status_code == 401
    assert client.post('/api/login', json=credentials).status_code == 400
    updated = db.members.find_one()
    assert updated['secret'] == info['secret'] and 'replacement' not in updated
    assert updated['password'] == old['password']
    at += timedelta(seconds=30)
    old_code = pyotp.TOTP(old['secret']).at(at)
    if old_code == fresh.at(at):
        at += timedelta(seconds=30)
        old_code = pyotp.TOTP(old['secret']).at(at)
    assert client.post('/api/login', json=dict(email=address, password=password, code=old_code)).status_code == 401
    assert client.post('/api/login', json=dict(email=address, password=password, code=fresh.at(at))).status_code == 200


def test_expired_replacement_does_not_remove_current_authenticator(portal, monkeypatch):
    from datetime import timedelta

    db, mail = portal
    client = workspace()
    invite(db, mail, 'owner@example.test', 'owner')
    enroll(client, mail)
    original = db.members.find_one()
    assert client.post('/api/authenticator-reset', json={}).status_code == 200
    proof = dict(password='Fixture!', email_code=mail.code)
    info = client.post('/api/authenticator-setup', json=proof).json()
    at = now() + timedelta(minutes=11)
    monkeypatch.setattr('admin_portal.access.now', lambda: at)
    data = dict(email=mail.address, password='Fixture!', code=pyotp.TOTP(info['secret']).at(at),
                replace_authenticator=True)
    assert client.post('/api/login', json=data).status_code == 401
    assert db.members.find_one()['secret'] == original['secret']
    assert client.post('/api/authenticator-reset', json={}).status_code == 200
    at += timedelta(minutes=11)
    assert client.post('/api/authenticator-setup', json={**proof, 'email_code': mail.code}).status_code == 400


def test_overview_compares_equal_singapore_windows_and_counts_distinct_days(portal, monkeypatch):
    from datetime import datetime, timezone

    from app.repositories.analytics import Analytics

    db, _ = portal
    at = datetime(2026, 12, 16, 3, tzinfo=timezone.utc)
    monkeypatch.setattr('app.repositories.analytics.now', lambda: at)
    for day, hour in [(2, 15), (2, 16), (9, 3), (9, 4), (9, 16), (16, 3), (16, 4)]:
        db.accounts.insert_one({'email_verified': True, 'created_at': at.replace(day=day, hour=hour)})
    for user, day in [('once', 9), ('once', 10), ('twice', 10), ('twice', 16)]:
        db.daily_activity.insert_one({'account_id': user, 'day': f'2026-12-{day:02}', 'pages': {}, 'clicks': 0})
    data = Analytics(SimpleNamespace(accounts=db.accounts, billing_livemode=None))
    report = data.overview(7)
    assert report['signups'] == report['previous_signups'] == 2
    assert report['active'] == 2 and report['repeat_users'] == 1
    assert data.overview(14)['repeat_users'] == 2


def test_custom_and_all_time_reports(owner_directory, monkeypatch):
    from datetime import datetime, timezone

    db, profile, account, _, _ = owner_directory
    at = datetime(2026, 12, 16, 3, tzinfo=timezone.utc)
    monkeypatch.setattr('app.repositories.analytics.now', lambda: at)
    for hour in (15, 16):
        for day in (9, 10):
            account(f'user{day}{hour}@example.test', created_at=at.replace(day=day, hour=hour))
    for day in (8, 9, 10, 11):
        db.daily_activity.insert_one(dict(account_id='fixture', day=f'2026-12-{day:02}', pages={}, clicks=1))
    db.purchase_interest.insert_one(dict(kind='week_tokens', created_at=at.replace(day=11)))
    client = TestClient(profile, headers={'X-Admin-Token': os.environ['ADMIN_INTERNAL_TOKEN']})
    path = '/internal/v1/profile/admin/overview'
    custom = dict(days='custom', start='2026-12-10', end='2026-12-10')
    result = client.get(path, params=custom).json()
    assert result['daily'] == [dict(day='2026-12-10', active=1, regular=1)]
    assert result['signups'] == 2 and result['previous_signups'] == 1
    assert result['clicks'] == 1 and result['week_interest'] == 0
    for params in [dict(days='custom'), {**custom, 'end': '2026-12-09'}, {**custom, 'end': '2026-12-17'}]:
        assert client.get(path, params=params).status_code == 422
    result = client.get(path, params={'days': 'all'}).json()
    assert result['daily'][0]['day'] == '2026-12-08'
    assert result['signups'] == 4 and result['previous_signups'] is None
    assert result['clicks'] == 4 and result['week_interest'] == 1
    account('early@example.test', created_at=at.replace(year=2025))
    result = client.get(path, params={'days': 'all'}).json()
    assert result['signups'] == 5 and len(result['daily']) == 37
    old = dict(days='custom', start='2025-12-01', end='2025-12-31')
    result = client.get(path, params=old).json()
    assert result['signups'] == 1 and result['daily'] == []


def test_creation_order_precedes_pagination_in_both_lists(owner_directory):
    from datetime import timedelta

    _, profile, account, _, _ = owner_directory
    at = now()
    for i in range(22):
        account(f'user{i:02}@example.test', created_at=at - timedelta(days=i))
    client = TestClient(profile, headers={'X-Admin-Token': os.environ['ADMIN_INTERNAL_TOKEN']})
    for path, query in [('premium', {'plan': 'all'}), ('users', {'search': 'user'})]:
        for sort, expected in [('oldest', 'user01'), ('newest', 'user20')]:
            rows = client.post('/internal/v1/profile/admin/' + path, json=dict(query, order=sort, offset=20)).json()['rows']
            assert len(rows) == 2 and rows[0]['email'] == expected + '@example.test'
            assert rows[0]['created_at']
