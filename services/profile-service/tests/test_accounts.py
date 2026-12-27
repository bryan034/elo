"""Real-Mongo account/session regressions (also run in profile-integration CI)."""
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from secrets import token_urlsafe
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from pymongo import MongoClient
from pymongo.errors import AutoReconnect
from app.domain.legal import PRIVACY_VERSION, TERMS_VERSION
from app.main import create_app
from app.repositories.accounts import AccountRepository, digest, now
from app.repositories.profile import ProfileRepository

pytestmark = pytest.mark.skipif(not os.getenv('MONGODB_TEST_URI'), reason='Requires disposable real MongoDB')
PASSWORD = 'Synthetic passphrase 2026!'

class CaptureMailer:
    def __init__(self): self.messages=[]
    def send_otp(self,email,code): self.messages.append((email,code))

BASE = '/api/v1/profile'
PREVIOUS = {'terms_version': 'older-terms', 'privacy_version': 'older-privacy'}
CURRENT = {'terms_version': TERMS_VERSION, 'privacy_version': PRIVACY_VERSION}
LEGAL = {**CURRENT, 'marketing_emails': False}
STALE_VERSIONS = [
    PREVIOUS,
    {**CURRENT, 'privacy_version': PREVIOUS['privacy_version']},
    {**CURRENT, 'terms_version': PREVIOUS['terms_version']},
]

@pytest.fixture
def setup(monkeypatch):
    monkeypatch.setenv('APP_ENV', 'development')
    monkeypatch.setenv('AUTH_MODE', 'local_test')
    mongo = MongoClient(os.environ['MONGODB_TEST_URI'], serverSelectionTimeoutMS=5000)
    database = mongo['elo_accounts_test_' + uuid4().hex]
    accounts = AccountRepository(database, CaptureMailer())
    with TestClient(create_app(ProfileRepository(database), accounts)) as client:
        yield client, accounts
    mongo.drop_database(database.name)
    mongo.close()


def begin(client, intent='register', flow=None, generation=1):
    data = {'flow_id': flow or token_urlsafe(32), 'attempt_id': token_urlsafe(32), 'generation': generation, 'intent': intent}
    response = client.post(BASE + '/auth/attempts', json=data)
    assert response.status_code == 200, response.text
    return {**data, 'nonce': response.json()['nonce']}


def complete(client, attempt, **fields):
    if 'credential' not in fields and 'linkedin' not in fields:
        selected = fields.pop('account_id', None)
        account = client.app.state.accounts.accounts.find_one({'id': selected}) if selected else None
        fields.setdefault('email', account['email'] if account else uuid4().hex + '@example.test')
        fields.setdefault('password', PASSWORD)
    if attempt['intent'] == 'register':
        fields.setdefault('legal', LEGAL)
    body = {'flow_id': attempt['flow_id'], 'attempt_id': attempt['attempt_id'], 'session_token': fields.pop('session_token', token_urlsafe(32)), **fields}
    response=client.post(BASE + '/auth/complete', json=body)
    if response.status_code==200 and response.json().get('verification_required'):
        code=client.app.state.accounts.mailer.messages[-1][1]
        response=client.post(BASE+'/auth/verify-email',json={k:body[k] for k in ('flow_id','attempt_id','session_token')}|{'challenge_id':response.json()['challenge_id'],'code':code})
    return response, body


def register(client, name='Synthetic Account'):
    attempt = begin(client)
    response, body = complete(client, attempt, name=name)
    assert response.status_code == 200, response.text
    return response.json(), {'Authorization': 'Bearer ' + body['session_token']}, body, attempt


