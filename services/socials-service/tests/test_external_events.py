import asyncio
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from threading import Event

import httpx
import pytest
from elo_shared.runtime import Problem
from fastapi.testclient import TestClient
from pymongo.errors import AutoReconnect

from app.bookings import Socials
from app.external_events import catalogue
from app.external_events.catalogue import MAX_BYTES, EventCatalogue, download
from app.external_events.matching import grouped, merged, recommend
from app.external_events.providers import COMMUNITY, ENGINEERS, PROVIDERS, community_events, engineers_events
from app.main import create_app
from app.schemas import ExternalEvent
from tests.test_bookings import OTHER, OWNER, Sessions, call, ok

PATH = '/events/external'
START = '2040-01-02T16:30:00Z'
MEETUP = {
    'id': 'one', 'title': 'Cloud engineering workshop', 'startsAt': START, 'endsAt': '2040-01-02T19:00:00Z',
    'url': 'https://lu.ma/one?utm_campaign=share', 'communityName': 'Builders SG', 'venue': 'Singapore',
    'categories': ['tech', 'startups'], 'isFree': True, 'requiresApproval': True,
}
MAJOR = {
    'slug': 'two', 'name': 'Finance Expo', 'startDate': '2040-01-04', 'endDate': '2040-01-06',
    'dateStatus': 'confirmed', 'dateLabel': '4 to 6 January', 'category': 'expo', 'organizer': 'Banking SG',
    'venue': 'Example hall', 'description': 'A three-day expo.', 'officialUrl': 'https://expo.example.test',
    'url': 'https://communitygowhere.com/events/major/two', 'ticketUrl': 'https://tickets.example.test/booking',
}
ICAL = r'''BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:cloud-1
DTSTART:20400102T163000Z
DTEND:20400102T190000Z
SUMMARY:Building for the cloud
LOCATION:Office\, Singapore
DESCRIPTION:Organized by Builders SG\n\nTry Python and Structured Query
  Language.\nRSVP: https://luma.com/one\nDetails: https://example.test/1
URL:https://example.test/1
CATEGORIES:Tech
STATUS:CONFIRMED
END:VEVENT
END:VCALENDAR
'''


def feed(events=None, major=None):
    return json.dumps({'events': [MEETUP] if events is None else events,
                       'majorEvents': [MAJOR] if major is None else major}).encode()


def settings(monkeypatch):
    monkeypatch.setenv('APP_ENV', 'development')
    monkeypatch.setenv('ELO_EVENT_DISCOVERY', 'true')
    monkeypatch.setenv('ELO_EVENT_HOSTING', 'false')


def test_dev_contract_matches_full_application(monkeypatch):
    settings(monkeypatch)
    contracts = Path(__file__).resolve().parents[3] / 'contracts/api'
    baseline = json.loads((contracts / 'socials.yaml').read_text())
    extra = json.loads((contracts / 'socials-external-events.yaml').read_text())
    assert set(extra['paths']) == {f'/api/v1/socials{PATH}', f'/api/v1/socials{PATH}/{{event_id}}/saved'}
    baseline['paths'].update(extra['paths'])
    for group, entries in extra['components'].items():
        baseline['components'][group].update(entries)
    assert baseline == create_app().openapi()


@pytest.mark.parametrize(('environment', 'enabled'), [
    ('production', 'true'), ('development', None), ('development', 'false'), ('development', '1'),
    ('staging', 'true'), (None, 'true'), (None, None),
])
def test_disabled_routes_and_worker(monkeypatch, environment, enabled):
    for key, value in (('APP_ENV', environment), ('ELO_EVENT_DISCOVERY', enabled)):
        if value is None:
            monkeypatch.delenv(key, raising=False)
        else:
            monkeypatch.setenv(key, value)

    class Store:
        def ensure_indexes(self):
            pass

        def recover(self):
            pass

    app = create_app(store=Store())
    with TestClient(app) as client:
        assert not hasattr(app.state, 'events')
        assert client.get(f'/api/v1/socials{PATH}').status_code == 404
        assert client.put(f'/api/v1/socials{PATH}/one/saved', json={'saved': True}).status_code == 404
        assert all(PATH not in path for path in app.openapi()['paths'])


