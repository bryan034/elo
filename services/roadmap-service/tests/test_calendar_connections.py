from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from types import SimpleNamespace
from urllib.parse import parse_qs

import httpx
import pytest
from cryptography.fernet import Fernet
from elo_shared.runtime import MemoryStore, Store

from app.calendars.repository import Calendars, seal, unseal
from app.clients.icloud import FEED, ICloudError
from app.schemas.roadmap import PlannerConfig
from planner_fixtures import NOW, OWNER, draft, settings
from test_editable_tasks import definition, request
from test_planner_flow import H, Scripted, Sources, accepted, client_for

DAY = NOW.date()
END = DAY + timedelta(days=2)


def _config(**changes):
    blocks = [{'day': DAY.weekday(), 'start_time': '09:00', 'duration_minutes': 180}]
    return PlannerConfig.model_validate(settings(extra_time=True, target_date=END.isoformat(), blocks=blocks, **changes))


def _slot(start, minutes=30):
    return {'date': str(DAY), 'start_time': start, 'duration_minutes': minutes}


def task(key, *starts, **changes):
    return {'id': key, 'title': key, 'instructions': 'Practise.', 'completion_outcome': 'Done.',
            'estimated_minutes': len(starts)*30, 'status': 'not_started', 'milestone_key': 'm1',
            'schedule': [_slot(start) for start in starts], 'prerequisites': [], **changes}


def plan(*tasks, **changes):
    return {'config': _config(**changes).model_dump(mode='json'), 'milestones': [{'key': 'm1'}],
            'editable_tasks': list(tasks)}

PATH = '/api/v1/roadmaps/calendars'
APPLE = {'provider': 'apple', 'url': 'webcal://p42-caldav.icloud.com/published/2/synthetic-share-token-0123'}
OTHER = {'provider': 'apple', 'url': 'webcal://p42-caldav.icloud.com/published/2/synthetic-share-token-4567'}


class Calendar:
    def __init__(self):
        self.items = {}
        self.writes = []
        self.failed = False

    async def calendars(self):
        return [{'id': 'abc', 'name': 'Study', 'writable': True}]

    async def events(self, calendar_id, start, end, zone):
        assert calendar_id in ('abc', FEED) and start < NOW < end and zone == 'Asia/Singapore'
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
    monkeypatch.setenv('APP_ENV', 'development')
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


@pytest.mark.parametrize('status', [200, 400])
def test_deletion_sends_only_the_google_refresh_token_and_survives_rejection(google, monkeypatch, status):
    calls = []

    async def session(service, path, token):
        assert path == '/api/v1/profile/auth/session'
        return {'id': OWNER}

    async def revoke(url, *, data):
        request = httpx.Request('POST', url, data=data)
        calls.append(parse_qs(request.content.decode()))
        return httpx.Response(status, request=request)

    with client_for(None) as client:
        connect(client, edit=True)
        state = client.app.state
        monkeypatch.setattr(state.upstream, 'read', session)
        monkeypatch.setattr(state.calendar_http, 'post', revoke)
        result = client.delete('/internal/v1/roadmaps/account', headers=H)
        assert result.status_code == 204, result.text
        assert calls == [{'token': ['synthetic-refresh']}]


@pytest.mark.parametrize('environment', ['production', 'staging', None])
def test_only_development_can_start_or_finish_google_connections(google, monkeypatch, environment):
    with client_for(None) as client:
        assert 'google' in client.get(PATH, headers=H).json()['available']
        consent = post(client, 'google', edit=False)
        body = dict(provider='google', code='synthetic', state=consent['state'])
        choices = post(client, 'discover', **body)
        body['state'] = post(client, 'google', edit=False)['state']
        if environment is None:
            monkeypatch.delenv('APP_ENV')
        else:
            monkeypatch.setenv('APP_ENV', environment)
        assert client.get(PATH, headers=H).json()['available'] == ['apple']
        selection = dict(ticket=choices['ticket'], selected=[choices['calendars'][0]['id']])
        for path, payload in [('google', {'edit': False}), ('discover', body), ('connect', selection)]:
            response = client.post(PATH + '/' + path, headers=H, json=payload)
            assert response.status_code == 503
            assert response.json()['code'] == 'calendar_unavailable'
        assert client.get(PATH, headers=H).json()['connections'] == []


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
    query, change = rows.call
    kept = query['apple.selected.id']['$not']
    assert query['apple'] == {'$exists': True} and change == {'$unset': {'apple': ''}, '$inc': {'version': 1}}
    assert kept.search('feed') and kept.search('feed0123abcd')
    assert not kept.search('https://p42-caldav.icloud.com/123/calendars/work/')