def test_browser_registration_verification_and_logout_never_expose_the_bearer(setup):
    client, repository = setup
    attempt = begin(client)
    browser = {'X-Elo-Browser': '1'}
    body = {'flow_id': attempt['flow_id'], 'attempt_id': attempt['attempt_id'],
            'session_token': token_urlsafe(32), 'email': uuid4().hex + '@example.test', 'password': PASSWORD, 'legal': LEGAL}
    pending = client.post(BASE + '/auth/complete', json=body, headers=browser)
    assert pending.status_code == 200 and 'set-cookie' not in pending.headers
    verification = {key: body[key] for key in ('flow_id', 'attempt_id', 'session_token')}
    verification.update(challenge_id=pending.json()['challenge_id'], code=repository.mailer.messages[-1][1])
    response = client.post(BASE + '/auth/verify-email', json=verification, headers=browser)
    assert response.status_code == 200
    cookie = response.cookies['elo_session']
    marker, bearer_token = cookie.split('.')
    assert marker == body['session_token'] and bearer_token != marker
    assert bearer_token not in response.text
    assert 'HttpOnly' in response.headers['set-cookie']
    assert client.post(BASE + '/auth/verify-email', json=verification, headers=browser).cookies['elo_session'] == cookie
    assert client.get(BASE, headers={'Authorization': 'Bearer ' + marker}).status_code == 401
    private_headers = {**browser, 'Authorization': 'Bearer ' + bearer_token}
    assert client.get(BASE, headers=private_headers).status_code == 200
    assert client.post(BASE + '/auth/logout', headers=private_headers).status_code == 200
    assert client.get(BASE, headers=private_headers).status_code == 401


def test_new_accounts_are_free_and_premium_is_read_from_the_account_record(setup):
    client, repository = setup
    account, headers, _, _ = register(client)
    assert repository.accounts.find_one({'id': account['id']})['account_type'] == 'free'
    assert client.get(BASE + '/auth/session', headers=headers).json()['account_type'] == 'free'
    repository.accounts.update_one({'id': account['id']}, {'$set': {'account_type': 'premium'}})
    assert client.get(BASE + '/auth/session', headers=headers).json()['account_type'] == 'premium'
    repository.accounts.update_one({'id': account['id']}, {'$unset': {'account_type': ''}})
    assert client.get(BASE + '/auth/session', headers=headers).json()['account_type'] == 'free'


def test_logout_revokes_replay_and_preserves_history_and_reentry(setup):
    client, _ = setup
    a, headers, _, _ = register(client)
    client.patch(BASE, json={'expected_version': 0, 'occupational_status': 'employed'}, headers=headers)
    for _ in range(2):
        assert client.post(BASE + '/auth/logout', headers=headers).json() == {'ok': True}
    assert client.get(BASE, headers=headers).status_code == 401
    assert client.get(BASE + '/auth/session', headers=headers).status_code == 401
    attempt = begin(client, 'login')
    response, login = complete(client, attempt, account_id=a['id'])
    assert response.json()['id'] == a['id']
    assert client.get(BASE + '/versions/1', headers={'Authorization': 'Bearer ' + login['session_token']}).json()['occupational_status'] == 'employed'


def google(client):
    from dataclasses import replace
    client.app.state.auth_settings = replace(client.app.state.auth_settings, mode='google', google_client_id='test-client')


def claims(attempt, **updates):
    return {'iss': 'https://accounts.google.com', 'sub': 'stable-subject', 'nonce': attempt['nonce'], 'name': 'Synthetic Google', 'email':'synthetic-google@example.test', 'email_verified':True, **updates}


def test_google_verified_registration_existing_identity_and_name_changes(setup):
    client, repo = setup
    google(client)
    assert client.get(BASE + '/auth/local-accounts').status_code == 404
    attempt = begin(client)
    with patch('app.core.auth.id_token.verify_oauth2_token', return_value=claims(attempt)):
        response, body = complete(client, attempt, credential='google-credential')
    assert response.status_code == 200
    user = response.json()
    assert user['name_confirmation_required'] and user['name'] == 'Synthetic Google'
    headers = {'Authorization': 'Bearer ' + body['session_token']}
    assert client.post(BASE + '/auth/onboarding-name', json={'name': 'Chosen name'}, headers=headers).status_code == 200
    client.patch(BASE, headers=headers, json={'expected_version': 0, 'occupational_status': 'employed'})
    existing = begin(client)
    with patch('app.core.auth.id_token.verify_oauth2_token', return_value=claims(existing, name='Changed name', email='changed@example.test')):
        assert complete(client, existing, credential='different')[0].status_code == 409
    login = begin(client, 'login')
    with patch('app.core.auth.id_token.verify_oauth2_token', return_value=claims(login, name='Changed', email='another@example.test')):
        signed_in, body = complete(client, login, credential='verified')
    assert signed_in.json()['id'] == user['id']
    assert signed_in.json()['name'] == 'Chosen name' and not signed_in.json()['name_confirmation_required']
    assert signed_in.json()['email'] == user['email']
    assert client.get(BASE, headers={'Authorization': 'Bearer ' + body['session_token']}).json()['version'] == 1
    assert repo.accounts.count_documents({}) == 1