def test_adapters_preserve_dates_prices_unknowns_and_links():
    pending = {**MAJOR, 'slug': 'later', 'dateStatus': 'tbc', 'startDate': None,
               'endDate': None, 'dateLabel': 'June, dates TBC', 'ticketUrl': None}
    regular, online, major, tbc = community_events(feed(
        [MEETUP, {**MEETUP, 'id': 'online', 'title': '[Webinar] Design', 'isFree': False, 'venue': None}],
        [MAJOR, pending],
    )).active
    assert regular.starts_at.isoformat() == '2040-01-03T00:30:00+08:00'
    assert (regular.organiser_name, regular.requires_approval, regular.price) == ('Builders SG', True, 'free')
    assert (regular.format, regular.category) == ('in_person', 'Workshop')
    assert {'Technology', 'Startups'} <= set(regular.industries)
    assert (online.format, online.price) == ('online', 'paid')
    assert major.date_only and major.price == 'unknown'
    assert major.starts_at.isoformat() == '2040-01-04T00:00:00+08:00'
    assert major.expiry().isoformat() == '2040-01-07T00:00:00+08:00'
    assert (major.official_url, major.registration_url, major.sources[0].url) == (
        MAJOR['officialUrl'], MAJOR['ticketUrl'], MAJOR['url'],
    )
    assert tbc.starts_at is None and tbc.expiry() is None and tbc.date_label == 'June, dates TBC'


def test_icalendar_unfolds_escapes_extracts_rsvp_and_respects_local_dates():
    event, = engineers_events(ICAL.encode()).active
    assert event.organiser_name == 'Builders SG'
    assert event.registration_url == 'https://luma.com/one'
    assert event.official_url == 'https://example.test/1'
    assert event.location_label == 'Office, Singapore'
    assert event.description == 'Try Python and Structured Query Language.'
    local = ICAL.replace('DTSTART:20400102T163000Z', 'DTSTART;TZID=Asia/Singapore:20400103T003000')
    assert engineers_events(local.encode()).active[0].starts_at == event.starts_at
    day = ICAL.replace('DTSTART:20400102T163000Z', 'DTSTART;VALUE=DATE:20400103').replace(
        'DTEND:20400102T190000Z', 'DTEND;VALUE=DATE:20400104')
    all_day, = engineers_events(day.encode()).active
    assert all_day.date_only and all_day.expiry().isoformat() == '2040-01-04T00:00:00+08:00'
    cancelled = engineers_events(ICAL.replace('CONFIRMED', 'CANCELLED').encode())
    assert not cancelled.active and cancelled.cancelled == [event]


@pytest.mark.parametrize('url', [
    'javascript:alert(1)', '//elsewhere.test/', 'http://example.test', 'https://member:pass@example.test/',
    'https://127.0.0.1/a', 'https://[::1]/', 'https://localhost/x', 'https://test.local/a',
    'https://example.test\\@localhost', 'https://bad.test/a%0Ab', 'https://public.example.test:8080',
])
def test_bad_links_never_enter_storage(url):
    only, = community_events(feed([MEETUP, {**MEETUP, 'url': url}], [{**MAJOR, 'ticketUrl': url}])).active
    assert only.title == MEETUP['title']


def test_skip_unsafe_or_invalid_rows_and_reject_an_unreadable_snapshot():
    result = community_events(feed([
        {**MEETUP, 'title': '<b>Cloud &amp; AI</b>\u202e', 'description': 'x' * 9999, 'url': 'HTTPS://example.test/A'},
        {**MEETUP, 'startsAt': '9999-12-31T00:00:00Z', 'endsAt': None},
        {**MEETUP, 'status': 'cancelled'}, {**MEETUP, 'title': '[Cancelled] An expo'},
        {**MEETUP, 'endsAt': START}, {**MEETUP, 'startsAt': '2040-01-02T10:00:00'},
        {**MEETUP, 'city': 'Elsewhere'}, None,
    ], [])).active
    assert [(row.title, len(row.description)) for row in result] == [('Cloud & AI', 1600)]
    assert result[0].registration_url == 'https://example.test/A'
    assert community_events(feed([], [])).active == []
    for malformed in (b'{}', b'{"events": []}', feed([{}], [])):
        with pytest.raises(ValueError):
            community_events(malformed)


