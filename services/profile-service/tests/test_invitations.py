"""Invite-only access through real Profile routes and disposable MongoDB."""
from dataclasses import replace
from secrets import token_urlsafe
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient

from app.core.security import digest, now
from app.main import create_app
from tests.test_accounts import BASE, PASSWORD, begin, claims, complete, google, pending_account, pytestmark, setup
from tests.test_password_reset import request_reset

TESTER = 'invited@example.test'
OTHER = 'other@example.test'
AUTH = BASE + '/auth'


def restrict(client, *emails):
    client.app.state.auth_settings = replace(client.app.state.auth_settings, allowed_tester_emails=frozenset(emails))


def test_invited_email_registration_and_login_then_removal_on_restart(setup, monkeypatch):
    original, repo = setup
    monkeypatch.setenv('AUTH_MODE', 'email')
    monkeypatch.setenv('OTP_HASH_SECRET', 'stable-synthetic-test-secret-for-restart')
    monkeypatch.setenv('INVITE_ONLY', 'true')
    monkeypatch.setenv('ALLOWED_TESTER_EMAILS', ' ' + TESTER.upper() + ' ')
    with TestClient(create_app(original.app.state.repository, repo)) as client:
        config = client.get(BASE + '/auth-config')
        assert TESTER not in config.text.lower() and 'invite' not in config.text.lower()
        registered, body = complete(client, begin(client), email=TESTER.upper())
        assert registered.status_code == 200 and registered.json()['email'] == TESTER
        assert [recipient for recipient, _ in repo.mailer.messages] == [TESTER]
        signed_in, login = complete(client, begin(client, 'login'), email=TESTER)
        assert signed_in.status_code == 200 and signed_in.json()['id'] == registered.json()['id']
        bearer = {'Authorization': 'Bearer ' + login['session_token']}
        assert client.get(BASE, headers=bearer).status_code == 200

    monkeypatch.setenv('ALLOWED_TESTER_EMAILS', OTHER)
    with TestClient(create_app(original.app.state.repository, repo)) as client:
        assert client.post(AUTH + '/complete', json=body).status_code == 401
        assert client.get(AUTH + '/session', headers=bearer).status_code == 401
        assert client.get(BASE, headers={'Authorization': 'Bearer ' + body['session_token']}).status_code == 401
        assert repo.sessions.count_documents({'revoked': False}) == 0
        assert repo.accounts.count_documents({}) == 1
        restrict(client, TESTER)
        assert client.get(BASE, headers=bearer).status_code == 401


def test_denied_registration_and_login_do_not_reveal_account_presence_or_set_cookies(setup):
    client, repo = setup
    registered, _ = complete(client, begin(client), email=TESTER)
    assert registered.status_code == 200
    restrict(client, OTHER)
    assert client.get(AUTH + '/local-accounts').status_code == 404
    denials = []
    for intent in ('register', 'login'):
        for email in (TESTER, 'unknown@example.test'):
            attempt = begin(client, intent)
            body = {key: attempt[key] for key in ('flow_id', 'attempt_id')}
            body.update(email=email, password=PASSWORD, session_token=token_urlsafe(32))
            result = client.post(AUTH + '/complete', json=body, headers={'X-Elo-Browser': '1'})
            assert result.status_code == 401 and 'set-cookie' not in result.headers
            assert email not in result.text and OTHER not in result.text
            denials.append(result.text)
            flow = repo.flows.find_one({'_id': digest(body['flow_id'])})
            assert not flow.get('registration_candidate') and not flow.get('active_session')
    assert len(set(denials)) == 1
    assert len(repo.mailer.messages) == repo.accounts.count_documents({}) == repo.sessions.count_documents({}) == 1


def test_invited_and_uninvited_login_failures_share_source_throttling(setup, monkeypatch):
    client, _ = setup
    restrict(client, TESTER)
    assert complete(client, begin(client), email=TESTER)[0].status_code == 200
    monkeypatch.setattr('app.repositories.verification.SOURCE_FAILURE_LIMIT', 2)
    with patch('app.repositories.verification.now', return_value=now()):
        denied, _ = complete(client, begin(client, 'login'), email=OTHER)
        wrong, _ = complete(client, begin(client, 'login'), email=TESTER, password='incorrect password')
        assert denied.status_code == wrong.status_code == 401
        assert denied.text == wrong.text
        assert complete(client, begin(client, 'login'), email=TESTER)[0].status_code == 429