def pending_account(client, email=None, password=PASSWORD):
    attempt=begin(client)
    body={'flow_id':attempt['flow_id'],'attempt_id':attempt['attempt_id'],'session_token':token_urlsafe(32),
          'name':'Synthetic pending','email':email or uuid4().hex+'@example.test','password':password,'legal':LEGAL}
    response=client.post(BASE+'/auth/complete',json=body)
    assert response.status_code==200,response.text
    assert response.json()['verification_required']
    verify={k:body[k] for k in ('flow_id','attempt_id','session_token')}
    verify.update(challenge_id=response.json()['challenge_id'],code=client.app.state.accounts.mailer.messages[-1][1])
    return body,verify,response.json()


def legacy_reservation(client, repo, email=None):
    """Represent a pre-fix persisted signup, including its still-pending OTP."""
    body, proof, _ = pending_account(client, email=email)
    flow = repo.flows.find_one({'_id': digest(body['flow_id'])})
    account = {key: value for key, value in flow['registration_candidate'].items()
               if key not in ('legal', 'marketing_emails')}
    repo.accounts.insert_one(account)
    repo.flows.update_one({'_id': flow['_id']}, {'$unset': {'registration_candidate': '', 'registration_replaces': ''}})
    return account, body, proof


def test_pending_account_requires_email_password_and_otp_before_private_session(setup):
    client,repo=setup
    body,verify,pending=pending_account(client)
    headers={'Authorization':'Bearer '+body['session_token']}
    assert client.get(BASE,headers=headers).status_code==401
    assert client.get(BASE+'/auth/session',headers=headers).status_code==401
    assert repo.accounts.count_documents({}) == 0
    flow = repo.flows.find_one({'_id':digest(body['flow_id'])})
    account = flow['registration_candidate']
    assert account['password_hash'].startswith('$argon2id$')
    assert PASSWORD not in str(account)
    assert flow['expires_at'] == flow['attempt_expires_at']
    assert verify['code'] not in str(repo.flows.find_one({'_id':digest(body['flow_id'])}))
    assert verify['code'] not in str(pending)
    result=client.post(BASE+'/auth/verify-email',json=verify)
    assert result.status_code==200
    assert result.json()['email_verified'] is True
    assert 'registration_candidate' not in repo.flows.find_one({'_id':flow['_id']})
    assert client.get(BASE,headers=headers).json()['onboarding_state']=='missing'
    assert client.post(BASE+'/auth/verify-email',json=verify).json()==result.json()
    assert client.post(BASE+'/auth/verify-email',json={**verify,'session_token':token_urlsafe(32)}).status_code==409


def test_wrong_otp_exhaustion_and_expiry_fail_closed(setup):
    client,repo=setup
    body,verify,_=pending_account(client)
    wrong='000000' if verify['code']!='000000' else '111111'
    for _ in range(5):
        assert client.post(BASE+'/auth/verify-email',json={**verify,'code':wrong}).status_code==400
    assert client.post(BASE+'/auth/verify-email',json=verify).status_code==400
    assert repo.accounts.count_documents({}) == 0
    body,verify,_=pending_account(client)
    repo.flows.update_one({'_id':digest(body['flow_id'])},{'$set':{'code_expires_at':now()-timedelta(seconds=1)}})
    assert client.post(BASE+'/auth/verify-email',json=verify).status_code==400
    assert client.get(BASE,headers={'Authorization':'Bearer '+body['session_token']}).status_code==401


