import asyncio
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from threading import Barrier
from uuid import uuid4

import httpx
import pytest
from elo_shared.runtime import Problem
from fastapi.testclient import TestClient
from pymongo.errors import AutoReconnect

from app.bookings import Socials
from app import community_events
from app.community_routes import COMMUNITY
from app.main import create_app
from app.notifications import Notifications

HOST = 'organiser'
FIRST = 'attendee-one'
SECOND = 'attendee-two'
LINK = 'https://meet.example.test/room?pin=private-synthetic'
SGT = timezone(timedelta(hours=8))


class Sessions:
    async def account(self, token):
        actor = token.removeprefix('Bearer ')
        if actor == 'expired':
            raise Problem('Expired session.', 401, 'session')
        return {
            'id': actor, 'token': token, 'name': {HOST: 'Kim', FIRST: 'Ming', SECOND: 'Asha'}.get(actor, 'Member'),
            'email_verified': actor != 'unverified', 'profile': {'onboarding_complete': actor != 'unfinished'},
            'account_type': 'premium' if actor == SECOND else 'free',
        }

    async def read(self, service, path, token):
        assert (service, path) == ('profile', '/api/v1/profile/auth/session')
        return await self.account(token)


class Notices:
    def __init__(self):
        self.sent = []

    async def send(self, notice):
        self.sent.append(notice)


@pytest.fixture
def events(socials_database, monkeypatch):
    monkeypatch.setenv('APP_ENV', 'development')
    monkeypatch.setenv('ELO_EVENT_HOSTING', 'true')
    store = Socials(socials_database)
    notices = Notices()
    app = create_app(store=store, upstream=Sessions(), operator_ids={'operator'}, notifications=notices, recover=False)
    try:
        with TestClient(app) as client:
            yield client, store, notices
    finally:
        for collection in ('community_events', 'account_erasures', 'wallets'):
            socials_database[collection].delete_many({})


def headers(actor):
    return {'Authorization': 'Bearer ' + actor}


def call(client, actor, path='', body=None, method=None):
    return client.request(method or ('POST' if body else 'GET'), COMMUNITY + path, headers=headers(actor), json=body)


def ok(response):
    assert response.status_code == 200, response.text
    assert response.headers['Cache-Control'] == 'no-store'
    return response.json()


def details(**changes):
    start = (datetime.now(SGT) + timedelta(days=4)).replace(hour=19, minute=30, second=0, microsecond=0)
    return {
        'title': 'Portfolio review', 'category': 'Workshop', 'description': 'Compare sample projects.',
        'industries': ['Design'], 'skills': ['Prototyping', 'Figma'], 'capacity': 2,
        'starts_at': start.isoformat(), 'ends_at': (start + timedelta(hours=2)).isoformat(),
        'registration_deadline': (start - timedelta(hours=1)).isoformat(),
        'format': 'online', 'meeting_url': LINK, **changes,
    }


def save(fields, version=0, publish=True):
    return {'mutation_id': str(uuid4()), 'expected_version': version, 'publish': publish, 'details': fields}


def action(event, name):
    return {'mutation_id': str(uuid4()), 'expected_version': event['version'], 'action': name}


def create(client, **changes):
    return ok(call(client, HOST, body=save(details(**changes))))


def items(client, actor, path=''):
    return ok(call(client, actor, path))['items']


def test_development_contract_is_an_exact_extension_of_the_default_contract(monkeypatch):
    contracts = Path(__file__).resolve().parents[3] / 'contracts/api'
    base = json.loads((contracts / 'socials.yaml').read_text(encoding='utf-8'))
    community = json.loads((contracts / 'socials-community.yaml').read_text(encoding='utf-8'))
    assert all(path.startswith(COMMUNITY) for path in community['paths'])
    assert community['components']['securitySchemes'] == base['components']['securitySchemes']
    base['paths'].update(community['paths'])
    base['components']['schemas'].update(community['components']['schemas'])
    monkeypatch.setenv('APP_ENV', 'development')
    monkeypatch.setenv('ELO_EVENT_HOSTING', 'true')
    monkeypatch.setenv('ELO_EVENT_DISCOVERY', 'false')
    assert create_app().openapi() == base