def test_detect_duplicate_urls_and_sessions_without_combining_different_dates():
    calendar, = engineers_events(ICAL.encode()).active
    records = community_events(feed([
        MEETUP, {**MEETUP, 'id': 'third', 'url': 'https://other.test/registration'},
        {**MEETUP, 'id': 'later', 'startsAt': '2040-02-12T16:30:00Z', 'endsAt': None},
    ], [])).active
    first, second = grouped([*records, calendar])
    assert len(first) == 3 and len(second) == 1
    combined = merged(first)
    assert {source.name for source in combined.sources} == {COMMUNITY, ENGINEERS}
    assert combined.description == calendar.description and combined.price == 'free'
    assert second[0].expiry().isoformat() == '2040-02-14T00:00:00+08:00'


def test_registration_query_identifiers_are_distinct_and_a_third_source_can_link_matches():
    links = community_events(feed([
        {**MEETUP, 'id': 'a', 'title': 'First', 'url': 'https://tickets.example.test/book?id=1'},
        {**MEETUP, 'id': 'b', 'title': 'Second', 'url': 'https://tickets.example.test/book?id=2'},
        {**MEETUP, 'id': 'c', 'title': 'First', 'url': 'https://tickets.example.test/book?id=2&utm_medium=ical'},
    ], [])).active
    assert len(grouped(links[:2])) == 2
    assert grouped(links) == [links]


def test_canonical_skills_match_aliases_without_substring_false_positives():
    original = community_events(feed([
        {**MEETUP, 'title': 'NoSQL', 'categories': []},
        {**MEETUP, 'title': 'Data Analyst using Structured Query Language', 'id': 'second'},
    ], [])).active
    items = [ExternalEvent(**item.model_dump(), saved=False, match_reasons=[]) for item in original]
    result = recommend(items, {'role': 'Senior Data Analyst'}, [{'name': 'SQL', 'canonical_skill_id': 'language.sql'}])
    assert result[0].id == items[1].id
    assert result[0].match_reasons == ['Matches your goal of Senior Data Analyst', 'Your Skills Profile includes SQL']
    assert not result[1].match_reasons
    assert not any(item.match_reasons for item in recommend(items, {}, None))


def suggested(goal, *listings, profile=None):
    records = [{**MEETUP, 'id': str(number), 'title': title, 'categories': []} for number, title in enumerate(listings)]
    items = [ExternalEvent(**item.model_dump(), saved=False, match_reasons=[])
             for item in community_events(feed(records, [])).active]
    return [(item.title, item.match_reasons) for item in recommend(items, goal, profile) if item.match_reasons]


def test_related_topics_match_without_the_exact_role_or_skill_name():
    goal = {'role': 'Junior Data Analyst', 'field': 'Data and analytics'}
    found = suggested(goal, 'Startup murder mystery', 'AI Agent Night', 'Kubernetes release party', 'Data Streaming Meetup')
    assert found == [
        ('Data Streaming Meetup', ['Covers data, in line with your goal of Junior Data Analyst']),
        ('AI Agent Night', ['Covers AI, related to your goal of Junior Data Analyst']),
    ]


@pytest.mark.parametrize('role,title', [
    ('Software Engineer', 'JuniorDevSG coding night for developers'),
    ('DevOps Engineer', "What's new in K8s"),
    ('Cybersecurity Analyst', 'Windows forensics workout'),
    ('UX Designer', 'Product design critique'),
    ('Marketing Executive', 'eCommerce Expo'),
    ('Accountant', 'Singapore FinTech Festival'),
    ('Nurse', 'Healthcare innovation day'),
    ('ML Scientist', 'Singapore ML meetup'),
    ('Mechanical Engineer', 'Advanced manufacturing showcase'),
])
def test_common_goals_reach_their_own_topic(role, title):
    (match, reasons), = suggested({'role': role}, 'Board games evening', title)
    assert match == title
    assert reasons[0].startswith('Covers ') and reasons[0].endswith(f'in line with your goal of {role}')