def test_email_case_normalization_password_check_and_no_duplicate_registration(setup):
    client,repo=setup
    body,verify,_=pending_account(client,email='Case.Test@EXAMPLE.test')
    response=client.post(BASE+'/auth/verify-email',json=verify)
    assert response.json()['email']=='case.test@example.test'
    wrong,_=complete(client,begin(client,'login'),email='CASE.TEST@example.test',password='A different passphrase!')
    unknown,_=complete(client,begin(client,'login'),email='unknown@example.test',password=PASSWORD)
    assert wrong.status_code==401
    assert wrong.json()['detail']=='Email or password is incorrect.'
    assert unknown.status_code==404
    assert 'No account was found for this email address' in unknown.json()['detail']
    good,_=complete(client,begin(client,'login'),email='CASE.TEST@example.test',password=PASSWORD)
    assert good.json()['id']==response.json()['id']
    duplicate,_=complete(client,begin(client),email='case.test@example.test',password='A different passphrase!')
    assert duplicate.status_code==409
    assert repo.accounts.count_documents({})==1


def finish_setup(client,headers,version=0,key=None,**changes):
    body={'expected_version':version,'occupational_status':'employed','school_category':None,'no_previous_education':True,**changes}
    if body['occupational_status']=='employed' and 'employment' not in body:
        body['employment']={'employer':'Synthetic employer','role':'Synthetic analyst','industry':'Synthetic industry'}
    return client.post(BASE+'/onboarding/complete',headers={**headers,'Idempotency-Key':key or uuid4().hex},json=body)


@pytest.mark.parametrize('category',['secondary','ite','polytechnic','junior_college','university'])
def test_student_completion_requires_institution_and_current_year_but_not_course_or_planning(setup,category):
    client,repo=setup
    _,headers,_,_=register(client)
    saved=finish_setup(client,headers,occupational_status='student',school_category=category,no_previous_education=False,
                       education={'institution':{'kind':'custom','name':'Synthetic school'},'study_year':5})
    assert saved.status_code==200,saved.text
    profile=saved.json()
    assert profile['onboarding_state']=='complete' and profile['onboarding_complete']
    assert profile['onboarding_completed_at']
    assert profile['application_date'] is None and profile['weekly_hours'] is None
    assert profile['education']['course'] is None
    assert client.get(BASE,headers=headers).json()['onboarding_complete']


def test_password_attempt_rate_limit_is_enforced_without_account_creation(setup):
    client,repo=setup
    email='limited@example.test'
    for _ in range(10):
        response,_=complete(client,begin(client,'login'),email=email,password=PASSWORD)
        assert response.status_code==404
    assert complete(client,begin(client,'login'),email=email,password=PASSWORD)[0].status_code==429
    assert repo.accounts.count_documents({})==0


@pytest.mark.parametrize('mode', ['local_test', 'email', 'google'])
@pytest.mark.parametrize('consent', [
    None,
    {**LEGAL, 'terms_version': '2000-01-01'},
    {**LEGAL, 'privacy_version': '2000-01-01'},
    {**LEGAL, 'marketing_emails': 'true'},
    {key: LEGAL[key] for key in ('terms_version', 'privacy_version')},
    {**LEGAL, 'accepted_at': '2000-01-01T00:00:00Z'},
])
def test_registration_without_current_consent_creates_nothing(setup, mode, consent):
    from dataclasses import replace
    if mode == 'google' and consent is None:
        pytest.skip('Google registration accepts the documents after sign-in')
    client, repo = setup
    google(client)
    client.app.state.auth_settings = replace(client.app.state.auth_settings, mode=mode)
    attempt = begin(client)
    with patch('app.core.auth.id_token.verify_oauth2_token', return_value=claims(attempt)):
        fields = {'credential': 'verified'} if mode == 'google' else {}
        response, _ = complete(client, attempt, legal=consent, **fields)
    assert response.status_code == 422, response.text
    if consent and any(consent[key] != value for key, value in CURRENT.items()):
        assert 'Reload' in response.json()['detail']
    assert repo.accounts.count_documents({}) == repo.sessions.count_documents({}) == 0
    assert repo.flows.count_documents({'registration_candidate': {'$exists': True}}) == 0
    assert repo.mailer.messages == []


