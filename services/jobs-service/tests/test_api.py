from datetime import timedelta
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.store import JobsStore
from app.sync import sync_source
from jobs_fixtures import ASHBY, GREENHOUSE, LEVER, NOW, SyntheticUpstream, ashby_job, greenhouse_job, lever_job

OWNER = {'Authorization': 'Bearer owner'}
OTHER = {'Authorization': 'Bearer other'}
SIX_HOURS = timedelta(hours=6)


@pytest.fixture
def client(database):
    store = JobsStore(database)
    store.ensure_indexes()
    sync_source(store, GREENHOUSE, lambda url: {'jobs': [
        greenhouse_job(1, 'C++ Engineer'),
        greenhouse_job(2, 'Data Analyst', first_published='2026-11-01T00:00:00+08:00', content='Analyse payments data.'),
        greenhouse_job(3, 'Quant Intern', first_published='2026-11-04T23:59:00+08:00', content='Trading research.', metadata=[]),
    ]}, NOW, SIX_HOURS)
    sync_source(store, LEVER, lambda url: [lever_job()], NOW, SIX_HOURS)
    sync_source(store, ASHBY, lambda url: {'jobs': [ashby_job()]}, NOW, SIX_HOURS)
    app = create_app(store=SimpleNamespace(database=database), upstream=SyntheticUpstream(), clock=lambda: NOW, catalogue=store)
    with TestClient(app) as test_client:
        test_client.store = store
        yield test_client


def titles(client, **params):
    response = client.get('/api/v1/jobs/search', params=params, headers=OWNER)
    assert response.status_code == 200, response.text
    return [item['title'] for item in response.json()['items']]


def test_every_route_requires_a_session(client):
    for method, path in (('GET', 'search'), ('GET', 'filters'), ('GET', 'postings/' + '0' * 32), ('GET', 'applications'), ('POST', 'applications')):
        assert client.request(method, '/api/v1/jobs/' + path).status_code == 401
    assert client.get('/api/v1/jobs/search', headers={'Authorization': 'Bearer revoked'}).status_code == 401


@pytest.mark.parametrize('query,expected', [
    ('c++', {'C++ Engineer'}),
    ('c+', set()),
    ('engineers', set()),
    ('engineer', {'C++ Engineer', 'Data Analyst', 'Quant Intern'}),
    ('payments analyst', {'Data Analyst'}),
    ('payments engineer', {'Data Analyst'}),
    ('payments scientist', set()),
    ('SYNTHETIC BANK', {'C++ Engineer', 'Data Analyst', 'Quant Intern'}),
    ('python.*', {'C++ Engineer'}),
    ('p.thon', set()),
])
def test_keyword_search(client, query, expected):
    assert set(titles(client, q=query)) == expected


def test_filter_by_job_type_industry_workplace_and_company(client):
    assert set(titles(client, job_type='internship')) == {'Quant Intern', 'Operations Intern'}
    assert set(titles(client, job_type=['contract', 'full_time'])) == {'C++ Engineer', 'Data Analyst', 'Research Scientist'}
    assert titles(client, job_type='unknown') == []
    assert set(titles(client, industry='logistics')) == {'Operations Intern'}
    assert set(titles(client, industry=['logistics', 'artificial_intelligence'])) == {'Operations Intern', 'Research Scientist'}
    assert set(titles(client, workplace='remote')) == {'Research Scientist'}
    assert set(titles(client, company='Synthetic Freight')) == {'Operations Intern'}
    assert set(titles(client, job_type='internship', industry='financial_services')) == {'Quant Intern'}


def test_cursor_pages_through_every_result_once(client):
    seen, cursor = [], None
    for _ in range(5):
        params = {'limit': 2, **({'cursor': cursor} if cursor else {})}
        body = client.get('/api/v1/jobs/search', params=params, headers=OWNER).json()
        assert body['total'] == 5
        seen += [i['id'] for i in body['items']]
        cursor = body['next_cursor']
        if not cursor:
            break
    assert len(seen) == 5 and len(set(seen)) == 5


def first_posting(client):
    return client.get('/api/v1/jobs/search', headers=OWNER).json()['items'][0]


def test_saving_a_job_is_idempotent_and_private_to_its_owner(client):
    posting = first_posting(client)
    created = client.post('/api/v1/jobs/applications', json={'posting_id': posting['id']}, headers=OWNER)
    assert created.status_code == 200
    saved = created.json()
    assert (saved['status'], saved['version'], saved['posting_status']) == ('saved', 1, 'open')
    assert saved['snapshot']['apply_url'] == posting['apply_url'] and 'user_id' not in saved
    assert client.post('/api/v1/jobs/applications', json={'posting_id': posting['id']}, headers=OWNER).json()['id'] == saved['id']
    assert len(client.get('/api/v1/jobs/applications', headers=OWNER).json()['items']) == 1
    assert client.get('/api/v1/jobs/applications', headers=OTHER).json()['items'] == []
    path = '/api/v1/jobs/applications/' + saved['id']
    assert client.patch(path, json={'expected_version': 1, 'status': 'applied'}, headers=OTHER).status_code == 404
    assert client.delete(path, params={'expected_version': 1}, headers=OTHER).status_code == 404
    assert client.get('/api/v1/jobs/applications', headers=OWNER).json()['items'][0]['status'] == 'saved'
    other = client.post('/api/v1/jobs/applications', json={'posting_id': posting['id']}, headers=OTHER).json()
    assert other['id'] != saved['id']