def test_topics_need_whole_words_and_a_recognised_goal():
    data = {'role': 'Data Analyst'}
    assert not suggested(data, 'Update your wardrobe', 'Maintain a garden', 'Said and done', 'Candidate drinks')
    assert not suggested({'role': 'Teacher'}, 'Data Streaming Meetup', 'AI Agent Night')
    assert not suggested({}, 'Data Streaming Meetup')
    assert not suggested({'role': 'Sales Engineer'}, 'Advanced manufacturing showcase')
    assert not suggested({'role': 'Software Engineer'}, 'Free health testing day', 'Dev Patel film night')
    assert not suggested({'role': 'Machine Learning Engineer'}, '500 ml brew class')
    assert not suggested({'role': 'DevOps Engineer'}, 'Cloud Forest yoga')
    assert not suggested({'role': 'Interior Designer'}, 'UX research meetup')


def test_topic_reasons_name_the_part_of_the_goal_that_matched():
    teacher = {'role': 'Teacher', 'field': 'Data and analytics'}
    assert suggested(teacher, 'Data Streaming Meetup') == [
        ('Data Streaming Meetup', ['Covers data, in line with your field of Data and analytics'])]
    assert suggested({'role': 'Art Director', 'field': 'Design'}, 'Figma workshop') == [
        ('Figma workshop', ['Covers design, in line with your field of Design'])]
    assert suggested({'role': 'Data Analyst', 'field': 'Logistics'}, 'AI in logistics') == [
        ('AI in logistics', ['In your field of Logistics'])]
    assert not suggested({'role': 'Graduate, Business', 'field': 'Intelligence studies'}, 'Data Streaming Meetup')


def test_a_description_counts_for_the_goal_topic_but_not_for_related_ones():
    major = [{**MAJOR, 'slug': str(number), 'name': name, 'description': description} for number, (name, description) in enumerate([
        ('Harbour gathering', 'An evening about data science.'), ('City gathering', 'An evening about AI.'), ('Data night', 'Meet others.'),
        ('Pottery', 'We use your personal data to confirm places.')])]
    items = [ExternalEvent(**item.model_dump(), saved=False, match_reasons=[]) for item in community_events(feed([], major)).active]
    assert [(item.title, item.match_reasons) for item in recommend(items, {'field': 'Data and analytics'}, None)] == [
        ('Data night', ['Covers data, in line with your field of Data and analytics']),
        ('Harbour gathering', ['Mentions data, in line with your field of Data and analytics']),
        ('City gathering', []),
        ('Pottery', []),
    ]


def test_exact_role_and_skill_matches_stay_ahead_of_topics():
    goal = {'role': 'Data Analyst', 'skills': [{'name': 'SQL', 'canonical_skill_id': 'language.sql'}]}
    sql = [{'name': 'SQL', 'canonical_skill_id': 'language.sql'}]
    found = suggested(goal, 'AI Agent Night', 'Data Streaming Meetup', 'SQL clinic', 'Data Analyst careers evening', profile=sql)
    assert [title for title, _ in found] == ['Data Analyst careers evening', 'SQL clinic', 'Data Streaming Meetup', 'AI Agent Night']


def test_network_fetch_limits_and_never_follows_provider_redirects():
    async def check():
        for response in (httpx.Response(302, headers={'location': 'https://untrusted.test/'}),
                         httpx.Response(200, content=b'x' * (MAX_BYTES + 1))):
            seen = []

            def fetch(request):
                seen.append(request.url.host)
                assert 'authorization' not in request.headers
                return response

            async with httpx.AsyncClient(transport=httpx.MockTransport(fetch), follow_redirects=True) as client:
                with pytest.raises((httpx.HTTPStatusError, ValueError)):
                    await download(client, PROVIDERS[0])
            assert seen == ['communitygowhere.com']

    asyncio.run(check())


class EventSessions(Sessions):
    def __init__(self):
        super().__init__()
        self.reads = []
        self.unavailable = {}

    async def read(self, service, path, token):
        if (service, path) == ('profile', '/api/v1/profile/auth/session'):
            return await self.account(token)
        assert token == f'Bearer {OWNER}'
        self.reads.append(path)
        if service in self.unavailable:
            raise Problem('Unavailable', self.unavailable[service], 'upstream')
        if path == '/api/v1/cv/skills':
            return {'skills': [{'canonical_skill_id': 'language.python', 'name': 'Python'}]}
        return {'goal': {'role': 'Engineer', 'field': 'Finance', 'skills': [{'name': 'Cloud'}]}}