@pytest.mark.parametrize(('environment', 'flag'), [
    (None, None), (None, 'true'), ('development', None), ('development', 'false'),
    ('development', 'TRUE'), ('production', 'true'), ('test', 'true'),
])
def test_disabled_has_no_routes_authentication_storage_or_jobs(monkeypatch, environment, flag):
    for name, value in [('APP_ENV', environment), ('ELO_EVENT_HOSTING', flag)]:
        if value is None:
            monkeypatch.delenv(name, raising=False)
        else:
            monkeypatch.setenv(name, value)
    app = create_app(recover=False)
    assert all(not path.startswith(COMMUNITY) for path in app.openapi()['paths'])
    with TestClient(app) as client:
        for path in ('', '/calendar', '/going', '/hosting', '/id', '/id/attendees'):
            assert client.get(COMMUNITY + path).status_code == 404
        for method, path in [('POST', ''), ('PUT', '/id'), ('DELETE', '/id'), ('POST', '/id/status'), ('POST', '/id/registration')]:
            assert client.request(method, COMMUNITY + path, json={}).status_code == 404


def test_no_index_or_recovery_when_disabled_and_erasure_still_works(events, monkeypatch):
    client, store, _ = events
    create(client)
    monkeypatch.setenv('APP_ENV', 'production')
    monkeypatch.setattr(store.community_events, 'ensure_indexes', lambda: pytest.fail('created event indexes'))
    monkeypatch.setattr(store.community_events, 'recover', lambda: pytest.fail('ran event recovery'))
    store.ensure_indexes()
    store.recover()
    store.delete_account(HOST)
    assert store.community_events.records.count_documents({}) == 0


def test_verification_onboarding_and_account_holds_apply_to_both_plans(events):
    client, store, notices = events
    assert client.get(COMMUNITY).status_code == 401
    for actor, code in [('expired', 401), ('unverified', 403), ('unfinished', 403)]:
        assert call(client, actor, body=save(details())).status_code == code
        assert call(client, actor, '/calendar').status_code == code
    for actor in (HOST, SECOND):
        event = ok(call(client, actor, body=save(details())))
        path = '/' + event['id']
        for enabled in (False, True):
            ok(client.put(f'/api/v1/socials/operator/members/{actor}/access', headers=headers('operator'),
                          json={'enabled': enabled, 'mutation_id': str(uuid4())}))
            if not enabled:
                for url in ('', '/calendar', '/going', '/hosting', path, path + '/attendees'):
                    assert call(client, actor, url).status_code == 403
                assert call(client, actor, body=save(details())).status_code == 403
                assert call(client, actor, path + '/status', action(event, 'cancel')).status_code == 403
                assert call(client, FIRST, path + '/registration', action(event, 'register')).status_code == 404
                assert event['id'] not in [entry['id'] for entry in items(client, FIRST)]
        assert ok(call(client, actor, path))['viewer'] == 'organiser'
    assert store.community_events.records.count_documents({}) == 2
    assert notices.sent == []


def test_private_draft_save_publish_restart_and_exact_discovery_shape(events, socials_database):
    client, _, notices = events
    draft_command = save({'title': 'Portfolio review'}, publish=False)
    draft = ok(call(client, HOST, body=draft_command))
    path = '/' + draft['id']
    assert draft['status'] == 'draft'
    assert ok(call(client, HOST, body=draft_command)) == draft
    assert call(client, HOST, body={**draft_command, 'details': {'title': 'Conflicting retry'}}).status_code == 409
    assert call(client, FIRST, path).status_code == 404
    assert call(client, FIRST, path + '/registration', action(draft, 'register')).status_code == 404
    assert items(client, HOST, '/calendar') == items(client, FIRST) == []
    assert call(client, HOST, path + '/status', action(draft, 'publish')).status_code == 422
    edit = save(details(), draft['version'], publish=False)
    edited = ok(call(client, HOST, path, edit, 'PUT'))
    assert edited['status'] == 'draft' and edited['meeting_url'] == LINK
    assert ok(call(client, HOST, path, edit, 'PUT')) == edited
    assert call(client, FIRST, path, edit, 'PUT').status_code == 404
    assert call(client, HOST, path + '/status', action(draft, 'publish')).status_code == 409
    publish = action(edited, 'publish')
    event = ok(call(client, HOST, path + '/status', publish))
    assert ok(call(client, HOST, path + '/status', publish)) == event
    assert event['registration_open'] and event['status'] == 'published'
    assert event['starts_at'].endswith('T11:30:00Z')
    assert items(client, HOST, '/hosting')[0]['meeting_url'] is None
    with TestClient(create_app(store=Socials(socials_database), upstream=Sessions(), recover=False)) as restarted:
        assert ok(call(restarted, HOST, path)) == event
        public = ok(call(restarted, FIRST, path))
        assert public['meeting_url'] is None and public['viewer'] == 'visitor'
        assert items(restarted, FIRST) == [{
            **{key: event[key] for key in ('id', 'title', 'description', 'starts_at', 'ends_at', 'organiser_name',
                                           'format', 'capacity', 'remaining_seats')},
            'location_label': 'Online', 'category': 'Workshop', 'industries': ['Design'],
            'skills': ['Prototyping', 'Figma'],
        }]
    assert notices.sent == []