class Feeds:
    def __init__(self, shared, url):
        self.shared = shared
        self.url = url

    async def calendars(self):
        return [{'id': FEED, 'name': self.url[-4:], 'writable': False}]

    async def events(self, calendar_id, start, end, zone):
        assert calendar_id == FEED and start < NOW < end and zone == 'Asia/Singapore'
        if self.url in self.shared.failed:
            raise ICloudError()
        hour = int(self.url[-4]) + 1
        return [{'id': FEED, 'uid': self.url[-4:], 'busy': True, 'etag': '',
                 'start': NOW + timedelta(hours=hour), 'end': NOW + timedelta(hours=hour, minutes=30)}]


@pytest.fixture
def feeds(monkeypatch, provider):
    shared = SimpleNamespace(failed=set())
    monkeypatch.setattr('app.calendars.sync.ICloud', lambda url: Feeds(shared, url))
    return shared


@pytest.fixture
def account_calendars(google):
    google.listed = [{'id': 'abc', 'name': 'Study', 'writable': True},
                     {'id': 'work', 'name': 'Work', 'writable': False},
                     {'id': 'home', 'name': 'Home', 'writable': True}]

    async def calendars():
        return google.listed

    async def events(calendar_id, _start, _end, _zone):
        hour = [item['id'] for item in google.listed].index(calendar_id) + 1
        return [{'id': calendar_id, 'uid': calendar_id, 'busy': True, 'etag': 'r',
                 'start': NOW + timedelta(hours=hour), 'end': NOW + timedelta(hours=hour, minutes=30)}]

    google.calendars, google.events = calendars, events
    return google


def add_feed(client, link):
    choices = post(client, 'discover', **link)
    assert not choices['calendars'][0]['selected']
    return post(client, 'connect', ticket=choices['ticket'], selected=[choices['calendars'][0]['id']])


def connect_google(client, edit, names, destination=None):
    consent = post(client, 'google', edit=edit)
    choices = post(client, 'discover', provider='google', code='synthetic', state=consent['state'])
    assert not any(item['selected'] for item in choices['calendars'])
    return select(client, choices, names, destination)


def select(client, choices, names, destination=None):
    keys = {item['name']: item['id'] for item in choices['calendars']}
    return post(client, 'connect', ticket=choices['ticket'], selected=[keys[name] for name in names],
                destination=keys.get(destination))


def linked(status, provider='google'):
    return next(link for link in status['connections'] if link['provider'] == provider)


def ids(status, provider='google'):
    return {item['name']: item['id'] for item in linked(status, provider)['calendars']}


def test_stored_google_consent_changes_the_shared_calendars(account_calendars, monkeypatch):
    with client_for(None) as client:
        status = connect_google(client, True, ['Study'], 'Study')
        monkeypatch.setenv('APP_ENV', 'production')
        assert list(ids(status)) == ['Study']
        assert ids(status)['Study'] not in ('abc', '') and 'names' not in linked(status)
        choices = post(client, 'choices', provider='google')
        assert {item['name']: (item['selected'], item['writable'], item['destination'])
                for item in choices['calendars']} == {
            'Study': (True, True, True), 'Work': (False, False, False), 'Home': (False, True, False)}
        assert 'synthetic-refresh' not in str(choices)
        changed = select(client, choices, ['Work', 'Home'], 'Home')
        assert list(ids(changed)) == ['Work', 'Home']
        assert linked(changed)['destination'] == 'Home' and len(changed['busy']) == 2
        assert client.get(PATH, headers=H).json() == changed


def test_choices_stay_within_the_original_consent(account_calendars):
    with client_for(None) as client:
        assert client.post(PATH + '/choices', headers=H, json={'provider': 'apple'}).status_code == 422
        missing = client.post(PATH + '/choices', headers=H, json={'provider': 'google'})
        assert missing.status_code == 409 and missing.json()['code'] == 'calendar_expired'
        connect_google(client, False, ['Study'])
        assert not any(item['writable'] for item in post(client, 'choices', provider='google')['calendars'])

        records = client.app.state.calendars.records
        for destination, writable in ((None, False), ('abc', True)):
            row = records.load(OWNER)
            row['google'].pop('edit', None)
            row['google']['destination'] = destination
            records.cas(OWNER, row['version'], row)
            choices = post(client, 'choices', provider='google')
            assert choices['calendars'][0]['writable'] is writable