@pytest.fixture
def event_stack(monkeypatch, socials_database):
    settings(monkeypatch)
    store = Socials(socials_database)
    upstream = EventSessions()
    app = create_app(store=store, upstream=upstream, recover=False)
    try:
        with TestClient(app) as client:
            yield client, app.state.events, upstream, socials_database
    finally:
        for name in socials_database.list_collection_names():
            socials_database[name].delete_many({})


def import_feeds(catalogue, body=None, calendar=ICAL, force=False):
    hits = []
    if force:
        catalogue.feeds.update_many({}, {'$set': {'next_attempt': datetime.now(UTC) - timedelta(minutes=2)}})

    def respond(request):
        hits.append(request.url.host)
        if request.url.host == 'communitygowhere.com':
            return httpx.Response(200, content=feed() if body is None else body)
        return httpx.Response(200, content=calendar.encode()) if calendar else httpx.Response(503)

    async def load():
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as http:
            await asyncio.gather(*(catalogue.refresh(http, p) for p in PROVIDERS))

    asyncio.run(load())
    return sorted(hits)


def test_lifespan_starts_independent_workers_and_reuses_fresh_snapshots(monkeypatch, socials_database):
    settings(monkeypatch)
    monkeypatch.setenv('ELO_EVENT_REFRESH_SECONDS', '3600')
    monkeypatch.setenv('ELO_EVENT_CACHE_SECONDS', '43200')
    done = Event()
    imports = []
    published = []
    original = EventCatalogue.refresh

    async def local_download(http, provider):
        imports.append(provider.name)
        return provider.parse(feed() if provider.name == COMMUNITY else ICAL.encode())

    async def observe(self, http, provider):
        due = await original(self, http, provider)
        published.append(provider.name)
        if len(published) == len(PROVIDERS):
            done.set()
        return due

    monkeypatch.setattr(catalogue, 'download', local_download)
    monkeypatch.setattr(EventCatalogue, 'refresh', observe)
    db = socials_database
    try:
        for _ in range(2):
            published.clear()
            done.clear()
            app = create_app(store=Socials(db), upstream=EventSessions())
            with TestClient(app) as client:
                assert done.wait(5)
                assert len(ok(call(client, 'GET', PATH))['items']) == 2
                assert not app.state.events.current(datetime.now(UTC) + timedelta(hours=13))[0]
        assert sorted(imports) == [COMMUNITY, ENGINEERS]
        intervals = {row['_id']: (row['next_attempt'] - row['refreshed_at']).total_seconds()
                     for row in db.external_event_feeds.find()}
        assert intervals == {COMMUNITY: 3600, ENGINEERS: 21600}
    finally:
        db.external_event_feeds.delete_many({})


def test_overlapping_workers_claim_one_download_per_source(event_stack):
    _, events, _, db = event_stack
    hits = []

    async def respond(request):
        hits.append(request.url.host)
        return httpx.Response(200, content=feed())

    async def run():
        other = EventCatalogue(Socials(db))
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as http:
            await asyncio.gather(events.refresh(http, PROVIDERS[0]), other.refresh(http, PROVIDERS[0]))

    asyncio.run(run())
    assert hits == ['communitygowhere.com']
    assert db.external_event_feeds.count_documents({'failed': False}) == 1