def test_registration_privacy_withdrawal_notification_and_calendar(events):
    client, store, notices = events
    event = create(client)
    path = '/' + event['id']
    registration = path + '/registration'
    command = action(event, 'register')
    assert call(client, HOST, registration, command).status_code == 403
    signed = ok(call(client, FIRST, registration, command))
    assert signed['remaining_seats'] == 1 and signed['viewer'] == 'attendee' and signed['meeting_url'] == LINK
    assert ok(call(client, FIRST, registration, command)) == signed
    assert call(client, FIRST, registration, action(signed, 'register')).json()['code'] == 'already_registered'
    assert call(client, FIRST, registration, {**command, 'action': 'withdraw'}).json()['code'] == 'mutation_reused'
    assert call(client, SECOND, registration, action(signed, 'withdraw')).status_code == 409
    for actor in (FIRST, SECOND):
        assert call(client, actor, path + '/attendees').status_code == 404
        assert call(client, actor, path, save(details(), signed['version']), 'PUT').status_code == 404
        for name in ('close', 'cancel'):
            assert call(client, actor, path + '/status', action(signed, name)).status_code == 404
    attendee, = items(client, HOST, path + '/attendees')
    assert set(attendee) == {'name', 'registered_at'} and attendee['name'] == 'Ming'
    for actor, expected in ((HOST, 'organiser'), (FIRST, 'attendee')):
        assert items(client, actor, '/calendar') == [{
            'id': event['id'], 'title': event['title'], 'starts_at': event['starts_at'],
            'ends_at': event['ends_at'], 'role': expected,
        }]
    assert items(client, SECOND, '/calendar') == items(client, SECOND, '/going') == []
    assert items(client, FIRST, '/going')[0]['meeting_url'] is None
    visitor = call(client, SECOND, path)
    assert all(secret not in visitor.text for secret in (LINK, FIRST, 'Ming', 'registered_at'))
    assert len(notices.sent) == 2 and {notice['account_id'] for notice in notices.sent} == {FIRST, HOST}
    assert all(item['link'] == '/events/community' + path and item['section'] == 'network' for item in notices.sent)
    assert LINK not in json.dumps(notices.sent)
    assert all('Ming' not in item['body'] for item in notices.sent)
    withdrawal = action(signed, 'withdraw')
    left = ok(call(client, FIRST, registration, withdrawal))
    assert ok(call(client, FIRST, registration, withdrawal)) == left
    assert left['viewer'] == 'visitor' and left['remaining_seats'] == 2 and left['meeting_url'] is None
    assert ok(call(client, FIRST, registration, command))['viewer'] == 'visitor'
    assert items(client, FIRST, '/going') == items(client, FIRST, '/calendar') == []
    assert items(client, HOST, path + '/attendees') == []
    assert store.community_events.records.find_one({'_id': event['id']})['attendees'] == []
    assert len(notices.sent) == 4


