"""Private expert mailbox verification with synthetic SMTP and disposable MongoDB."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from threading import Event
from unittest.mock import patch
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.core.mail import SmtpMailer, mail_settings, normalize_work_email
from app.core.security import now
from app.main import create_app
from tests.test_accounts import BASE, PASSWORD, register, setup, pytestmark as requires_mongo
from tests.test_browser_session import Accounts

SEND = '/internal/v1/profile/expert-email/code'
VERIFY = '/internal/v1/profile/expert-email/verify'
ADDRESS = 'applicant@company.test'


def application(email=ADDRESS):
    return {'email': email, 'verification_id': str(uuid4())}


def request_code(client, repo, headers, data):
    with patch.object(repo.mailer, 'send_expert_email_code', create=True) as send:
        response = client.post(SEND, headers=headers, json=data)
    assert response.status_code == 200, response.text
    send.assert_called_once()
    return {**data, 'challenge_id': response.json()['challenge_id'], 'code': send.call_args.args[1]}


def incorrect(proof):
    return {**proof, 'code': '000000' if proof['code'] != '000000' else '111111'}


def test_private_routes_require_authentication_and_validate_inputs_before_sending():
    headers = {'Authorization': 'Bearer synthetic-session'}
    with TestClient(create_app(repository=object(), accounts=Accounts(), capabilities=object())) as client:
        request = application()
        proof = {**request, 'challenge_id': 'c' * 43, 'code': '123456'}
        for path, body in [(SEND, request), (VERIFY, proof)]:
            response = client.post(path, json=body)
            assert response.status_code == 401 and response.headers['Cache-Control'] == 'no-store'
            for invalid in [{'verification_id': 'bad'}, {'account_id': 'someone-else'}]:
                response = client.post(path, headers=headers, json={**body, **invalid})
                assert response.status_code == 422 and ADDRESS not in response.text
        for invalid in [{'code': 'abcdef'}, {'code': '12345'}, {'challenge_id': 'short'}]:
            response = client.post(VERIFY, headers=headers, json={**proof, **invalid})
            assert response.status_code == 422 and '123456' not in response.text


@pytest.mark.parametrize('email', ['bad', 'empty@', 'a@GMAIL.com', 'a@Yahoo.com.sg', 'a@outlook.com', 'a@proton.me'])
def test_work_email_policy_rejects_invalid_and_personal_addresses(email):
    with pytest.raises(HTTPException) as error:
        normalize_work_email(email)
    assert error.value.status_code == 422 and email not in error.value.detail
    assert normalize_work_email('  Applicant@Company.TEST  ') == ADDRESS


def test_work_email_uses_dedicated_subject_and_sanitizes_transport_failures():
    mailer = SmtpMailer(mail_settings('development'))
    with patch('app.core.mail.smtplib.SMTP') as transport:
        mailer.send_expert_email_code(ADDRESS, '012345')
        message = transport.return_value.__enter__.return_value.send_message.call_args.args[0]
        assert message['To'] == ADDRESS and 'expert application' in message['Subject']
        assert '012345' in message.get_content() and '10 minutes' in message.get_content()
    with patch('app.core.mail.smtplib.SMTP', side_effect=OSError('private transport details')):
        with pytest.raises(HTTPException) as error:
            mailer.send_expert_email_code(ADDRESS, '012345')
        assert error.value.status_code == 503 and 'private transport details' not in error.value.detail


@requires_mongo
class TestExpertEmailMongo:
    def test_replays_are_bound_to_the_owner_address_and_application_without_changing_login(self, setup):
        client, repo = setup
        account, headers, _, _ = register(client)
        _, other, _, _ = register(client)
        data = application()
        for email in ['malformed', 'person@Gmail.com']:
            invalid = client.post(SEND, headers=headers, json=application(email))
            assert invalid.status_code == 422 and email not in invalid.text
        assert repo.expert_email.challenges.count_documents({}) == 0
        with patch.object(repo.mailer, 'send_expert_email_code', create=True) as send:
            first = client.post(SEND, headers=headers, json={**data, 'email': ADDRESS.upper()})
            retry = client.post(SEND, headers=headers, json=data)
            assert retry.status_code == first.status_code == 200 and retry.json() == first.json()
            assert first.headers['Cache-Control'] == 'no-store'
            send.assert_called_once()
            destination, code = send.call_args.args
        receipt = first.json()
        assert destination == ADDRESS and receipt['masked_email'] == 'a***@company.test'
        assert set(receipt) == {'challenge_id', 'masked_email', 'expires_at', 'resend_at'}
        expiry, resend = (datetime.fromisoformat(receipt[field]) for field in ('expires_at', 'resend_at'))
        assert expiry > now() and expiry - resend == timedelta(minutes=9)
        assert len(code) == 6 and code.isdigit()
        proof = {**data, 'challenge_id': receipt['challenge_id'], 'code': code}
        row = repo.expert_email.challenges.find_one({'challenge_id': proof['challenge_id']})
        assert ADDRESS not in str(row) and code not in row.values()
        assert client.post(VERIFY, headers=other, json=proof).status_code == 409
        for changed in [application(), {'email': 'another@company.test'}, {'challenge_id': 'q' * 43}]:
            assert client.post(VERIFY, headers=headers, json={**proof, **changed}).status_code == 409
        reset = {'challenge_id': proof['challenge_id'], 'code': code, 'password': PASSWORD}
        assert client.post(BASE + '/auth/reset-password', json=reset).status_code == 400
        assert client.post(VERIFY, headers=headers, json=incorrect(proof)).status_code == 400
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(lambda _: client.post(VERIFY, headers=headers, json=proof), range(2)))
        for response in responses:
            assert response.status_code == 200 and response.json() == {'verified': True}
            assert response.headers['Cache-Control'] == 'no-store' and 'set-cookie' not in response.headers
        assert client.post(VERIFY, headers=headers, json=proof).json() == {'verified': True}
        assert client.post(VERIFY, headers=headers, json=incorrect(proof)).status_code == 409
        assert client.post(VERIFY, headers=headers, json={**proof, **application()}).status_code == 409
        assert 'code_hash' not in repo.expert_email.challenges.find_one()
        assert client.get(BASE + '/auth/session', headers=headers).json()['email'] == account['email']
        assert repo.sessions.count_documents({}) == 2
        repo.expert_email.challenges.update_one({}, {'$set': {'expires_at': now() - timedelta(seconds=1)}})
        assert client.post(VERIFY, headers=headers, json=proof).status_code == 409

    def test_resending_supersedes_the_old_code_and_expiry_is_enforced(self, setup):
        client, repo = setup
        _, headers, _, _ = register(client)
        data = application()
        first = request_code(client, repo, headers, data)
        repo.expert_email.challenges.update_one({}, {'$set': {'resend_at': now() - timedelta(seconds=1)}})
        second = request_code(client, repo, headers, data)
        assert first['challenge_id'] != second['challenge_id']
        assert client.post(VERIFY, headers=headers, json=first).status_code == 409
        repo.expert_email.challenges.update_one({}, {'$set': {'expires_at': now() - timedelta(seconds=1)}})
        assert client.post(VERIFY, headers=headers, json=second).status_code == 409

    @pytest.mark.parametrize('prior_email', [ADDRESS, 'applicant@previous-company.test'])
    def test_delayed_request_for_previous_employer_cannot_replace_current_challenge(self, setup, prior_email):
        client, repo = setup
        _, headers, _, _ = register(client)
        previous = application(prior_email)
        current = application()
        active = request_code(client, repo, headers, current)
        delayed = request_code(client, repo, headers, previous)
        assert client.post(VERIFY, headers=headers, json={**delayed, **current}).status_code == 409
        with patch.object(repo.mailer, 'send_expert_email_code', create=True) as send:
            retry = client.post(SEND, headers=headers, json=current)
        send.assert_not_called()
        assert retry.status_code == 200 and retry.json()['challenge_id'] == active['challenge_id']
        assert client.post(VERIFY, headers=headers, json=active).json() == {'verified': True}

    def test_parallel_failed_guesses_lock_the_challenge_at_five(self, setup):
        client, repo = setup
        _, headers, _, _ = register(client)
        proof = request_code(client, repo, headers, application())
        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(lambda _: client.post(VERIFY, headers=headers, json=incorrect(proof)).status_code,
                                    range(8)))
        assert sorted(results) == [400] * 4 + [429] * 4
        assert repo.expert_email.challenges.find_one()['attempts'] == 5
        assert client.post(VERIFY, headers=headers, json=proof).status_code == 429

    def test_failed_resend_preserves_the_existing_code_and_attempt_limit(self, setup):
        client, repo = setup
        _, headers, _, _ = register(client)
        data = application()
        proof = request_code(client, repo, headers, data)
        assert client.post(VERIFY, headers=headers, json=incorrect(proof)).status_code == 400
        repo.expert_email.challenges.update_one({}, {'$set': {'resend_at': now() - timedelta(seconds=1)}})
        with patch.object(repo.mailer, 'send_expert_email_code', create=True, side_effect=HTTPException(503, 'Offline')):
            assert client.post(SEND, headers=headers, json=data).status_code == 503
        assert repo.expert_email.challenges.find_one()['attempts'] == 1
        assert client.post(VERIFY, headers=headers, json=proof).status_code == 200

    def test_account_and_recipient_delivery_limits_are_independent(self, setup):
        client, repo = setup
        _, first, _, _ = register(client)
        _, second, _, _ = register(client)
        with patch('app.repositories.verification.now', return_value=now()):
            for _ in range(5):
                request_code(client, repo, first, application())
            assert client.post(SEND, headers=first, json=application('elsewhere@company.test')).status_code == 429
            assert client.post(SEND, headers=second, json=application(ADDRESS.upper())).status_code == 429
            request_code(client, repo, second, application('another@company.test'))

    def test_failed_delivery_can_retry_and_simultaneous_sends_do_not_duplicate_mail(self, setup):
        client, repo = setup
        _, headers, _, _ = register(client)
        data = application()
        with patch.object(repo.mailer, 'send_expert_email_code', create=True, side_effect=HTTPException(503, 'Offline')):
            assert client.post(SEND, headers=headers, json=data).status_code == 503
        assert repo.expert_email.challenges.count_documents({}) == 0
        sending, resume = Event(), Event()

        def paused_send(*_):
            sending.set()
            assert resume.wait(10)

        with patch.object(repo.mailer, 'send_expert_email_code', create=True, side_effect=paused_send) as send:
            with ThreadPoolExecutor(max_workers=1) as pool:
                started = pool.submit(client.post, SEND, headers=headers, json=data)
                try:
                    assert sending.wait(10)
                    assert client.post(SEND, headers=headers, json=data).status_code == 429
                finally:
                    resume.set()
                response = started.result()
            assert response.status_code == 200 and client.post(SEND, headers=headers, json=data).json() == response.json()
            send.assert_called_once()