def test_refresh_cache_deduplication_stale_deadlines_and_expiry(event_stack):
    client, events, _, db = event_stack
    assert import_feeds(events) == ['communitygowhere.com', 'www.engineers.sg']
    assert import_feeds(events) == []
    initial = ok(call(client, 'GET', PATH))
    assert len(initial['items']) == 2 and len(initial['items'][0]['sources']) == 2
    assert all(source['status'] == 'ready' for source in initial['feeds'])
    tomorrow = datetime.now(UTC) + timedelta(hours=26)
    assert not events.current(tomorrow)[0]
    import_feeds(events, body=b'bad response', calendar=None, force=True)
    degraded = ok(call(client, 'GET', PATH))
    assert all(source['status'] == 'stale' for source in degraded['feeds'])
    assert degraded['items'] == initial['items']
    db.external_event_feeds.update_one({'_id': ENGINEERS}, {'$set': {'refreshed_at': datetime.now(UTC) - timedelta(days=2)}})
    assert [s['status'] for s in ok(call(client, 'GET', PATH))['feeds']] == ['stale', 'unavailable']
    expired = {**MEETUP, 'startsAt': '2020-01-01T12:30:00Z', 'endsAt': '2020-01-01T13:30:00Z'}
    import_feeds(events, body=feed([expired], []), calendar=ICAL.replace('CONFIRMED', 'CANCELLED'), force=True)
    assert ok(call(client, 'GET', PATH))['items'] == []


def test_a_cancelled_copy_hides_the_same_session_from_a_lagging_provider(event_stack):
    client, events, _, _ = event_stack
    import_feeds(events)
    original = ok(call(client, 'GET', PATH))['items'][0]
    later = {**MEETUP, 'id': 'later', 'startsAt': '2040-01-15T16:30:00Z', 'endsAt': None}
    import_feeds(events, body=feed([MEETUP, later], []), calendar=ICAL.replace('CONFIRMED', 'CANCELLED'), force=True)
    remaining, = ok(call(client, 'GET', PATH))['items']
    assert remaining['starts_at'].startswith('2040-01-16')
    url = f"{PATH}/{original['id']}/saved"
    assert call(client, 'PUT', url, body={'saved': True}).status_code == 404


@pytest.mark.parametrize('invalid', [
    {'listings.0.official_url': 'javascript:bad()'}, {'withdrawn': None}, {'refreshed_at': 'yesterday'},
])
def test_malformed_cached_source_does_not_poison_other_listings(event_stack, invalid):
    client, events, _, db = event_stack
    import_feeds(events)
    db.external_event_feeds.update_one({'_id': COMMUNITY}, {'$set': invalid})
    response = ok(call(client, 'GET', PATH))
    assert [feed['status'] for feed in response['feeds']] == ['unavailable', 'ready']
    assert [item['title'] for item in response['items']] == ['Building for the cloud']


def test_missing_refresh_deadline_repairs_only_the_damaged_source(event_stack):
    client, events, _, db = event_stack
    import_feeds(events)
    db.external_event_feeds.update_one({'_id': COMMUNITY}, {'$unset': {'next_attempt': ''}})
    assert import_feeds(events) == ['communitygowhere.com']
    assert all(source['status'] == 'ready' for source in ok(call(client, 'GET', PATH))['feeds'])


def test_authentication_restrictions_personalisation_and_partial_outage(event_stack):
    client, events, upstream, db = event_stack
    assert client.get(f'/api/v1/socials{PATH}').status_code == 401
    assert client.put(f'/api/v1/socials{PATH}/key/saved', json={'saved': True}).status_code == 401
    import_feeds(events, body=feed(major=[{**MAJOR, 'registrationCloses': '2020-01-02T00:00:00Z'}]), calendar=None)
    browse = ok(call(client, 'GET', PATH))
    assert len(browse['items']) == 2 and browse['feeds'][1]['status'] == 'unavailable'
    assert browse['items'][1]['registration_url'] is None
    assert not upstream.reads
    import_feeds(events, force=True)
    ranked = ok(call(client, 'GET', PATH + '?personalise=true'))
    assert set(upstream.reads) == {'/api/v1/career/goals/current', '/api/v1/cv/skills'}
    assert ranked['items'][0]['match_reasons'] == ['Your goal calls for Cloud', 'Your Skills Profile includes Python']
    assert not ranked['matching_limited']
    upstream.unavailable['career'] = 503
    degraded = ok(call(client, 'GET', PATH + '?personalise=true'))
    assert degraded['matching_limited']
    assert degraded['items'][0]['match_reasons'] == ['Your Skills Profile includes Python']
    upstream.unavailable['cv'] = 401
    assert call(client, 'GET', PATH + '?personalise=true').status_code == 401
    db.wallets.insert_one({'_id': OWNER, 'enabled': False})
    assert call(client, 'GET', PATH).status_code == 403