def test_concurrent_final_seat_has_one_winner_and_one_confirmation(events, monkeypatch):
    client, store, notices = events
    event = create(client, capacity=1)
    path = '/' + event['id'] + '/registration'
    collection = store.community_events.records
    replace = collection.replace_one
    barrier = Barrier(2, timeout=10)

    def simultaneous(*args, **kwargs):
        barrier.wait()
        return replace(*args, **kwargs)

    monkeypatch.setattr(collection, 'replace_one', simultaneous)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda actor: call(client, actor, path, action(event, 'register')), [FIRST, SECOND]))
    assert sorted(result.status_code for result in results) == [200, 409]
    winner, loser = (FIRST, SECOND) if results[0].status_code == 200 else (SECOND, FIRST)
    row = collection.find_one({'_id': event['id']})
    assert [person['account_id'] for person in row['attendees']] == [winner]
    assert {notice['account_id'] for notice in notices.sent} == {winner, HOST} and len(notices.sent) == 2
    latest = ok(call(client, loser, '/' + event['id']))
    assert latest['meeting_url'] is None and latest['remaining_seats'] == 0 and not latest['registration_open']
    assert call(client, loser, path, action(latest, 'register')).json()['code'] == 'event_full'
    assert items(client, loser, '/calendar') == []


def test_simultaneous_retries_create_one_registration_and_one_pair_of_notices(events, monkeypatch):
    client, store, notices = events
    event = create(client, capacity=1)
    path = '/' + event['id'] + '/registration'
    command = action(event, 'register')
    records = store.community_events.records
    replace = records.replace_one
    barrier = Barrier(2, timeout=10)

    def simultaneous(*args, **kwargs):
        barrier.wait()
        return replace(*args, **kwargs)

    monkeypatch.setattr(records, 'replace_one', simultaneous)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda actor: ok(call(client, actor, path, command)), [FIRST, FIRST]))
    assert results[0] == results[1]
    assert results[0]['remaining_seats'] == 0 and results[0]['viewer'] == 'attendee'
    assert len(records.find_one({'_id': event['id']})['attendees']) == 1
    assert [notice['account_id'] for notice in notices.sent] == [FIRST, HOST]


def test_an_edit_cannot_reopen_registration_when_the_deadline_passes_during_a_write(events, monkeypatch):
    client, store, _ = events
    event = create(client)
    path = '/' + event['id']
    deadline = datetime.now(UTC) - timedelta(minutes=1)
    store.community_events.records.update_one({'_id': event['id']}, {'$set': {'registration_deadline': deadline}})

    class BeforeDeadline(datetime):
        @classmethod
        def now(cls, tz):
            return (deadline - timedelta(minutes=1)).astimezone(tz)

    edit = save(details(title='Later start'), event['version'])
    with monkeypatch.context() as patch:
        patch.setattr('app.community_events.datetime', BeforeDeadline)
        assert call(client, HOST, path, edit, 'PUT').status_code == 409
    assert ok(call(client, FIRST, path))['title'] == event['title']
    updated = ok(call(client, HOST, path, edit, 'PUT'))
    assert updated['status'] == 'closed' and not updated['registration_open']
    assert items(client, FIRST) == []
    assert call(client, FIRST, path + '/registration', action(updated, 'register')).status_code == 409


def test_confirmed_limit_edits_closing_cancellation_and_delivery(events):
    client, _, notices = events
    event = create(client, capacity=3)
    path = '/' + event['id']
    registration = path + '/registration'
    first = ok(call(client, FIRST, registration, action(event, 'register')))
    second = ok(call(client, SECOND, registration, action(first, 'register')))
    assert call(client, HOST, path, save(details(capacity=1), second['version']), 'PUT').json()['code'] == 'event_capacity'
    change = save(details(title='Portfolio clinic', format='in_person', meeting_url=None, venue='Studio 3'), second['version'])
    modified = ok(call(client, HOST, path, change, 'PUT'))
    assert modified['meeting_url'] is None and modified['remaining_seats'] == 0
    assert items(client, FIRST)[0]['location_label'] == 'Studio 3'
    assert ok(call(client, HOST, path, change, 'PUT')) == modified
    assert [n['title'] for n in notices.sent[-2:]] == ['Event details changed'] * 2
    assert {n['account_id'] for n in notices.sent[-2:]} == {FIRST, SECOND}
    closed = ok(call(client, HOST, path + '/status', action(modified, 'close')))
    assert closed['status'] == 'closed' and items(client, FIRST) == []
    left = ok(call(client, FIRST, registration, action(closed, 'withdraw')))
    assert left['remaining_seats'] == 1 and not left['registration_open']
    assert call(client, FIRST, registration, action(left, 'register')).json()['code'] == 'registration_closed'
    assert items(client, SECOND, '/calendar')[0]['title'] == 'Portfolio clinic'
    cancel = action(left, 'cancel')
    cancelled = ok(call(client, HOST, path + '/status', cancel))
    assert ok(call(client, HOST, path + '/status', cancel)) == cancelled
    assert cancelled['status'] == 'cancelled'
    assert items(client, SECOND, '/going')[0]['status'] == 'cancelled'
    assert items(client, SECOND, '/calendar') == items(client, HOST, '/calendar') == []
    assert call(client, FIRST, registration, action(cancelled, 'register')).status_code == 409
    assert call(client, HOST, path, save(details(), cancelled['version']), 'PUT').status_code == 409
    assert [n['account_id'] for n in notices.sent if n['title'] == 'Event cancelled'] == [SECOND]


