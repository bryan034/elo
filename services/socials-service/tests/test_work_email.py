import asyncio
import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx
import pytest
from elo_shared.runtime import Problem
from pydantic import ValidationError

from app.schemas import ApplicationDetails, VerifyEmail
from app.work_email import WorkEmailClient


def check_profile(handler, **fields):
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            return await WorkEmailClient(http).request('Bearer synthetic', {
                'email': 'applicant@studio.example', 'verification_id': str(uuid4()), **fields,
            })
    return asyncio.run(run())


def test_profile_receipt_and_confirmation_only_accept_the_private_contract():
    now = datetime.now(UTC)
    challenge = {'challenge_id': 'synthetic', 'masked_email': 'a***@studio.example',
                 'expires_at': (now + timedelta(minutes=10)).isoformat(),
                 'resend_at': (now + timedelta(minutes=1)).isoformat()}

    def profile(request):
        assert request.method == 'POST' and request.headers['Authorization'] == 'Bearer synthetic'
        assert json.loads(request.content)['email'] == 'applicant@studio.example'
        if request.url.path == '/internal/v1/profile/expert-email/code':
            return httpx.Response(200, json=challenge)
        assert request.url.path == '/internal/v1/profile/expert-email/verify'
        assert json.loads(request.content)['challenge_id'] == challenge['challenge_id']
        return httpx.Response(200, json={'verified': True})

    receipt = check_profile(profile)
    assert receipt['challenge_id'] == 'synthetic'
    assert receipt['expires_at'] == now + timedelta(minutes=10)
    assert check_profile(profile, challenge_id=receipt['challenge_id'], code='123456') is None


@pytest.mark.parametrize(('status', 'code'), [
    (400, 'wrong_code'), (401, 'session'), (403, 'session'), (409, 'code_expired'),
    (422, 'work_email'), (429, 'code_limit'), (503, 'verification_unavailable'),
])
def test_profile_errors_keep_actionable_status_without_leaking_raw_details(status, code):
    def profile(request):
        return httpx.Response(status, json={'detail': 'private upstream details'})

    with pytest.raises(Problem) as error:
        check_profile(profile, code='123456', challenge_id='synthetic')
    assert (error.value.status, error.value.code) == (status, code)
    assert 'private' not in error.value.detail


@pytest.mark.parametrize('payload', [{'verified': False}, {'verified': 1}, {}, 'x' * 5000])
def test_invalid_verification_responses_never_create_a_proof(payload):
    with pytest.raises(Problem) as error:
        check_profile(lambda _: httpx.Response(200, json=payload), code='123456', challenge_id='synthetic')
    assert error.value.status == 503


def test_transport_failure_preserves_an_actionable_error():
    def unavailable(request):
        raise httpx.ReadTimeout('private failure', request=request)

    with pytest.raises(Problem) as error:
        check_profile(unavailable)
    assert error.value.status == 503
    assert 'private' not in error.value.detail


def test_unfinished_profile_response_does_not_confirm_a_mailbox():
    with pytest.raises(Problem) as error:
        check_profile(lambda _: httpx.Response(202, json={'verified': True}), code='123456', challenge_id='synthetic')
    assert error.value.status == 503


@pytest.mark.parametrize('bad', [
    {'role': 'X' * 121}, {'skill_ids': ['made.up']}, {'skill_ids': ['language.sql', 'language.sql']},
    {'skill_ids': ['language.sql', 'language.python', 'language.java', 'language.javascript', 'tool.git']},
    {'years_experience': -1}, {'years_experience': True}, {'years_experience': 101},
    {'linkedin_url': 'https://linkedin.com.invalid/in/someone'}, {'mobile': '90000000'},
    {'mobile': '+01'}, {'work_email': 'not-an-address'}, {'work_email': 'İ' * 200 + '@studio.example'},
    {'discussion_topics': 'X' * 241}, {'discussion_topics': ['SQL']},
    {'verified': True}, {'account_id': 'other'},
])
def test_public_application_input_has_only_supported_values(bad):
    details = {'name': 'Test', 'role': 'Analyst', 'field': 'Data', 'organisation': 'Studio',
               'years_experience': 0, 'skill_ids': []}
    with pytest.raises(ValidationError):
        ApplicationDetails.model_validate({**details, **bad})


@pytest.mark.parametrize(('topics', 'expected'), [('  \n', None), ('  ' + 'X' * 240 + '  ', 'X' * 240)])
def test_optional_answer_is_trimmed_before_checking_length(topics, expected):
    details = ApplicationDetails(name='Test', role='Analyst', field='Data', organisation='Studio',
                                 years_experience=0, skill_ids=[], discussion_topics=topics)
    assert details.discussion_topics == expected


@pytest.mark.parametrize('code', ['12345', '1234567', '12345x', 123456])
def test_work_email_codes_are_six_ascii_digits(code):
    with pytest.raises(ValidationError):
        VerifyEmail(mutation_id=uuid4(), expected_version=2, code=code, challenge_id='synthetic')