def test_removing_calendars_releases_their_time_and_the_last_one_disconnects(account_calendars):
    with client_for(None) as client:
        store = client.app.state.store
        row = store.load(OWNER)
        row['planner'] = {'active': plan(task('own', '18:00', origin='user'))}
        store.cas(OWNER, 0, row)
        status = connect_google(client, True, ['Study', 'Work', 'Home'], 'Study')
        keys = ids(status)
        assert len(status['busy']) == 3 and len(account_calendars.items) == 1
        records = client.app.state.calendars.records
        row = records.load(OWNER)
        del row['google']['edit']
        records.cas(OWNER, row['version'], row)

        unknown = client.post(PATH + '/remove', headers=H, json={'provider': 'google', 'calendar': 'abc'})
        assert unknown.status_code == 404
        assert client.post(PATH + '/remove', headers=H,
                           json={'provider': 'apple', 'calendar': keys['Work']}).status_code == 404

        status = post(client, 'remove', provider='google', calendar=keys['Work'])
        assert list(ids(status)) == ['Study', 'Home'] and len(status['busy']) == 2
        assert linked(status)['destination'] == 'Study'
        assert records.load(OWNER)['google']['published']

        status = post(client, 'remove', provider='google', calendar=keys['Study'])
        assert list(ids(status)) == ['Home'] and linked(status)['destination'] is None
        assert records.load(OWNER)['google']['published'] == {}
        assert len(account_calendars.items) == 1
        assert post(client, 'choices', provider='google')['calendars'][0]['writable']

        status = post(client, 'remove', provider='google', calendar=keys['Home'])
        assert status['connections'] == [] and status['busy'] == []
        assert 'google' not in records.load(OWNER)


def test_apple_links_are_added_deduplicated_and_removed_one_at_a_time(feeds):
    with client_for(None) as client:
        records = client.app.state.calendars.records
        assert len(add_feed(client, APPLE)['busy']) == 1
        status = add_feed(client, OTHER)
        assert list(ids(status, 'apple')) == ['0123', '4567'] and len(status['busy']) == 2
        repeated = add_feed(client, APPLE)
        assert repeated['connections'][0]['calendars'] == status['connections'][0]['calendars']
        assert 'synthetic-share-token' not in str(records.load(OWNER)) + str(repeated)

        feeds.failed.add(OTHER['url'].replace('webcal', 'https'))
        failed = post(client, 'sync')
        assert failed['busy'] == status['busy'] and failed['connections'][0]['error']

        keys = ids(status, 'apple')
        status = post(client, 'remove', provider='apple', calendar=keys['4567'])
        assert list(ids(status, 'apple')) == ['0123'] and len(status['busy']) == 1
        assert not status['connections'][0]['error']
        stored = unseal(OWNER, 'apple', records.load(OWNER)['apple']['credentials'])
        assert list(stored['feeds'].values()) == [APPLE['url'].replace('webcal', 'https')]

        assert post(client, 'remove', provider='apple', calendar=keys['0123'])['connections'] == []


def test_apple_link_saved_before_multiple_feeds_keeps_working(feeds):
    with client_for(None) as client:
        records = client.app.state.calendars.records
        url = APPLE['url'].replace('webcal', 'https')
        row = records.load(OWNER)
        row['apple'] = {'credentials': seal(OWNER, 'apple', {'url': url}), 'destination': None, 'published': {},
                        'selected': [{'id': FEED, 'name': '0123', 'writable': False}]}
        records.cas(OWNER, row['version'], row)

        status = post(client, 'sync')
        assert list(ids(status, 'apple')) == ['0123'] and len(status['busy']) == 1
        assert add_feed(client, APPLE)['connections'] == client.get(PATH, headers=H).json()['connections']
        assert [item['id'] for item in records.load(OWNER)['apple']['selected']] == [FEED]

        status = add_feed(client, OTHER)
        assert list(ids(status, 'apple')) == ['0123', '4567'] and len(status['busy']) == 2
        status = post(client, 'remove', provider='apple', calendar=ids(status, 'apple')['4567'])
        assert list(ids(status, 'apple')) == ['0123'] and len(status['busy']) == 1


def test_apple_calendars_are_capped_at_ten(feeds):
    with client_for(None) as client:
        links = [{**APPLE, 'url': APPLE['url'] + str(number)} for number in range(11)]
        for link in links[:10]:
            status = add_feed(client, link)
        choices = post(client, 'discover', **links[10])
        over = client.post(PATH + '/connect', headers=H, json={'ticket': choices['ticket'],
            'selected': [choices['calendars'][0]['id']]})
        assert over.status_code == 422 and over.json()['code'] == 'calendar_limit'
        assert client.get(PATH, headers=H).json()['connections'] == status['connections']