def test_deadline_and_completion_do_not_require_a_job(events):
    client, store, _ = events
    event = create(client)
    path = '/' + event['id']
    signed = ok(call(client, FIRST, path + '/registration', action(event, 'register')))
    now = datetime.now(UTC)
    collection = store.community_events.records
    collection.update_one({'_id': event['id']}, {'$set': {'registration_deadline': now - timedelta(hours=3)}})
    assert ok(call(client, SECOND, path))['status'] == 'closed'
    assert items(client, SECOND) == []
    assert call(client, SECOND, path + '/registration', action(signed, 'register')).json()['code'] == 'registration_closed'
    collection.update_one({'_id': event['id']}, {'$set': {
        'starts_at': now - timedelta(hours=2), 'ends_at': now - timedelta(hours=1),
    }})
    assert items(client, HOST, '/hosting')[0]['status'] == items(client, FIRST, '/going')[0]['status'] == 'completed'
    assert call(client, FIRST, path + '/registration', action(signed, 'withdraw')).status_code == 409
    assert call(client, HOST, path + '/status', action(signed, 'cancel')).status_code == 409


def test_invalid_or_untrusted_fields_do_not_persist(events):
    client, store, notices = events
    now = datetime.now(UTC)
    for change in (
        {'ends_at': (now + timedelta(days=365)).isoformat()},
        {'title': ' '}, {'description': ''}, {'category': None}, {'capacity': 0}, {'capacity': True},
        {'capacity': 1001}, {'capacity': 1.5}, {'starts_at': '2030-04-01T12:00'}, {'starts_at': 123456789},
        {'ends_at': details()['starts_at']}, {'registration_deadline': details()['ends_at']},
        {'registration_deadline': now.isoformat()}, {'venue': 'Studio 3'}, {'format': 'in_person'},
        {'skills': ['Figma', 'FIGMA']}, {'industries': ['A' * 61]}, {'title': LINK}, {'description': LINK},
        {'meeting_url': None}, {'meeting_url': 'javascript:alert(1)'}, {'meeting_url': 'http://example.test'},
        {'meeting_url': 'https://name:pass@example.test'}, {'meeting_url': 'https://example.test:bad'},
        {'meeting_url': 'https://%/room'}, {'meeting_url': 'https:///missing-host'}, {'meeting_url': 'https://@example.test/'},
        {'organiser_id': FIRST}, {'amount': 100}, {'recurring': True},
    ):
        response = call(client, HOST, body=save(details(**change)))
        assert response.status_code == 422, (change, response.text)
        assert LINK not in response.text
    assert store.community_events.records.count_documents({}) == 0 and notices.sent == []