def test_bookmarks_are_idempotent_private_and_erased_even_after_disabling(event_stack, monkeypatch):
    client, events, upstream, db = event_stack
    upstream.premium.clear()
    import_feeds(events)
    event = ok(call(client, 'GET', PATH))['items'][0]
    url = f"{PATH}/{event['id']}/saved"
    assert call(client, 'PUT', f'{PATH}/unknown/saved', body={'saved': True}).status_code == 404
    assert call(client, 'PUT', url, body={'saved': 'true'}).status_code == 422
    assert call(client, 'PUT', url, body={'saved': True, 'member_id': OTHER}).status_code == 422
    for user in (OWNER, OWNER, OTHER):
        assert ok(call(client, 'PUT', url, user, {'saved': True})) == {'saved': True}
    assert db.saved_external_events.count_documents({}) == 2
    assert len(db.saved_external_events.find_one({'member_id': OWNER})['event_ids']) == 2
    for _ in range(2):
        assert ok(call(client, 'PUT', url, body={'saved': False})) == {'saved': False}
    assert not ok(call(client, 'GET', PATH))['items'][0]['saved']
    assert ok(call(client, 'GET', PATH, OTHER))['items'][0]['saved']
    monkeypatch.setenv('APP_ENV', 'production')
    with TestClient(create_app(store=Socials(db), upstream=upstream, recover=False)) as disabled:
        response = disabled.delete('/internal/v1/socials/account', headers={'Authorization': f'Bearer {OTHER}'})
        assert response.status_code == 204
    assert db.saved_external_events.count_documents({}) == 0
    assert db.external_event_feeds.count_documents({}) == 2


@pytest.mark.parametrize('lose_ack', [False, True])
def test_deletion_fence_covers_inflight_saves_and_restart(event_stack, monkeypatch, lose_ack):
    client, events, _, db = event_stack
    import_feeds(events)
    event = ok(call(client, 'GET', PATH))['items'][0]
    insert = events.saved.insert_one

    def erase_before_write(row):
        Socials(db).delete_account(OWNER)
        insert(row)
        if lose_ack:
            raise AutoReconnect('Lost acknowledgement')

    monkeypatch.setattr(events.saved, 'insert_one', erase_before_write)
    response = call(client, 'PUT', f"{PATH}/{event['id']}/saved", body={'saved': True})
    assert response.status_code == (503 if lose_ack else 409)
    EventCatalogue(Socials(db)).ensure_indexes()
    assert db.saved_external_events.count_documents({}) == 0


@pytest.mark.parametrize('erased', [False, True])
def test_periodic_recovery_resolves_interrupted_bookmark_writes(event_stack, monkeypatch, erased):
    client, events, _, db = event_stack
    import_feeds(events)
    event_id = ok(call(client, 'GET', PATH))['items'][0]['id']
    store = Socials(db)
    insert = events.saved.insert_one

    def lose_ack(row):
        if erased:
            store.delete_account(OWNER)
        insert(row)
        raise AutoReconnect('Lost acknowledgement')

    monkeypatch.setattr(events.saved, 'insert_one', lose_ack)
    response = call(client, 'PUT', f'{PATH}/{event_id}/saved', body={'saved': True})
    assert response.status_code == 503
    assert events.saved.count_documents({'publish_by': {'$exists': True}}) == 1
    store.recover()
    assert events.saved.count_documents({'publish_by': {'$exists': True}}) == 0
    assert events.saved.count_documents({'member_id': OWNER}) == (0 if erased else 1)
    if not erased:
        assert ok(call(client, 'GET', PATH))['items'][0]['saved']


