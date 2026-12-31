import base64
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Event
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from elo_shared.runtime import Upstream
from fastapi.testclient import TestClient
from pymongo.errors import AutoReconnect

from app.live import LiveJobs
from app.local_employer import LocalEmployer
from app.main import create_app
from jobs_fixtures import GREENHOUSE, greenhouse_job

NOW = (datetime.now(UTC) + timedelta(days=1)).replace(hour=4, minute=0, second=0, microsecond=0)
BASE = '/api/v1/jobs'
PILOT = BASE + '/pilot/postings'
TRACKER = BASE + '/applications'
OWNER = {'Authorization': 'Bearer owner'}
OTHER = {'Authorization': 'Bearer other'}
CV_ID = str(uuid4())
OWNER_ID = str(uuid4())
OTHER_ID = str(uuid4())
PDF = b'%PDF-1.4\nSynthetic test CV only\n%%EOF'
ANSWERS = {'first_name': 'Jamie', 'last_name': 'Fixture', 'email': 'applicant@example.test',
           'question_1': '1', 'question_2': '0', 'question_3': 'Learn data modelling.', 'question_4': '1'}
DRAFT = {'cv_id': CV_ID, 'cv_version': 3, 'answers': ANSWERS, 'synthetic_data_only': True}


class Services:
    def __init__(self):
        self.downloads = []
        self.account_email = 'profile@example.test'
        self.cv = {'id': CV_ID, 'version': 3, 'file_type': 'pdf', 'file_name': 'test-cv.pdf',
                   'status': 'ready', 'source_available': True}
        self.content = PDF
        self.mime = 'application/pdf'
        self.status = 200
        self.list_status = 200
        self.now = NOW
        self.boards = []

    def board(self, url):
        self.boards.append(url)
        return {'jobs': [greenhouse_job()]}

    def handle(self, request):
        assert request.method == 'GET'
        token = request.headers['Authorization']
        if token not in ('Bearer owner', 'Bearer other', 'Bearer incomplete'):
            return httpx.Response(401)
        if request.url.host == 'profile-service':
            if request.url.path == '/api/v1/profile/auth/session':
                return httpx.Response(200, json={'id': OWNER_ID if token == 'Bearer owner' else OTHER_ID,
                                                 'name': 'Jamie Fixture', 'email': self.account_email, 'email_verified': True})
            assert request.url.path == '/api/v1/profile'
            return httpx.Response(200, json={'onboarding_complete': token != 'Bearer incomplete'})
        assert request.url.host == 'cv-service'
        if request.url.path == '/api/v1/cv':
            if self.list_status != 200:
                return httpx.Response(self.list_status)
            if token != 'Bearer owner':
                return httpx.Response(200, json={'cvs': []})
            if not request.url.params.get('cursor'):
                return httpx.Response(200, json={'cvs': [{**self.cv, 'status': 'processing', 'id': str(uuid4())}],
                                                 'next_cursor': 'second'})
            assert request.url.params['cursor'] == 'second'
            return httpx.Response(200, json={'cvs': [self.cv]})
        assert request.url.path == f'/api/v1/cv/{CV_ID}/download'
        assert token == 'Bearer owner'
        self.downloads.append(token)
        return httpx.Response(self.status, content=self.content, headers={'Content-Type': self.mime})


@pytest.fixture
def pilot(database, monkeypatch):
    monkeypatch.setenv('APP_ENV', 'development')
    monkeypatch.setenv('ELO_JOB_APPLICATIONS', 'true')
    monkeypatch.setenv('CV_SERVICE_URL', 'http://cv-service:8000')
    monkeypatch.setenv('PROFILE_SERVICE_URL', 'http://profile-service:8000')
    services = Services()
    upstream = Upstream(httpx.AsyncClient(transport=httpx.MockTransport(services.handle), trust_env=False))
    app = create_app(store=SimpleNamespace(database=database), upstream=upstream, clock=lambda: services.now,
                     catalogue=LiveJobs([GREENHOUSE], fetch=services.board, clock=lambda: services.now))
    with TestClient(app) as client:
        client.services = services
        client.database = database
        client.roles = client.get(PILOT, headers=OWNER).json()
        client.path = f"{PILOT}/{client.roles[0]['id']}"
        yield client