def test_erasure_removes_hosted_events_memberships_and_receipts(events):
    client, store, _ = events
    event = create(client)
    path = '/' + event['id']
    signed = ok(call(client, FIRST, path + '/registration', action(event, 'register')))
    ok(call(client, SECOND, path + '/registration', action(signed, 'register')))
    ok(call(client, FIRST, body=save(details())))
    for actor in (FIRST, FIRST):
        assert client.delete('/internal/v1/socials/account', headers=headers(actor)).status_code == 204
    records = store.community_events.records
    remaining, = records.find()
    assert FIRST not in str(remaining) and 'Ming' not in str(remaining)
    assert ok(call(client, HOST, path))['remaining_seats'] == 1
    assert items(client, HOST, path + '/attendees')[0]['name'] == 'Asha'
    assert client.delete('/internal/v1/socials/account', headers=headers(HOST)).status_code == 204
    assert records.count_documents({}) == 0
    assert items(client, SECOND, '/going') == items(client, SECOND, '/calendar') == []


@pytest.mark.parametrize('operation', ['create', 'register'])
@pytest.mark.parametrize('deleted', [True, False])
def test_lost_write_acknowledgement_recovery_and_erasure_fence(events, socials_database, monkeypatch, operation, deleted):
    client, store, _ = events
    collection = store.community_events.records
    if operation == 'register':
        event = create(client)
        actor, path, command = FIRST, '/' + event['id'] + '/registration', action(event, 'register')
        method = 'replace_one'
    else:
        actor, path, command = HOST, '', save(details())
        method = 'insert_one'
    write = getattr(collection, method)

    def lose_ack(*args, **kwargs):
        if deleted:
            store.delete_account(actor)
        write(*args, **kwargs)
        raise AutoReconnect('Acknowledgement lost')

    with monkeypatch.context() as patch:
        patch.setattr(collection, method, lose_ack)
        assert call(client, actor, path, command).status_code == 503
    restarted = Socials(socials_database)
    restarted.recover()
    restarted.recover()
    if deleted:
        assert actor not in str(list(collection.find()))
        assert items(client, SECOND)[0]['remaining_seats'] == 2 if operation == 'register' else items(client, SECOND) == []
    else:
        replay = ok(call(client, actor, path, command))
        assert replay['meeting_url'] == LINK
        assert collection.count_documents({}) == 1
        assert len(collection.find_one()['attendees']) == int(operation == 'register')


def test_unavailable_notification_service_does_not_change_registration(events):
    client, _, _ = events
    event = create(client)
    attempts = []

    def unavailable(request):
        assert request.headers['X-Notification-Token'] == 'synthetic-token'
        attempts.append(json.loads(request.content))
        raise httpx.ConnectTimeout('Synthetic outage')

    client.app.state.notifications = Notifications(httpx.AsyncClient(transport=httpx.MockTransport(unavailable)),
                                                   token='synthetic-token')
    path = '/' + event['id']
    signed = ok(call(client, FIRST, path + '/registration', action(event, 'register')))
    assert signed['viewer'] == 'attendee' and len(attempts) == 2
    assert ok(call(client, FIRST, path)) == signed


def test_creation_rate_limit_is_per_organiser_and_retries_keep_the_original_event(events, monkeypatch):
    client, _, _ = events
    monkeypatch.setattr(community_events, 'DAILY_CREATIONS', 2)
    command = save(details())
    first = ok(call(client, HOST, body=command))
    with ThreadPoolExecutor(max_workers=2) as pool:
        requests = [pool.submit(call, client, HOST, body=save({'title': title}, publish=False))
                    for title in ('Draft A', 'Draft B')]
        responses = [request.result() for request in requests]
    assert sorted(response.status_code for response in responses) == [200, 429]
    assert len(items(client, HOST, '/hosting')) == 2
    assert ok(call(client, HOST, body=command)) == first
    assert ok(call(client, SECOND, body=save(details())))['viewer'] == 'organiser'


def test_event_pages_include_all_equal_time_events_without_exposing_drafts_or_private_fields(events, monkeypatch):
    client, _, _ = events
    monkeypatch.setattr(community_events, 'PAGE_SIZE', 2)
    ids = set()
    for i in range(5):
        event = create(client, title=f'Session {i}')
        ids.add(event['id'])
        ok(call(client, FIRST, f"/{event['id']}/registration", action(event, 'register')))
    draft = ok(call(client, HOST, body=save({'title': 'Private draft'}, publish=False)))
    for path, actor in [('', SECOND), ('/going', FIRST), ('/hosting', HOST), ('/calendar', FIRST)]:
        seen, after = [], None
        for _ in range(3):
            page = ok(call(client, actor, path + ('?after=' + after if after else '')))
            assert LINK not in str(page) and 'attendees' not in str(page)
            assert 1 <= len(page['items']) <= 2
            seen.extend(item['id'] for item in page['items'])
            after = page.get('next_after')
        expected = ids | {draft['id']} if actor == HOST else ids
        assert after is None and set(seen) == expected and len(seen) == len(expected)
    assert call(client, FIRST, '?after=bad').status_code == 422


