from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from cryptography.fernet import Fernet
from elo_shared.runtime import MemoryStore, Store

from app.calendars.repository import Calendars
from app.clients.icloud import ICloudError
from planner_fixtures import NOW, OWNER, draft
from test_calendar_busy import plan, task
from test_editable_tasks import definition, request
from test_planner_flow import H, Scripted, Sources, accepted, client_for

PATH = '/api/v1/roadmaps/calendars'
APPLE = {'provider': 'apple', 'url': 'webcal://p42-caldav.icloud.com/published/2/synthetic-share-token-0123'}


class Calendar:
    def __init__(self):
        self.items = {}
        self.writes = []
        self.failed = False

    async def calendars(self):
        return [{'id': 'abc', 'name': 'Study', 'writable': True}]

    async def events(self, calendar_id, start, end, zone):
        assert calendar_id == 'abc' and start < NOW < end and zone == 'Asia/Singapore'
        if self.failed:
            raise ICloudError()
        return list(self.items.values())

    async def put(self, calendar_id, key, title, start, end, previous):
        assert calendar_id == 'abc'
        self.writes.append((key, title, previous is not None))
        self.items[key] = {'uid': key + '@elo', 'id': key, 'etag': 'revision', 'start': start, 'end': end, 'busy': True}
        return self.items[key]

    async def delete(self, calendar_id, previous):
        assert calendar_id == 'abc'
        del self.items[previous['id']]


@pytest.fixture
def provider(monkeypatch):
    fake = Calendar()
    monkeypatch.setenv('ROADMAP_CALENDAR_KEY', Fernet.generate_key().decode())
    monkeypatch.setattr('app.calendars.sync.ICloud', lambda link: fake)
    return fake


def post(client, path, **body):
    result = client.post(PATH + '/' + path, headers=H, json=body)
    assert result.status_code == 200, result.text
    return result.json()


@pytest.fixture
def google(monkeypatch, provider):
    monkeypatch.setenv('GOOGLE_CLIENT_ID', 'test')
    monkeypatch.setenv('ROADMAP_GOOGLE_CLIENT_SECRET', 'synthetic-secret')
    monkeypatch.setenv('ROADMAP_GOOGLE_REDIRECT_URI', 'https://example.invalid/calendar-oauth.html')

    async def exchange(_client, code, verifier):
        assert len(verifier) >= 43 and code == 'synthetic'
        return 'synthetic-refresh'

    monkeypatch.setattr('app.calendars.routes.exchange', exchange)
    monkeypatch.setattr('app.calendars.sync.GoogleCalendar', lambda client, token: provider)
    return provider


def connect(client, edit=False):
    if edit:
        consent = post(client, 'google', edit=True)
        choices = post(client, 'discover', provider='google', code='synthetic', state=consent['state'])
    else:
        choices = post(client, 'discover', **APPLE)
    key = choices['calendars'][0]['id']
    return post(client, 'connect', ticket=choices['ticket'], selected=[key], destination=key if edit else None)


def test_discovery_is_private_single_use_and_view_access_cannot_publish(provider):
    sources = Sources()
    with client_for(None, sources) as client:
        assert client.get(PATH).status_code == 401
        for link in ('https://example.invalid/published/2/synthetic-share-token-0123', 'calendar@example.invalid'):
            assert client.post(PATH + '/discover', headers=H, json={**APPLE, 'url': link}).status_code == 422
        legacy = {**APPLE, 'email': 'calendar@example.invalid', 'password': 'test-test-test-test', 'edit': True}
        assert client.post(PATH + '/discover', headers=H, json=legacy).status_code == 422
        choice = post(client, 'discover', **APPLE)
        key = choice['calendars'][0]['id']
        assert key != 'abc' and not choice['calendars'][0]['writable']
        body = dict(ticket=choice['ticket'], selected=[key], destination=key)
        sources.owner = 'another'
        assert client.post(PATH + '/connect', headers=H, json=body).status_code == 409
        sources.owner = OWNER
        assert client.post(PATH + '/connect', headers=H, json=body).status_code == 422
        assert client.post(PATH + '/connect', headers=H, json=body).status_code == 409
        status = connect(client)
        assert status['connections'][0]['destination'] is None
        assert 'synthetic-share-token' not in str(client.app.state.calendars.records.load(OWNER))
        assert 'synthetic-share-token' not in str(status)
        assert not provider.writes
        sources.owner = 'another'
        assert client.get(PATH, headers=H).json()['connections'] == []


def test_connected_time_blocks_manual_task_even_after_refresh_failure(provider):
    provider.items['external'] = {'id': 'external', 'uid': 'external', 'busy': True, 'start': NOW + timedelta(hours=2),
                                  'end': NOW + timedelta(hours=3), 'etag': 'r'}
    with client_for(Scripted([draft()])) as client:
        state = accepted(client)
        status = connect(client)
        assert len(status['busy']) == 1 and not provider.writes
        provider.failed = True
        failed = post(client, 'sync')
        assert failed['busy'] == status['busy'] and failed['connections'][0]['error']
        item = definition(schedule=[{'date': '2030-01-09', 'start_time': '10:00', 'duration_minutes': 45}])
        conflict = request(client, 'add', state, task=item)
        assert conflict.status_code == 409 and conflict.json()['code'] == 'calendar_busy'
        assert not post(client, 'disconnect', provider='apple')['busy']
        assert request(client, 'add', state, task=item).status_code == 200