def test_removal_stops_pending_registration_retries_and_verification(setup):
    client, repo = setup
    restrict(client, TESTER)
    body, proof, _ = pending_account(client, TESTER)
    restrict(client, OTHER)
    resend = {key: proof[key] for key in ('flow_id', 'attempt_id', 'session_token')}
    for endpoint, payload in [('complete', body), ('resend-verification', resend), ('verify-email', proof)]:
        response = client.post(AUTH + '/' + endpoint, json=payload)
        assert response.status_code == 401 and 'set-cookie' not in response.headers
    assert len(repo.mailer.messages) == 1
    assert not repo.flows.find_one({'_id': digest(body['flow_id'])}).get('otp_verified')
    assert repo.accounts.count_documents({}) == repo.sessions.count_documents({}) == 0


def test_removal_disables_recovery_including_already_delivered_proof(setup):
    client, repo = setup
    restrict(client, TESTER)
    assert complete(client, begin(client), email=TESTER)[0].status_code == 200
    proof = request_reset(client, repo, TESTER)
    previous = repo.accounts.find_one()['password_hash']
    restrict(client, OTHER)
    with patch.object(repo.mailer, 'send_password_reset', create=True) as send:
        denied = client.post(AUTH + '/forgot-password', json={'email': TESTER})
        missing = client.post(AUTH + '/forgot-password', json={'email': OTHER})
        assert denied.status_code == missing.status_code == 200
        assert denied.json()['message'] == missing.json()['message']
        assert denied.json()['challenge_id'] != missing.json()['challenge_id']
        send.assert_not_called()
    assert repo.password_reset.resets.count_documents({}) == 1
    assert client.post(AUTH + '/reset-password', json=proof).status_code == 400
    assert repo.accounts.find_one()['password_hash'] == previous


def test_google_checks_verified_claim_and_existing_subject_on_every_attempt(setup):
    client, repo = setup
    google(client)
    restrict(client, TESTER)

    def sign_in(intent, email):
        attempt = begin(client, intent)
        with patch('app.core.auth.id_token.verify_oauth2_token', return_value=claims(attempt, email=email)):
            return complete(client, attempt, credential='synthetic-google-credential')[0]

    assert sign_in('register', OTHER).status_code == 401
    assert not repo.mailer.messages
    assert sign_in('register', TESTER.upper()).status_code == 200
    assert sign_in('login', TESTER).status_code == 200
    assert sign_in('login', OTHER).status_code == 401
    restrict(client, OTHER)
    assert sign_in('login', OTHER).status_code == 401
    assert repo.accounts.find_one()['email'] == TESTER
    assert len(repo.mailer.messages) == 1 and repo.sessions.count_documents({}) == 2


def test_invited_account_cannot_send_or_verify_work_codes_for_removed_recipients(setup):
    client, repo = setup
    restrict(client, TESTER, OTHER)
    account, body = complete(client, begin(client), email=TESTER)
    assert account.status_code == 200
    headers = {'Authorization': 'Bearer ' + body['session_token']}
    path = '/internal/v1/profile/expert-email/'
    data = {'email': OTHER, 'verification_id': str(uuid4())}
    with patch.object(repo.mailer, 'send_expert_email_code', create=True) as send:
        sent = client.post(path + 'code', headers=headers, json=data)
        assert sent.status_code == 200
        proof = {**data, 'challenge_id': sent.json()['challenge_id'], 'code': send.call_args.args[1]}
        restrict(client, TESTER)
        assert client.post(path + 'verify', headers=headers, json=proof).status_code == 422
        new_request = {**data, 'verification_id': str(uuid4())}
        assert client.post(path + 'code', headers=headers, json=new_request).status_code == 422
        send.assert_called_once()