def review(client, path=None):
    result = client.post((path or client.path) + '/review', headers=OWNER, json=DRAFT)
    assert result.status_code == 200, result.text
    return {'review_id': result.json()['review_id'], 'draft': result.json()['draft'], 'confirmed': True}


def applications(client, headers=OWNER):
    result = client.get(TRACKER, headers=headers)
    assert result.status_code == 200, result.text
    return result.json()['items']


def test_form_requires_an_owner_and_only_prefills_synthetic_contact_fields(pilot):
    for method, path, body in [('GET', PILOT, None), ('GET', pilot.path + '/form', None),
                               ('POST', pilot.path + '/review', DRAFT),
                               ('POST', pilot.path + '/submit', {'review_id': str(uuid4()), 'draft': DRAFT, 'confirmed': True})]:
        for headers, status in [({}, 401), ({'Authorization': 'Bearer revoked'}, 401),
                                ({'Authorization': 'Bearer incomplete'}, 403)]:
            assert pilot.request(method, path, json=body, headers=headers).status_code == status
    form = pilot.get(pilot.path + '/form', headers=OWNER).json()
    assert form['posting'] == pilot.roles[0]
    assert 'test employer' in form['posting']['company']
    assert form['prefill'] == {'first_name': 'Jamie', 'last_name': 'Fixture', 'email': 'profile@example.test'}
    assert [cv['id'] for cv in form['cvs']] == [CV_ID]
    assert all(q['required'] for q in form['questions'])
    assert set(q['name'] for q in form['questions']) == ANSWERS.keys()
    assert pilot.get(pilot.path + '/form', headers=OTHER).json()['cvs'] == []
    assert pilot.post(pilot.path + '/review', headers=OTHER, json=DRAFT).status_code == 409
    pilot.services.account_email = 'fixture@unsupported.invalid'
    assert pilot.get(pilot.path + '/form', headers=OWNER).json()['prefill'] == {}
    assert pilot.services.downloads == [] and pilot.services.boards == []


