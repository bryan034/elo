import httpx
import pytest
from fastapi.testclient import TestClient
from app.ai.errors import AIError
from app.main import create_app
from app.repositories.goals import GoalError

AUTH = {'Authorization': 'Bearer synthetic'}
TIMEOUT = 'Pip took too long to respond. Try again.'
BUSY = 'Pip is busy right now. Try again in a minute.'
TOO_LONG = 'That’s a bit long for Pip. Shorten it and try again.'
UNAVAILABLE = 'This isn’t available right now. Please try again later.'
FAILED = 'Pip couldn’t finish this. Try again.'
JARGON = ('CAREER_', 'TLS', 'JavaScript', 'HTTP', 'JSON', 'schema', 'token', 'provider', 'quota', 'lease', 'revision', 'request key')


def profile(request):
    return httpx.Response(200, json={'id': 'synthetic-account', 'email_verified': True}
        if request.url.path.endswith('/session') else {'onboarding_complete': True})


def client_raising(error):
    def processor(*args):
        raise error
    upstream = httpx.AsyncClient(base_url='http://profile.test', transport=httpx.MockTransport(profile))
    return TestClient(create_app(profile_client=upstream, processor=processor))


def post_url(client):
    return client.post('/api/v1/career/imports/url', headers=AUTH, json={'url': 'https://example.test/job'})


@pytest.mark.parametrize('code,status,detail', [
    ('timeout', 503, TIMEOUT),
    ('rate_limited', 429, BUSY),
    ('input_limit', 422, TOO_LONG),
    ('context_limit', 503, TOO_LONG),
    ('output_limit', 503, TOO_LONG),
    ('not_configured', 503, UNAVAILABLE),
    ('unsupported_structured_output', 503, UNAVAILABLE),
    ('provider_auth', 503, UNAVAILABLE),
    ('provider_configuration', 503, UNAVAILABLE),
    ('provider_schema', 503, UNAVAILABLE),
    ('provider_parameter', 503, UNAVAILABLE),
    ('provider_access', 503, UNAVAILABLE),
    ('model_unavailable', 503, UNAVAILABLE),
    ('invalid_output', 503, FAILED),
    ('incomplete_output', 503, FAILED),
    ('unavailable', 503, FAILED),
    ('anything_else', 503, FAILED),
])
def test_model_errors_use_plain_copy_and_keep_codes(code, status, detail):
    with client_raising(AIError(code, input_count=5000)) as client:
        response = post_url(client)
    assert response.status_code == status
    assert response.json()['detail'] == detail and response.json()['code'] == code


def test_rate_limit_keeps_retry_fields_without_putting_them_in_the_copy():
    with client_raising(AIError('rate_limited', limit_scope='provider', retry_after=23)) as client:
        response = post_url(client)
    assert response.json()['detail'] == BUSY and response.json()['retry_after'] == 23
    assert response.headers['Retry-After'] == '23' and response.json()['limit_scope'] == 'provider'


@pytest.mark.parametrize('reason', ['schema_validation', 'source_quote', 'duplicate_skill', 'unexpected_origin',
    'provider_json', 'json_syntax', 'response_envelope', 'provenance'])
def test_validation_reasons_become_one_plain_message_with_diagnostics(reason):
    with client_raising(AIError('invalid_output', reason=reason, fields=('skills',))) as client:
        response = post_url(client)
    assert response.json()['detail'] == FAILED
    assert response.json()['diagnostic'] == {'reason': reason, 'fields': ['skills']}


def test_domain_conflicts_keep_their_own_status_and_plain_copy():
    with client_raising(GoalError('This was updated somewhere else. Refresh to see the latest, then try again.')) as client:
        response = post_url(client)
    assert response.status_code == 409
    assert not any(word.casefold() in response.json()['detail'].casefold() for word in JARGON)


def test_invalid_url_body_uses_the_url_message_and_other_forms_use_the_form_message():
    upstream = httpx.AsyncClient(base_url='http://profile.test', transport=httpx.MockTransport(profile))
    with TestClient(create_app(profile_client=upstream)) as client:
        url = client.post('/api/v1/career/imports/url', headers=AUTH, json={'url': ''})
        other = client.post('/api/v1/career/workspace/jd', headers=AUTH, json={})
    assert url.status_code == 422
    assert url.json()['detail'] == 'Oops! URL does not work, try pasting the job description or uploading it as a document!'
    assert other.json()['detail'] == 'Some details are missing or too long. Check the form and try again.'


def test_storage_and_stored_data_failures_use_plain_copy():
    from pydantic import BaseModel, ValidationError
    from pymongo.errors import PyMongoError
    class Shape(BaseModel):
        value: int
    with pytest.raises(ValidationError) as invalid:
        Shape(value='x')
    with client_raising(PyMongoError('mongodb://secret-host timed out')) as client:
        storage = post_url(client)
    with client_raising(invalid.value) as client:
        stored = post_url(client)
    assert storage.status_code == 503 and stored.status_code == 503
    assert storage.json()['detail'] == 'We couldn’t reach your saved work just now. Nothing was lost — try again in a moment.'
    assert 'secret-host' not in storage.text
    assert stored.json()['detail'] == FAILED


def test_job_link_copy():
    from app.clients import public_url
    assert public_url.URL_IMPORT_FAILED == 'Oops! URL does not work, try pasting the job description or uploading it as a document!'
    assert public_url.URL_MULTIPLE_JOBS == 'This link shows more than one job. Open a single job listing, or paste the job description instead.'
    assert public_url.URL_JOB_GONE == 'This job is no longer listed. Try pasting the job description or uploading it as a document.'