def test_status_updates_keep_history_and_reject_stale_versions(client):
    saved = client.post('/api/v1/jobs/applications', json={'posting_id': first_posting(client)['id']}, headers=OWNER).json()
    path = '/api/v1/jobs/applications/' + saved['id']
    applied = client.patch(path, json={'expected_version': 1, 'status': 'applied'}, headers=OWNER).json()
    assert applied['version'] == 2 and [h['status'] for h in applied['history']] == ['saved', 'applied']
    stale = client.patch(path, json={'expected_version': 1, 'status': 'offer'}, headers=OWNER)
    assert stale.status_code == 409 and stale.json()['code'] == 'conflict'
    assert client.get('/api/v1/jobs/applications', headers=OWNER).json()['items'][0]['status'] == 'applied'
    assert client.patch(path, json={'expected_version': 2, 'status': 'hired?'}, headers=OWNER).status_code == 422
    assert client.delete(path, params={'expected_version': 1}, headers=OWNER).status_code == 409
    assert client.delete(path, params={'expected_version': 2}, headers=OWNER).status_code == 204
    assert client.get('/api/v1/jobs/applications', headers=OWNER).json()['items'] == []
    assert client.patch(path, json={'expected_version': 2, 'status': 'offer'}, headers=OWNER).status_code == 404


LINK = {'url': 'https://careers.example.com/roles/42?utm_source=mail&ref=a#apply', 'title': ' Markets Intern ', 'company': 'Example Bank', 'job_type': 'internship'}


def test_a_pasted_link_is_saved_cleaned_and_tracked_like_any_other_job(client):
    response = client.post('/api/v1/jobs/applications/link', json=LINK, headers=OWNER)
    assert response.status_code == 200, response.text
    saved = response.json()
    assert saved['source'] == 'link' and saved['status'] == 'saved' and saved['posting_status'] == 'unknown'
    assert saved['snapshot'] == {'title': 'Markets Intern', 'company': 'Example Bank', 'location': '', 'job_type': 'internship',
                                 'listing_url': 'https://careers.example.com/roles/42?ref=a', 'apply_url': 'https://careers.example.com/roles/42?ref=a'}
    assert [item['id'] for item in client.get('/api/v1/jobs/applications', headers=OWNER).json()['items']] == [saved['id']]
    moved = client.patch(f"/api/v1/jobs/applications/{saved['id']}", json={'expected_version': 1, 'status': 'applied'}, headers=OWNER)
    assert moved.status_code == 200 and moved.json()['posting_status'] == 'unknown'
    assert client.delete(f"/api/v1/jobs/applications/{saved['id']}?expected_version=2", headers=OWNER).status_code == 204


@pytest.mark.parametrize('url', ['http://careers.example.com/a', 'javascript:alert(1)', 'https://user:pw@example.com/a', 'https://example.com:8443/a',
                                 'https://localhost/a', 'https://127.0.0.1/a', 'https://[::1]/a', 'https://printer.local/a', 'not a link'])
def test_unsafe_links_are_refused(client, url):
    assert client.post('/api/v1/jobs/applications/link', json={**LINK, 'url': url}, headers=OWNER).status_code == 422
    assert client.get('/api/v1/jobs/applications', headers=OWNER).json()['items'] == []


def test_detail_edits_preserve_status_history(client):
    saved = client.post('/api/v1/jobs/applications', json={'posting_id': first_posting(client)['id']}, headers=OWNER).json()
    path = '/api/v1/jobs/applications/' + saved['id']
    for version, status in enumerate(('saved', 'applied', 'applied'), start=1):
        result = client.patch(path, json={'expected_version': version, 'status': status,
                                         'notes': f'Note {version}'}, headers=OWNER)
        assert result.status_code == 200
        item = result.json()
        assert item['notes'] == f'Note {version}' and item['version'] == version + 1
        assert [entry['status'] for entry in item['history']] == (['saved'] if version == 1 else ['saved', 'applied'])


def test_record_projection_is_scoped_and_has_no_private_application_notes(client, monkeypatch):
    from uuid import uuid4
    identifier = str(uuid4())
    path = '/internal/v1/jobs/admin/records'
    query = {'account_id': identifier}
    headers = {'X-Records-Token': uuid4().hex}
    monkeypatch.delenv('ADMIN_RECORDS_TOKEN', raising=False)
    assert client.post(path, json=query, headers=headers).status_code == 404
    monkeypatch.setenv('ADMIN_RECORDS_TOKEN', headers['X-Records-Token'])
    assert client.post(path, json=query, headers=OWNER).status_code == 404
    assert client.post(path, json={**query, 'collection': 'anything'}, headers=headers).status_code == 422
    for index in range(12):
        client.store.applications.insert_one({'_id': str(index), 'user_id': identifier if index else str(uuid4()),
            'status': 'saved', 'snapshot': {'title': 'Developer', 'apply_url': 'private'}, 'notes': 'private',
            'created_at': NOW + timedelta(minutes=index)})
    page = client.post(path, json=query, headers=headers).json()
    assert page['total'] == 11 and len(page['rows']) == 10
    assert page['rows'][0]['snapshot.title'] == 'Developer'
    assert 'private' not in str(page)
    last = client.post(path, json={**query, 'offset': 10}, headers=headers).json()
    assert [row['record_id'] for row in last['rows']] == ['1']