def test_review_binds_exact_document_data_recipient_and_owner_before_one_delivery(pilot, monkeypatch):
    response = pilot.post(pilot.path + '/review', headers=OWNER, json=DRAFT)
    assert response.status_code == 200 and response.headers['cache-control'] == 'no-store'
    data = response.json()
    assert data['posting'] == pilot.roles[0] and data['draft'] == DRAFT
    assert data['document']['size'] == len(PDF)
    assert data['document']['attachment_name'] == 'CV.pdf'
    assert data['document']['file_name'] == 'test-cv.pdf'
    assert applications(pilot) == []
    body = {'review_id': data['review_id'], 'draft': DRAFT, 'confirmed': True}
    url = pilot.path + '/submit'
    for value in (False, 1, 'true', None):
        assert pilot.post(url, headers=OWNER, json={**body, 'confirmed': value}).status_code == 422
    changed = {**DRAFT, 'answers': {**ANSWERS, 'question_2': '1'}}
    assert pilot.post(url, headers=OWNER, json={**body, 'draft': changed}).status_code == 409
    assert pilot.post(url, headers=OTHER, json=body).status_code == 409
    assert pilot.post(f"{PILOT}/{pilot.roles[1]['id']}/submit", headers=OWNER, json=body).status_code == 409
    pilot.services.content = PDF + b'\nChanged'
    assert pilot.post(url, headers=OWNER, json=body).status_code == 409
    assert applications(pilot) == []
    pilot.services.content = PDF
    captured = []
    receive = LocalEmployer.receive

    def capture(self, identifier, request, now):
        captured.append(request)
        return receive(self, identifier, request, now)

    monkeypatch.setattr(LocalEmployer, 'receive', capture)
    pilot.services.now = NOW.replace(hour=17)
    downloads = len(pilot.services.downloads)
    assert pilot.post(url, headers=OWNER, json=body).json()['code'] == 'review_changed'
    assert len(pilot.services.downloads) == downloads
    fresh = review(pilot)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: pilot.post(url, headers=OWNER, json=fresh), range(2)))
    assert sorted(r.status_code for r in results) == [200, 409]
    received = next(r.json() for r in results if r.status_code == 200)
    assert received['status'] == 'applied' and received['applied_at'] == (NOW.date() + timedelta(days=1)).isoformat()
    assert received['source'] == 'test' and received['delivery']['state'] == 'received'
    assert received['delivery']['receipt_id'].startswith('test-')
    assert [row['status'] for row in received['history']] == ['saved', 'applied']
    assert len(captured) == 1 and 'Bearer' not in captured[0].headers['Authorization']
    wire = json.loads(captured[0].content)
    assert base64.b64decode(wire.pop('resume_content')) == PDF
    assert wire.pop('resume_content_filename') == 'CV.pdf'
    assert wire == {**ANSWERS, 'question_1': 1, 'question_2': 0, 'question_4': 1}
    assert applications(pilot) == [{**received, 'posting_status': 'unknown'}]
    assert applications(pilot, OTHER) == []
    assert pilot.post(url, headers=OWNER, json=fresh).json()['code'] == 'already_submitted'
    assert pilot.post(pilot.path + '/review', headers=OWNER, json=DRAFT).status_code == 409
    assert len(captured) == 1 and not pilot.services.boards
    for collection in ('job_applications', 'job_test_attempts'):
        records = str(list(pilot.database[collection].find()))
        for private in (CV_ID, 'applicant@example.test', 'test-cv.pdf', 'Learn data modelling.', 'Bearer owner',
                        base64.b64encode(PDF).decode(), 'resume_content', 'Jamie', 'question_1', 'proof',
                        'attempt_id', 'review_id'):
            assert private not in records
    assert pilot.delete('/internal/v1/jobs/account', headers=OTHER).status_code == 204
    assert len(applications(pilot)) == 1
    assert pilot.delete('/internal/v1/jobs/account', headers=OWNER).status_code == 204
    assert applications(pilot) == [] and pilot.database.job_test_attempts.count_documents({}) == 0


@pytest.mark.parametrize('operation', ['review', 'save', 'submit'])
def test_deleting_an_account_prevents_inflight_writes_from_restoring_test_records(pilot, monkeypatch, operation):
    assert applications(pilot) == []
    jobs = pilot.app.state.jobs
    entered, resume = Event(), Event()
    requests = {
        'review': (pilot.path + '/review', DRAFT),
        'save': (TRACKER, {'posting_id': pilot.roles[0]['id']}),
    }
    if operation == 'submit':
        requests['submit'] = (pilot.path + '/submit', review(pilot))
    path, data = requests[operation]
    collection, method = (jobs.attempts, 'update_one') if operation == 'review' else (jobs.applications, 'insert_one')
    write = getattr(collection, method)

    def delayed(*args, **kwargs):
        entered.set()
        assert resume.wait(10)
        return write(*args, **kwargs)

    monkeypatch.setattr(collection, method, delayed)
    delivered = []
    def receive(*args):
        delivered.append(True)
        return httpx.Response(422)

    monkeypatch.setattr(LocalEmployer, 'receive', receive)
    with ThreadPoolExecutor(max_workers=1) as pool:
        request = pool.submit(pilot.post, path, headers=OWNER, json=data)
        try:
            assert entered.wait(10)
            assert pilot.delete('/internal/v1/jobs/account', headers=OWNER).status_code == 204
        finally:
            resume.set()
        response = request.result()
    assert not delivered
    assert applications(pilot) == []
    assert pilot.database.job_test_attempts.count_documents({}) == 0
    assert response.status_code in (401, 409)
    fence = pilot.database.job_account_erasures.find_one()
    assert set(fence) == {'_id', 'expires_at'} and OWNER_ID not in str(fence)
    assert datetime.now(UTC) < fence['expires_at'] <= datetime.now(UTC) + timedelta(hours=1)