def test_an_account_that_accepted_the_displayed_versions_keeps_its_consent_on_refresh(setup):
    client, repo = setup
    account, headers, _, _ = register(client)
    assert account['legal_acceptance_required'] is False
    stored = repo.accounts.find_one({'id': account['id']})['legal']
    assert {key: stored[key] for key in CURRENT} == CURRENT
    session = client.get(BASE + '/auth/session', headers=headers)
    assert session.status_code == 200 and session.json()['legal_acceptance_required'] is False
    assert repo.accounts.find_one({'id': account['id']})['legal'] == stored


@pytest.mark.parametrize('stored', [*STALE_VERSIONS, None])
def test_an_older_acceptance_is_replaced_only_by_accepting_both_current_versions(setup, stored):
    client, repo = setup
    account, headers, _, _ = register(client)
    accepted_at = (now() - timedelta(days=1)).replace(tzinfo=None, microsecond=0)
    before = {**stored, 'accepted_at': accepted_at} if stored else None
    repo.accounts.update_one({'id': account['id']},
                             {'$set': {'legal': before}} if before else {'$unset': {'legal': ''}})

    def saved():
        return repo.accounts.find_one({'id': account['id']}).get('legal')

    def required():
        return client.get(BASE + '/auth/session', headers=headers).json()['legal_acceptance_required']

    assert required() is True
    for stale in STALE_VERSIONS:
        rejected = client.post(BASE + '/legal/acceptance', json=stale, headers=headers)
        assert rejected.status_code == 409 and 'Reload' in rejected.json()['detail']
        assert saved() == before
    assert required() is True

    response = client.post(BASE + '/legal/acceptance', json=CURRENT, headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()['legal_acceptance_required'] is False
    first = saved()
    assert {key: first[key] for key in CURRENT} == CURRENT and first['accepted_at'] > accepted_at
    assert required() is False
    assert client.post(BASE + '/legal/acceptance', json=CURRENT, headers=headers).status_code == 200
    assert saved() == first


@pytest.mark.parametrize('stage', ['write', 'read'])
@pytest.mark.parametrize('change', ['replacement', 'deletion'])
def test_consent_cannot_cross_a_reused_owner_or_account_deletion(setup, monkeypatch, stage, change):
    client, repo = setup
    account, headers, _, _ = register(client)
    accounts = client.app.state.capabilities.accounts
    identity = {'id': account['id']}
    accounts.update_one(identity, {'$unset': {'legal': ''}})
    update = accounts.update_one
    replacement = str(uuid4())

    def change_account():
        if change == 'deletion':
            update(identity, {'$set': {'deletion': {'retry_hash': 'synthetic'}}})
        else:
            previous = accounts.find_one_and_delete(identity)
            previous.pop('_id')
            previous['id'] = replacement
            if stage == 'read':
                previous['legal']['accepted_at'] = now() - timedelta(days=7)
            accounts.insert_one(previous)

    def change_during_acceptance(*args, **kwargs):
        if stage == 'write':
            change_account()
        result = update(*args, **kwargs)
        if stage == 'read':
            change_account()
        return result

    monkeypatch.setattr(accounts, 'update_one', change_during_acceptance)
    response = client.post(BASE + '/legal/acceptance', json=CURRENT, headers=headers)
    assert response.status_code == 401
    if stage == 'write':
        assert 'legal' not in repo.accounts.find_one({'id': replacement if change == 'replacement' else account['id']})


def test_two_tabs_accepting_together_report_the_same_persisted_time(setup):
    client, repo = setup
    account, headers, _, _ = register(client)
    repo.accounts.update_one({'id': account['id']}, {'$unset': {'legal': ''}})
    ready = Barrier(2, timeout=5)
    start = now().replace(microsecond=0)

    def simultaneous_times():
        return start + timedelta(seconds=ready.wait())

    with patch('app.api.v1.legal.now', side_effect=simultaneous_times), ThreadPoolExecutor(2) as pool:
        requests = [pool.submit(client.post, BASE + '/legal/acceptance', json=CURRENT, headers=headers)
                    for _ in range(2)]
        replies = [request.result() for request in requests]
    assert all(reply.status_code == 200 for reply in replies)
    saved = repo.accounts.find_one({'id': account['id']})['legal']['accepted_at']
    assert {reply.json()['accepted_at'] for reply in replies} == {saved.isoformat() + 'Z'}


def test_a_sign_up_started_on_older_documents_must_accept_the_current_ones(setup):
    client, repo = setup
    attempt = begin(client)
    body = {'flow_id': attempt['flow_id'], 'attempt_id': attempt['attempt_id'], 'session_token': token_urlsafe(32),
            'email': uuid4().hex + '@example.test', 'password': PASSWORD, 'legal': {**PREVIOUS, 'marketing_emails': False}}
    with patch.multiple('app.domain.legal', TERMS_VERSION=PREVIOUS['terms_version'],
                        PRIVACY_VERSION=PREVIOUS['privacy_version']):
        pending = client.post(BASE + '/auth/complete', json=body)
    assert pending.status_code == 200, pending.text
    verified = client.post(BASE + '/auth/verify-email', json={
        **{key: body[key] for key in ('flow_id', 'attempt_id', 'session_token')},
        'challenge_id': pending.json()['challenge_id'], 'code': repo.mailer.messages[-1][1]})
    assert verified.status_code == 200, verified.text
    assert verified.json()['legal_acceptance_required'] is True
    saved = repo.accounts.find_one({'id': verified.json()['id']})['legal']
    assert {key: saved[key] for key in CURRENT} == PREVIOUS


def enable_linkedin(client):
    from dataclasses import replace
    from app.core.linkedin import LinkedInSettings
    settings = LinkedInSettings('client', 'server-secret', 'https://elo.example.test/linkedin-oauth.html')
    client.app.state.auth_settings = replace(client.app.state.auth_settings, mode='google', google_client_id='test-client',
                                             linkedin=settings)


def start_linkedin(client, attempt):
    response = client.post(BASE + '/auth/linkedin/start', json={k: attempt[k] for k in ('flow_id', 'attempt_id')})
    assert response.status_code == 200 and 'server-secret' not in response.text
    return {'state': response.json()['state'], 'code': 'synthetic-auth-code'}


def test_signed_in_devices_are_listed_and_other_sessions_can_be_signed_out(setup):
    client, _ = setup
    account, _, body, _ = register(client)
    first = {'Authorization': 'Bearer ' + body['session_token']}
    logins = []
    for agent in ('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/17.4 Safari/605.1.15', 'Mozilla/5.0 (Linux; Android 14) Chrome/124.0 Mobile Safari/537.36'):
        attempt = begin(client, 'login')
        client.headers['User-Agent'] = agent
        response, login = complete(client, attempt, account_id=account['id'])
        assert response.status_code == 200, response.text
        logins.append({'Authorization': 'Bearer ' + login['session_token']})
    client.headers['User-Agent'] = 'testclient'
    listed = client.get(BASE + '/auth/sessions', headers=logins[0]).json()
    assert [item['current'] for item in listed] == [True, False, False]
    assert listed[0]['device'] == 'Safari on Mac' and listed[1]['device'] == 'Chrome on Android'
    assert all(len(item['id']) == 24 and item['signed_in_at'] for item in listed)
    assert client.delete(BASE + f"/auth/sessions/{listed[0]['id']}", headers=logins[0]).status_code == 409
    assert client.delete(BASE + f"/auth/sessions/{listed[1]['id']}", headers=logins[0]).json() == {'ok': True}
    assert client.get(BASE + '/auth/session', headers=logins[1]).status_code == 401
    assert client.delete(BASE + f"/auth/sessions/{listed[1]['id']}", headers=logins[0]).status_code == 404
    assert client.post(BASE + '/auth/sessions/sign-out-others', headers=logins[0]).json() == {'ok': True}
    assert client.get(BASE + '/auth/session', headers=first).status_code == 401
    assert [item['current'] for item in client.get(BASE + '/auth/sessions', headers=logins[0]).json()] == [True]
    assert client.get(BASE + '/auth/sessions').status_code == 401
    assert client.delete(BASE + '/auth/sessions/not-an-id', headers=logins[0]).status_code == 422