def test_mirror_idempotent_external_move_reconciliation_and_removal(google):
    provider = google
    with client_for(None) as client:
        store = client.app.state.store
        row = store.load(OWNER)
        row['planner'] = {'active': plan(task('own', '09:00', origin='user'))}
        store.cas(OWNER, 0, row)
        assert connect(client, True)['connections'][0]['destination'] == 'Study'
        assert not post(client, 'sync')['busy']
        assert len(provider.writes) == 1
        remote = next(iter(provider.items.values()))
        remote.update(start=NOW + timedelta(hours=2), end=NOW + timedelta(hours=2, minutes=30), etag='moved')
        post(client, 'sync')
        def scheduled():
            return store.load(OWNER)['planner']['active']['editable_tasks'][0]['schedule'][0]['start_time']
        assert scheduled() == '10:00'
        provider.items['other'] = {**remote, 'uid': 'other', 'id': 'other'}
        post(client, 'sync')
        assert scheduled() != '10:00'
        assert len(provider.items) == 2
        row = store.load(OWNER)
        row['planner']['active']['editable_tasks'][0]['removed'] = True
        store.cas(OWNER, row['version'], row)
        post(client, 'sync')
        assert list(provider.items) == ['other']


def test_ics_claim_skips_unknown_completed_and_previously_downloaded_ids(monkeypatch):
    monkeypatch.delenv('ROADMAP_CALENDAR_KEY', raising=False)
    with client_for(None) as client:
        store = client.app.state.store
        row = store.load(OWNER)
        row['planner'] = {'active': plan(task('own', '09:00'), task('done', '10:00', status='completed'))}
        row = store.cas(OWNER, 0, row)
        assert post(client, 'export', ids=['own', 'done', 'own', 'unknown']) == {'ids': ['own']}
        row['planner']['active']['editable_tasks'].append(task('new', '11:00'))
        store.cas(OWNER, row['version'], row)
        assert post(client, 'export', ids=['own', 'new']) == {'ids': ['new']}
        assert post(client, 'export', ids=['own', 'new']) == {'ids': []}


def test_concurrent_downloads_claim_each_session_once_per_owner():
    repo = Calendars(MemoryStore())
    with ThreadPoolExecutor(4) as pool:
        claims = list(pool.map(lambda _: repo.claim(OWNER, ['abc']), range(8)))
    assert claims.count(['abc']) == 1
    assert repo.claim('another', ['abc']) == ['abc']


def test_unplaceable_session_returns_when_an_external_event_clears(provider):
    with client_for(None) as client:
        store = client.app.state.store
        row = store.load(OWNER)
        row['planner'] = {'active': plan(task('own', '09:00', origin='user'))}
        store.cas(OWNER, 0, row)
        provider.items['external'] = {'id': 'other', 'uid': 'other', 'busy': True, 'start': NOW,
                                      'end': NOW + timedelta(days=10), 'etag': 'r'}
        connect(client)
        blocked = store.load(OWNER)
        assert blocked['planner']['active']['editable_tasks'][0]['schedule'] == []
        assert blocked['planner']['calendar_unplaced'][0]['task'] == 'own'
        post(client, 'sync')
        assert store.load(OWNER)['version'] == blocked['version']
        provider.items.clear()
        post(client, 'sync')
        refreshed = store.load(OWNER)
        assert 'calendar_unplaced' not in refreshed['planner']
        assert refreshed['planner']['active']['editable_tasks'][0]['schedule'][0]['start_time'] == '09:00'


def test_google_consent_is_bound_to_account_and_expires_after_one_exchange(google):
    sources = Sources()
    with client_for(None, sources) as client:
        consent = post(client, 'google', edit=False)
        assert 'synthetic-secret' not in str(consent)
        body = {'provider': 'google', 'code': 'synthetic', 'state': consent['state']}
        sources.owner = 'another'
        assert client.post(PATH + '/discover', headers=H, json=body).status_code == 409
        sources.owner = OWNER
        choices = post(client, 'discover', **body)
        assert not choices['calendars'][0]['writable']
        assert 'synthetic-refresh' not in str(choices)
        assert client.post(PATH + '/discover', headers=H, json=body).status_code == 409


def test_generation_refreshes_new_busy_intervals_before_placing_sessions(provider):
    with client_for(Scripted([draft()])) as client:
        assert not connect(client)['busy']
        provider.items['meeting'] = {'id': 'meeting', 'uid': 'external', 'busy': True,
            'start': NOW + timedelta(hours=11), 'end': NOW + timedelta(hours=11, minutes=30), 'etag': 'r'}
        state = accepted(client, extra_time=True)
        assert client.get(PATH, headers=H).json()['busy']
        assert state['planner']['active_sessions']
        assert state['planner']['active_sessions'][0]['start_time'] == '19:30'


def test_startup_removes_apple_links_that_held_an_apple_password():
    class Rows:
        def update_many(self, query, change):
            self.call = (query, change)

    repo = Calendars(MemoryStore())
    repo.remove_apple_passwords()
    repo.records = Store()
    repo.records.rows = rows = Rows()
    repo.remove_apple_passwords()
    assert rows.call == ({'apple': {'$exists': True}, 'apple.selected.id': {'$ne': 'feed'}},
                         {'$unset': {'apple': ''}, '$inc': {'version': 1}})