def test_unavailable_and_invalid_originals_are_never_replaced_with_extracted_data(pilot):
    services = pilot.services
    url = pilot.path + '/review'
    services.cv['source_available'] = False
    assert not pilot.get(pilot.path + '/form', headers=OWNER).json()['cvs'][0]['source_available']
    assert pilot.post(url, headers=OWNER, json=DRAFT).json()['code'] == 'cv_unavailable'
    services.cv['source_available'] = True
    assert pilot.post(url, headers=OWNER, json={**DRAFT, 'cv_version': 1}).status_code == 409
    assert not services.downloads
    for status, expected in [(403, 403), (401, 401), (404, 409), (410, 409), (503, 503), (302, 503)]:
        services.status = status
        assert pilot.post(url, headers=OWNER, json=DRAFT).status_code == expected
    services.status = 200
    for mime, content, expected in [('text/html', PDF, 422), ('application/pdf', b'', 422),
                                    ('application/pdf', b'not a PDF', 422),
                                    ('application/pdf', b'%PDF-' + bytes(2 * 1024 * 1024), 413)]:
        services.mime, services.content = mime, content
        assert pilot.post(url, headers=OWNER, json=DRAFT).status_code == expected
    services.content = PDF
    confirmed = review(pilot)
    services.cv['source_available'] = False
    assert pilot.post(pilot.path + '/submit', headers=OWNER, json=confirmed).status_code == 409
    assert applications(pilot) == []


def test_required_answers_unknown_fields_test_data_and_expired_postings(pilot):
    for name in ANSWERS:
        missing = {k: v for k, v in ANSWERS.items() if k != name}
        assert pilot.post(pilot.path + '/review', headers=OWNER, json={**DRAFT, 'answers': missing}).status_code == 422
    for extra in ({'question_1': 'yes'}, {'question_3': '  '}, {'question_4': '0'},
                  {'email': 'person@real.invalid'}, {'extra': 'hidden'}, {'question_2': True}):
        assert pilot.post(pilot.path + '/review', headers=OWNER,
                          json={**DRAFT, 'answers': {**ANSWERS, **extra}}).status_code == 422
    for extra in ({'user_id': OTHER_ID}, {'synthetic_data_only': False}, {'cv_id': '../owner'}, {'receipt_id': 'fake'}):
        assert pilot.post(pilot.path + '/review', headers=OWNER, json={**DRAFT, **extra}).status_code == 422
    assert not pilot.services.downloads
    assert pilot.get(PILOT + '/' + '0' * 32 + '/form', headers=OWNER).status_code == 404
    body = review(pilot)
    role, _ = pilot.app.state.jobs.employer.roles[pilot.roles[0]['id']]
    role.application_deadline = NOW - timedelta(seconds=1)
    assert pilot.get(pilot.path + '/form', headers=OWNER).json()['code'] == 'posting_closed'
    assert pilot.post(pilot.path + '/submit', headers=OWNER, json=body).json()['code'] == 'posting_closed'
    assert len(pilot.get(PILOT, headers=OWNER).json()) == 2
    assert applications(pilot) == []