def test_rescheduling_refreshes_saved_event_expiry_without_owner_activity(event_stack):
    client, events, _, db = event_stack
    import_feeds(events, calendar=None)
    event = ok(call(client, 'GET', PATH))['items'][0]
    url = f"{PATH}/{event['id']}/saved"
    for actor in (OWNER, OTHER):
        ok(call(client, 'PUT', url, actor, {'saved': True}))
    moved = {**MEETUP, 'startsAt': '2040-02-01T15:45:00Z', 'endsAt': '2040-02-01T17:30:00Z'}
    import_feeds(events, body=feed([moved]), calendar=None, force=True)
    expected = datetime.fromisoformat(moved['endsAt'])
    assert db.saved_external_events.count_documents({'expires_at': expected}) == 2
    db.saved_external_events.update_one({'member_id': OWNER}, {'$set': {'expires_at': datetime.fromisoformat(START)}})
    ok(call(client, 'PUT', url, OWNER, {'saved': True}))
    db.saved_external_events.delete_many({'expires_at': {'$lt': datetime(2040, 1, 31, tzinfo=UTC)}})
    for actor in (OWNER, OTHER):
        items = ok(call(client, 'GET', PATH, actor))['items']
        assert next(item for item in items if item['id'] == event['id'])['saved']
    assert db.saved_external_events.count_documents({}) == 2


def test_rescheduled_bookmark_survives_a_later_cache_refresh_of_the_old_duplicate(event_stack):
    client, events, _, db = event_stack
    import_feeds(events)
    event = ok(call(client, 'GET', PATH))['items'][0]
    url = f"{PATH}/{event['id']}/saved"
    ok(call(client, 'PUT', url, OWNER, {'saved': True}))
    moved = {**MEETUP, 'startsAt': '2040-02-01T15:45:00Z', 'endsAt': '2040-02-01T17:30:00Z'}
    import_feeds(events, body=feed([moved]), force=True)
    events.feeds.update_one({'_id': ENGINEERS}, {'$set': {'next_attempt': datetime.now(UTC) - timedelta(hours=1)}})
    import_feeds(events)
    assert db.saved_external_events.find_one()['expires_at'] == datetime.fromisoformat(moved['endsAt'])


def test_bookmark_follows_the_same_session_when_the_only_available_source_changes(event_stack):
    client, events, _, db = event_stack
    import_feeds(events, calendar=None)
    original = ok(call(client, 'GET', PATH))['items'][0]
    url = f"{PATH}/{original['id']}/saved"
    ok(call(client, 'PUT', url, OWNER, {'saved': True}))
    alternate_feed = ICAL.replace('20400102T190000Z', '20400102T200000Z')
    import_feeds(events, body=feed(events=[]), calendar=alternate_feed, force=True)
    alternate = ok(call(client, 'GET', PATH))['items'][0]
    assert alternate['id'] != original['id']
    assert alternate['saved']
    assert db.saved_external_events.find_one({'member_id': OWNER})['expires_at'] == datetime.fromisoformat(alternate['ends_at'])
    assert not ok(call(client, 'GET', PATH, OTHER))['items'][0]['saved']
    alternate_url = f"{PATH}/{alternate['id']}/saved"
    ok(call(client, 'PUT', alternate_url, OWNER, {'saved': True}))
    assert db.saved_external_events.count_documents({'member_id': OWNER}) == 1
    ok(call(client, 'PUT', alternate_url, OWNER, {'saved': False}))
    import_feeds(events, force=True)
    assert not ok(call(client, 'GET', PATH))['items'][0]['saved']
    assert db.saved_external_events.count_documents({'member_id': OWNER}) == 0


def test_bookmark_session_keys_keep_distinct_dates_and_undated_events_separate(event_stack):
    client, events, _, db = event_stack
    later = {**MEETUP, 'id': 'later', 'startsAt': '2040-01-09T16:30:00Z', 'endsAt': '2040-01-09T19:00:00Z'}
    pending = [{**MAJOR, 'slug': slug, 'dateStatus': 'tbc'} for slug in ('summer', 'winter')]
    import_feeds(events, body=feed(events=[MEETUP, later], major=pending), calendar=None)
    items = ok(call(client, 'GET', PATH))['items']
    assert len(items) == 4
    for index, event in enumerate(items):
        assert not ok(call(client, 'GET', PATH))['items'][index]['saved']
        ok(call(client, 'PUT', f"{PATH}/{event['id']}/saved", OWNER, {'saved': True}))
    assert all(item['saved'] for item in ok(call(client, 'GET', PATH))['items'])
    assert db.saved_external_events.count_documents({'member_id': OWNER}) == 4