def test_non_material_changes_do_not_notify_and_cancellation_fan_out_is_bounded(events):
    client, _, notices = events
    event = create(client, capacity=15)
    path = '/' + event['id']
    for i in range(12):
        event = ok(call(client, f'member-{i}', path + '/registration', action(event, 'register')))
    notices.sent.clear()
    edit = save(details(capacity=16, industries=['Finance'], skills=['Writing']), event['version'])
    event = ok(call(client, HOST, path, edit, 'PUT'))
    assert notices.sent == []
    peak = inflight = 0

    async def delayed(notice):
        nonlocal peak, inflight
        inflight += 1
        peak = max(peak, inflight)
        await asyncio.sleep(0.01)
        notices.sent.append(notice)
        inflight -= 1

    notices.send = delayed
    ok(call(client, HOST, path + '/status', action(event, 'cancel')))
    assert 1 < peak <= 8
    assert {item['account_id'] for item in notices.sent} == {f'member-{i}' for i in range(12)}


def test_host_edits_and_open_seats_survive_unrelated_signup_changes(events):
    client, store, notices = events
    original = create(client, capacity=3)
    path = '/' + original['id']
    register = path + '/registration'
    first = ok(call(client, FIRST, register, action(original, 'register')))
    ok(call(client, SECOND, register, action(original, 'register')))
    assert call(client, HOST, path, save(details(capacity=1), original['version']), 'PUT').json()['code'] == 'event_capacity'
    edit = save(details(description='Updated by the host', capacity=4), original['version'])
    updated = ok(call(client, HOST, path, edit, 'PUT'))
    assert updated['description'] == 'Updated by the host' and updated['remaining_seats'] == 2
    assert len(items(client, HOST, path + '/attendees')) == 2
    assert len([n for n in notices.sent if n['title'] == 'Event details changed']) == 2
    assert ok(call(client, HOST, path, edit, 'PUT')) == updated
    assert call(client, HOST, path, save(details(), original['version']), 'PUT').status_code == 409
    assert call(client, 'third', register, action(first, 'register')).status_code == 409
    assert call(client, FIRST, register, action(first, 'withdraw')).status_code == 409
    left = ok(call(client, FIRST, register, action(updated, 'withdraw')))
    assert call(client, FIRST, register, action(updated, 'register')).status_code == 409
    assert store.community_events.records.find_one({'_id': original['id']})['version'] == left['version']


@pytest.mark.parametrize('operation', ['delete', 'pause'])
def test_unavailable_host_alerts_current_attendees_once_without_private_data(events, operation):
    client, _, notices = events
    event = create(client)
    path = '/' + event['id']
    ok(call(client, FIRST, path + '/registration', action(event, 'register')))
    ok(call(client, HOST, body=save({'title': 'Private draft'}, publish=False)))
    notices.sent.clear()
    endpoint = f'/api/v1/socials/operator/members/{HOST}/access'
    for _ in range(2):
        if operation == 'delete':
            assert client.delete('/internal/v1/socials/account', headers=headers(HOST)).status_code == 204
        else:
            ok(client.put(endpoint, headers=headers('operator'), json={'enabled': False, 'mutation_id': str(uuid4())}))
    assert not items(client, FIRST, '/going')
    notice, = notices.sent
    assert notice['title'] == ('Event cancelled' if operation == 'delete' else 'Event temporarily unavailable')
    assert notice['account_id'] == FIRST and notice['link'] == '/events/going'
    assert LINK not in json.dumps(notice) and 'Kim' not in json.dumps(notice)
    if operation == 'pause':
        ok(client.put(endpoint, headers=headers('operator'), json={'enabled': True, 'mutation_id': str(uuid4())}))
        assert items(client, FIRST, '/going')[0]['id'] == event['id']
        assert notices.sent[-1]['title'] == 'Event available again'