def test_definite_failure_and_lost_acknowledgement_never_claim_success(pilot):
    for role, state in zip(pilot.roles[1:], ('failed', 'uncertain')):
        path = PILOT + '/' + role['id']
        body = review(pilot, path)
        result = pilot.post(path + '/submit', headers=OWNER, json=body)
        assert result.status_code == 200, result.text
        saved = result.json()
        assert saved['delivery']['state'] == state and saved['delivery']['receipt_id'] is None
        assert saved['status'] == 'saved' and saved['applied_at'] is None
        assert [row['status'] for row in saved['history']] == ['saved']
        assert pilot.post(path + '/submit', headers=OWNER, json=body).status_code == 409
        record = TRACKER + '/' + saved['id']
        assert pilot.patch(record, headers=OWNER, json={'expected_version': saved['version'], 'status': 'applied'}).status_code == 409
        assert pilot.delete(record, headers=OWNER, params={'expected_version': saved['version']}).status_code == 204
        retry = pilot.post(path + '/review', headers=OWNER, json=DRAFT)
        if state == 'uncertain':
            assert retry.status_code == 409 and retry.json()['code'] == 'delivery_uncertain'
        else:
            assert retry.status_code == 200 and retry.json()['review_id'] != body['review_id']


def test_saved_deadline_uses_singapore_date_and_null_delivery_never_proves_receipt(pilot):
    assert applications(pilot) == []
    jobs = pilot.app.state.jobs
    posting = pilot.roles[0]['id']
    role, _ = jobs.employer.roles[posting]
    role.application_deadline = NOW.replace(hour=16, minute=30)
    saved = pilot.post(TRACKER, headers=OWNER, json={'posting_id': posting}).json()
    assert saved['deadline'] == (NOW + timedelta(days=1)).date().isoformat()
    jobs.applications.update_one({'_id': saved['id']}, {'$set': {'delivery': None}})
    path = TRACKER + '/' + saved['id']
    response = pilot.patch(path, headers=OWNER, json={'expected_version': 1, 'status': 'applied'})
    assert response.status_code == 409 and response.json()['code'] == 'receipt_required'
    assert pilot.patch(path, headers=OWNER, json={'expected_version': 1, 'status': 'saved', 'notes': 'Plan.'}).status_code == 200


def test_save_before_applying_keeps_notes_dates_and_history_and_never_forges_receipts(pilot):
    saved = pilot.post(TRACKER, headers=OWNER, json={'posting_id': pilot.roles[0]['id']}).json()
    assert saved['status'] == 'saved' and saved['source'] == 'test' and saved['delivery'] is None
    path = TRACKER + '/' + saved['id']
    details = {'status': 'saved', 'expected_version': 1, 'notes': 'Check the role.', 'deadline': '2026-11-14'}
    assert pilot.patch(path, headers=OWNER, json={**details, 'delivery': {'state': 'received'}}).status_code == 422
    assert pilot.patch(path, headers=OWNER, json=details).status_code == 200
    body = review(pilot)
    item = pilot.post(pilot.path + '/submit', headers=OWNER, json=body).json()
    assert item['id'] == saved['id'] and item['notes'] == details['notes'] and item['deadline'] == details['deadline']
    assert pilot.patch(path, headers=OWNER, json=details).status_code == 409
    assert pilot.patch(path, headers=OWNER, json={**details, 'expected_version': item['version']}).status_code == 409
    edited = pilot.patch(path, headers=OWNER, json={'status': 'interviewing', 'expected_version': item['version'],
                                                    'follow_up_at': '2026-11-12'}).json()
    assert edited['delivery'] == item['delivery'] and edited['follow_up_at'] == '2026-11-12'
    assert [row['status'] for row in edited['history']] == ['saved', 'applied', 'interviewing']
    assert pilot.delete(path, headers=OWNER, params={'expected_version': edited['version']}).status_code == 204
    assert pilot.post(pilot.path + '/review', headers=OWNER, json=DRAFT).json()['code'] == 'already_submitted'


def test_tracker_edit_before_reservation_keeps_the_edit_and_allows_a_new_review(pilot, monkeypatch):
    submission = review(pilot)
    jobs = pilot.app.state.jobs
    create = jobs.create_application

    def edited_before_reservation(owner, identifier, now):
        row = create(owner, identifier, now)
        jobs.applications.update_one({'_id': row['id']}, {'$inc': {'version': 1}, '$set': {'notes': 'New note'}})
        return row

    with monkeypatch.context() as patch:
        patch.setattr(jobs, 'create_application', edited_before_reservation)
        patch.setattr(LocalEmployer, 'receive', lambda *args: pytest.fail('No delivery with a stale tracker'))
        response = pilot.post(pilot.path + '/submit', headers=OWNER, json=submission)
    assert response.status_code == 409 and response.json()['code'] == 'review_changed'
    assert jobs.attempts.count_documents({'user_id': OWNER_ID}) == 0
    assert applications(pilot)[0]['notes'] == 'New note'
    fresh = review(pilot)
    assert fresh['review_id'] != submission['review_id']
    sent = pilot.post(pilot.path + '/submit', headers=OWNER, json=fresh).json()
    assert sent['delivery']['state'] == 'received' and sent['notes'] == 'New note'


@pytest.mark.parametrize('interruption', ['reservation_reply', 'owner_check'])
def test_storage_interruption_after_reservation_keeps_both_duplicate_guards(pilot, monkeypatch, interruption):
    posting = pilot.roles[0]['id']
    assert pilot.post(TRACKER, headers=OWNER, json={'posting_id': posting}).status_code == 200
    submission = review(pilot)
    jobs = pilot.app.state.jobs
    reserve = jobs.applications.update_one

    def interrupted(*args, **kwargs):
        if interruption == 'reservation_reply':
            assert reserve(*args, **kwargs).modified_count == 1
        raise AutoReconnect('Synthetic storage interruption')

    with monkeypatch.context() as patch:
        if interruption == 'reservation_reply':
            patch.setattr(jobs.applications, 'update_one', interrupted)
        else:
            patch.setattr(jobs, 'check_owner_write', interrupted)
        patch.setattr(LocalEmployer, 'receive', lambda *args: pytest.fail('No delivery before the account check'))
        response = pilot.post(pilot.path + '/submit', headers=OWNER, json=submission)
    assert response.status_code == 409 and response.json()['code'] == 'delivery_uncertain'
    row = jobs.applications.find_one({'user_id': OWNER_ID, 'posting_id': posting})
    attempt = jobs.attempts.find_one({'user_id': OWNER_ID})
    assert row['status'] == 'saved' and row['delivery']['state'] == attempt['state'] == 'uncertain'
    assert row['attempt_id'] == attempt['review_id'] == submission['review_id']
    assert pilot.get(pilot.path + '/form', headers=OWNER).json()['code'] == 'delivery_uncertain'
    assert pilot.post(pilot.path + '/submit', headers=OWNER, json=submission).json()['code'] == 'delivery_uncertain'
    assert pilot.delete(TRACKER + '/' + row['_id'], headers=OWNER, params={'expected_version': row['version']}).status_code == 204
    assert pilot.post(pilot.path + '/review', headers=OWNER, json=DRAFT).json()['code'] == 'delivery_uncertain'


def test_review_replacement_and_interrupted_storage_never_repeat_the_receiver(pilot, monkeypatch):
    first = review(pilot)
    latest = review(pilot)
    assert first['review_id'] != latest['review_id']
    url = pilot.path + '/submit'
    assert pilot.post(url, headers=OWNER, json=first).json()['code'] == 'review_changed'
    received = []
    receive = LocalEmployer.receive

    def remove_before_acknowledgement(self, identifier, request, now):
        received.append(identifier)
        result = receive(self, identifier, request, now)
        row = pilot.database.job_applications.find_one({'posting_id': identifier, 'user_id': OWNER_ID})
        assert row['delivery']['state'] == 'uncertain'
        pilot.database.job_applications.delete_one({'_id': row['_id'], 'version': row['version']})
        return result

    monkeypatch.setattr(LocalEmployer, 'receive', remove_before_acknowledgement)
    result = pilot.post(url, headers=OWNER, json=latest)
    assert result.status_code == 409 and result.json()['code'] == 'delivery_uncertain'
    assert pilot.post(url, headers=OWNER, json=latest).json()['code'] == 'delivery_uncertain'
    assert pilot.get(pilot.path + '/form', headers=OWNER).json()['code'] == 'delivery_uncertain'
    assert received == [pilot.roles[0]['id']] and applications(pilot) == []
    assert pilot.post(BASE + '/dev/reset', headers=OWNER).status_code == 200
    assert pilot.database.job_test_attempts.count_documents({}) == 0