def test_discard_only_the_owners_unchanged_draft_and_preserve_the_creation_limit(events, monkeypatch):
    client, store, notices = events
    monkeypatch.setattr(community_events, 'DAILY_CREATIONS', 2)
    command = save(details(), publish=False)
    draft = ok(call(client, HOST, body=command))
    published = create(client)
    path = '/' + draft['id']
    assert call(client, HOST, path, method='DELETE').status_code == 422
    delete = path + '?expected_version=1'
    assert call(client, FIRST, delete, method='DELETE').status_code == 404
    assert call(client, HOST, '/' + published['id'] + '?expected_version=1', method='DELETE').status_code == 409
    updated = ok(call(client, HOST, path, save(details(), draft['version'], publish=False), 'PUT'))
    assert call(client, HOST, delete, method='DELETE').status_code == 409
    assert ok(call(client, HOST, path)) == updated
    for _ in range(2):
        assert call(client, HOST, path + '?expected_version=2', method='DELETE').status_code == 204
    assert call(client, HOST, path).status_code == 404
    assert [row['id'] for row in items(client, HOST, '/hosting')] == [published['id']]
    assert call(client, HOST, body=command).status_code == 409
    assert call(client, HOST, body=save(details())).status_code == 429
    record = store.community_events.records.find_one({'_id': draft['id']})
    assert not {'title', 'description', 'meeting_url', 'organiser_name', 'create_payload'}.intersection(record)
    assert record['discarded_until'] > datetime.now(UTC)
    assert not notices.sent
    store.delete_account(HOST)
    assert store.community_events.records.count_documents({}) == 0


def test_community_recommendations_match_interests_only_on_request_with_both_flags(events, monkeypatch):
    client, store, _ = events
    event = create(client, title='Design practice', skills=['Figma'])
    create(client, title='General session', skills=['Listening'])
    reads = []

    async def read(service, path, token):
        reads.append((service, token))
        if service == 'career':
            return {'goal': {'role': 'Consultant', 'skills': [{'name': 'Figma'}]}}
        assert service == 'cv'
        return {'skills': [{'name': 'Figma'}]}

    monkeypatch.setattr(client.app.state.upstream, 'read', read)
    monkeypatch.setenv('ELO_EVENT_DISCOVERY', 'false')
    assert len(items(client, FIRST, '?personalise=true')) == 2
    assert not reads
    monkeypatch.setenv('ELO_EVENT_DISCOVERY', 'true')
    with TestClient(create_app(store=store, upstream=client.app.state.upstream, recover=False)) as both:
        assert all('match_reasons' not in row for row in items(both, FIRST))
        assert not reads
        recommended = ok(call(both, FIRST, '?personalise=true'))
    assert not recommended['matching_limited']
    first, second = recommended['items']
    assert first['id'] == event['id'] and first['match_score'] == 5
    assert first['match_reasons'] == ['Your goal calls for Figma', 'Your Skills Profile includes Figma']
    assert second['match_score'] == 0 and not second['match_reasons']
    assert set(reads) == {('career', 'Bearer ' + FIRST), ('cv', 'Bearer ' + FIRST)}
    assert not store.community_events.records.count_documents({'match_reasons': {'$exists': True}})
    assert LINK not in json.dumps(recommended)


def test_a_save_authorised_before_discard_cannot_bring_a_private_draft_back(events, monkeypatch):
    client, store, _ = events
    draft = ok(call(client, HOST, body=save(details(), publish=False)))
    records = store.community_events.records
    original = records.replace_one

    def discard_before_save(query, document):
        monkeypatch.setattr(records, 'replace_one', original)
        store.community_events.discard(HOST, draft['id'], draft['version'])
        return original(query, document)

    monkeypatch.setattr(records, 'replace_one', discard_before_save)
    edit = save(details(title='Late edit'), draft['version'], publish=False)
    assert call(client, HOST, '/' + draft['id'], edit, 'PUT').status_code == 404
    assert not items(client, HOST, '/hosting')
    assert 'meeting_url' not in records.find_one({'_id': draft['id']})