def test_disabled_pilot_never_exposes_forms_test_employers_or_rows(pilot, monkeypatch):
    role = pilot.roles[0]
    test_row = pilot.post(TRACKER, headers=OWNER, json={'posting_id': role['id']}).json()
    posting = pilot.get(BASE + '/search', headers=OWNER).json()['items'][0]
    assert 'Synthetic Bank' == posting['company']
    assert pilot.get(PILOT + '/' + posting['id'] + '/form', headers=OWNER).status_code == 404
    saved = pilot.post(TRACKER, headers=OWNER, json={'posting_id': posting['id']}).json()
    assert saved['source'] == 'listing' and not saved['delivery']
    for environment, flag in [('production', 'true'), ('development', 'false'), ('development', 'TRUE'),
                              ('staging', 'true'), ('', '')]:
        monkeypatch.setenv('APP_ENV', environment)
        monkeypatch.setenv('ELO_JOB_APPLICATIONS', flag)
        app = create_app(store=pilot.app.state.store, upstream=pilot.app.state.upstream,
                         catalogue=LiveJobs([GREENHOUSE], fetch=pilot.services.board, clock=lambda: NOW))
        assert not any('/pilot' in path for path in app.openapi()['paths'])
        with TestClient(app) as client:
            for method, path in [('GET', PILOT), ('GET', pilot.path + '/form'),
                                 ('POST', pilot.path + '/review'), ('POST', pilot.path + '/submit')]:
                assert client.request(method, path, headers=OWNER).status_code == 404
            items = applications(client)
            assert len(items) == 1 and items[0]['id'] == saved['id'] and 'delivery' not in items[0]
            assert client.post(TRACKER, headers=OWNER, json={'posting_id': role['id']}).status_code == 404
            assert client.delete(TRACKER + '/' + test_row['id'], headers=OWNER, params={'expected_version': 1}).status_code == 404
            assert client.patch(TRACKER + '/' + test_row['id'], headers=OWNER,
                                json={'status': 'applied', 'expected_version': 1}).status_code == 404
        assert len(applications(pilot)) == 2


def test_submit_reports_when_the_cv_check_stopped_delivery_before_the_receiver(pilot):
    confirmed = review(pilot)
    services = pilot.services
    url = pilot.path + '/submit'
    services.list_status = 503
    result = pilot.post(url, headers=OWNER, json=confirmed)
    assert result.status_code == 503
    assert result.json()['code'] == 'cv_service'
    services.list_status = 200
    services.status = 503
    result = pilot.post(url, headers=OWNER, json=confirmed)
    assert result.status_code == 503
    assert result.json()['code'] == 'cv_service'
    services.status = 200
    services.cv.update(version=4, file_name='renamed.pdf')
    result = pilot.post(url, headers=OWNER, json=confirmed)
    assert result.status_code == 409
    assert result.json()['code'] == 'cv_changed'
    assert applications(pilot) == []
    assert pilot.database.job_test_attempts.find_one({'user_id': OWNER_ID})['state'] == 'review'
    refreshed = pilot.post(pilot.path + '/review', headers=OWNER, json={**DRAFT, 'cv_version': 4}).json()
    assert refreshed['document']['file_name'] == 'renamed.pdf'
    assert refreshed['review_id'] != confirmed['review_id']
    assert pilot.post(url, headers=OWNER, json=confirmed).json()['code'] == 'review_changed'
    result = pilot.post(url, headers=OWNER, json={'review_id': refreshed['review_id'], 'draft': refreshed['draft'],
                                                  'confirmed': True})
    assert result.json()['delivery']['state'] == 'received'
    assert len(applications(pilot)) == 1
