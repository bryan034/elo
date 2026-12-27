import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier
from uuid import uuid4

import pytest
from elo_shared.runtime import Problem
from fastapi.testclient import TestClient
from pymongo.errors import AutoReconnect

from app.bookings import Socials
from app.main import create_app, recovery

PREFIX = '/api/v1/socials'
EXPERT = 'expert-id'
OWNER = 'member-id'
OTHER = 'other-id'
OPERATOR = 'operator-id'
DIRECTORY_ID = 'developer'


class Sessions:
    goal_available = True

    def __init__(self):
        self.premium = {OWNER, OTHER, OPERATOR}
        self.goal = {'role': 'Developer', 'field': 'Technology'}
        self.unverified = set()

    async def account(self, token):
        account_id = token.removeprefix('Bearer ')
        names = {OWNER: 'Lee', OTHER: 'Tan', EXPERT: 'Rao', OPERATOR: 'Ng'}
        if account_id not in names:
            raise Problem('You’ve been signed out. Sign in again to continue.', 401, 'session')
        return {'id': account_id, 'name': names[account_id], 'token': token,
                'email': f'{account_id}@example.test', 'email_verified': account_id not in self.unverified,
                'account_type': 'premium' if account_id in self.premium else 'free'}

    async def read(self, service, path, token):
        assert (service, path) == ('career', '/api/v1/career/goals/current')
        if not self.goal_available:
            raise Problem('Career is unavailable.', 503, 'upstream')
        return {'goal': self.goal}


@pytest.fixture
def stack(socials_database, monkeypatch):
    monkeypatch.setenv('SOCIALS_REVIEWER_EMAILS', ' , Operator-ID@EXAMPLE.test,reviewer@example.test, ')
    store = Socials(socials_database)
    upstream = Sessions()
    app = create_app(store=store, upstream=upstream, operator_ids={OPERATOR}, recover=False)
    try:
        with TestClient(app) as client:
            yield client, store, socials_database, upstream
    finally:
        for collection in socials_database.list_collection_names():
            socials_database[collection].delete_many({})


def call(client, method, path, actor=OWNER, body=None):
    options = {'headers': {'Authorization': f'Bearer {actor}'}}
    if body is not None:
        options['json'] = body
    return client.request(method, PREFIX + path, **options)


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def key():
    return str(uuid4())


def set_access(client, actor=OWNER, *, enabled=True, mutation_id=None):
    return ok(call(client, 'PUT', f'/operator/members/{actor}/access', OPERATOR, {
        'mutation_id': mutation_id or key(), 'enabled': enabled,
    }))


def expert(client, expert_id=DIRECTORY_ID, account_id=EXPERT):
    return ok(call(client, 'PUT', f'/operator/experts/{expert_id}', OPERATOR, {
        'account_id': account_id, 'name': 'Rao', 'role': 'Software Engineer', 'field': 'Engineering',
        'organisation': 'Example Studio', 'linkedin_url': 'https://www.linkedin.com/in/synthetic',
        'aliases': ['Developer'],
    }))


def slot_body(hour=3, *, offset=0, mutation_id=None, durations=(30, 60)):
    future = (datetime.now(UTC) + timedelta(days=2)).replace(hour=hour, minute=0, second=0, microsecond=0)
    return {'mutation_id': mutation_id or key(), 'starts_at': (future + timedelta(minutes=offset)).isoformat(),
            'durations': list(durations)}


def slot(client, **options):
    return ok(call(client, 'POST', f'/operator/experts/{DIRECTORY_ID}/slots', OPERATOR, slot_body(**options)))


def request_body(offer, duration=30):
    return {'mutation_id': key(), 'expert_id': DIRECTORY_ID, 'slot_id': offer['id'], 'slot_version': offer['version'],
            'duration_minutes': duration, 'question': 'How do you collaborate on projects?', 'adult_attested': True}


def decide(client, booking, decision, body=None):
    return call(client, 'POST', f'/bookings/{booking["id"]}/decision', EXPERT, body or {
        'mutation_id': key(), 'expected_version': booking['version'], 'decision': decision,
        **({'meeting_url': 'https://meet.example.com/synthetic'} if decision == 'accept' else {}),
    })


def workspace(client, actor=OWNER):
    return ok(call(client, 'GET', '/workspace', actor))


def test_member_and_expert_flow_privacy_and_reports(stack):
    client, _, _, upstream = stack
    expert(client)
    offer = slot(client)
    upstream.premium.remove(OWNER)
    assert workspace(client) == {'operator': False, 'saved_expert_ids': [], 'connections': [], 'incoming': [],
                                 'access': 'locked', 'experts': [], 'recommendation': None,
                                 'members': [], 'saved_members': [], 'connected_members': [], 'goal_company': None,
                                 'goal_role': None, 'goal_available': False, 'recommendations': [],
                                 'bookings': [], 'expert_inbox': False, 'expert_application_status': 'none'}
    assert call(client, 'GET', f'/experts/{DIRECTORY_ID}/slots').status_code == 402
    assert call(client, 'GET', '/operator/reports').status_code == 403
    assert call(client, 'GET', '/expert/requests').status_code == 403
    assert call(client, 'POST', '/bookings', body=request_body(offer)).status_code == 402
    access_id = key()
    for _ in range(2):
        assert set_access(client, mutation_id=access_id) == {'access': 'enabled'}
    assert call(client, 'PUT', f'/operator/members/{OWNER}/access', OPERATOR, {
        'mutation_id': key(), 'enabled': True, 'credits': 1,
    }).status_code == 422
    assert workspace(client)['experts'] == []
    assert call(client, 'POST', '/bookings', body=request_body(offer)).json()['code'] == 'premium_required'
    upstream.premium.add(OWNER)
    assert workspace(client)['recommendation'] == {'expert_id': DIRECTORY_ID, 'role': 'Developer', 'matched_skills': []}
    upstream.goal_available = False
    current = workspace(client)
    assert current['recommendation'] is None
    assert current['experts'][0]['open_slots'] == 1
    assert ok(call(client, 'GET', f'/experts/{DIRECTORY_ID}/slots')) == [offer]

    command = request_body(offer, duration=60)
    booking = ok(call(client, 'POST', '/bookings', body=command))
    assert booking['status'] == 'requested' and 'credits' not in booking
    assert ok(call(client, 'POST', '/bookings', body=command))['id'] == booking['id']
    assert call(client, 'POST', '/bookings', body={**command, 'question': 'Different'}).status_code == 409
    assert 'credits' not in workspace(client)
    assert workspace(client)['experts'][0]['open_slots'] == 0
    assert ok(call(client, 'GET', '/agenda')) == []
    assert ok(call(client, 'GET', '/expert/requests', EXPERT))[0]['member_name'] == 'Lee'
    decision_path = f'/bookings/{booking["id"]}/decision'
    assert call(client, 'POST', decision_path, OTHER, {
        'mutation_id': key(), 'expected_version': booking['version'], 'decision': 'decline',
    }).status_code == 404
    command = {'mutation_id': key(), 'expected_version': booking['version'], 'decision': 'accept',
               'meeting_url': 'https://meet.example.com/synthetic'}
    bad_link = {**command, 'meeting_url': 'https://meet.example.com:bad/synthetic'}
    assert decide(client, booking, 'accept', bad_link).status_code == 422
    accepted = ok(decide(client, booking, 'accept', command))
    assert accepted['status'] == 'accepted'
    assert workspace(client)['bookings'][0]['meeting_url'] == command['meeting_url']
    assert ok(call(client, 'GET', '/agenda', OTHER)) == []
    follow_up_path = f'/bookings/{booking["id"]}/follow-up'
    follow_up = {'mutation_id': key(), 'expected_version': accepted['version'], 'prep_done': True, 'notes': 'Private notes'}
    assert call(client, 'PATCH', follow_up_path, EXPERT, follow_up).status_code == 404
    assert ok(call(client, 'PATCH', follow_up_path, OWNER, follow_up))['notes'] == 'Private notes'
    assert ok(call(client, 'GET', '/agenda'))[0]['prep_done'] is True
    assigned = ok(call(client, 'GET', '/expert/requests', EXPERT))[0]
    assert (assigned['status'], assigned['meeting_url'], assigned['prep_done'], assigned['notes']) == (
        'accepted', command['meeting_url'], False, '',
    )
    assert ok(decide(client, booking, 'accept', command))['notes'] == ''

    set_access(client, enabled=False)
    assert workspace(client)['access'] == 'locked'
    assert call(client, 'GET', f'/experts/{DIRECTORY_ID}/slots').status_code == 403
    upstream.premium.remove(OWNER)
    assert workspace(client)['bookings'][0]['status'] == 'accepted'
    report_path = f'/bookings/{booking["id"]}/reports'
    report = {'mutation_id': key(), 'reason': 'Please review this chat.'}
    assert call(client, 'POST', report_path, OTHER, report).status_code == 404
    receipt = ok(call(client, 'POST', report_path, OWNER, report))
    assert ok(call(client, 'POST', report_path, OWNER, report)) == receipt
    assert call(client, 'POST', report_path, OWNER, {**report, 'reason': 'Different'}).status_code == 409
    expert_receipt = ok(call(client, 'POST', report_path, EXPERT, report))
    assert {row['id'] for row in ok(call(client, 'GET', '/operator/reports', OPERATOR))} == {
        receipt['id'], expert_receipt['id'],
    }


def test_premium_can_book_without_operator_setup_and_keep_bookings_after_downgrade(stack):
    client, _, database, upstream = stack
    expert(client)
    offer = slot(client)
    access = workspace(client)
    assert (access['access'], access['experts'][0]['id']) == ('enabled', DIRECTORY_ID)
    assert ok(call(client, 'GET', f'/experts/{DIRECTORY_ID}/slots')) == [offer]
    assert database.wallets.count_documents({}) == 0
    booking = ok(call(client, 'POST', '/bookings', body=request_body(offer, duration=60)))
    assert booking['status'] == 'requested'
    assert 'credits' not in str(database.wallets.find_one({'_id': OWNER}))
    database.wallets.update_one({'_id': OWNER}, {'$set': {'credits': 3, 'bookings.0.credits': 2}})
    upstream.premium.remove(OWNER)
    locked = workspace(client)
    assert locked['bookings'] == [booking] and 'credits' not in locked
    assert (locked['access'], locked['recommendation'], locked['experts']) == ('locked', None, [])
    assert call(client, 'GET', f'/experts/{DIRECTORY_ID}/slots').json()['code'] == 'premium_required'


def test_recommendations_recover_after_a_missing_goal_and_a_career_outage(stack):
    client, _, _, upstream = stack
    expert(client)
    upstream.goal = None
    empty = workspace(client)
    assert empty['goal_available'] and not empty['recommendations']
    upstream.goal_available = False
    unavailable = workspace(client)
    assert not unavailable['goal_available'] and not unavailable['recommendations']
    assert unavailable['experts'] == empty['experts']
    upstream.goal_available = True
    upstream.goal = {'role': 'Developer'}
    recovered = workspace(client)
    assert recovered['recommendations'] == [
        {'expert_id': DIRECTORY_ID, 'role_match': True, 'field_match': False, 'matched_skills': []},
    ]
    assert recovered['recommendation'] is None
    slot(client)
    assert workspace(client)['recommendation']['expert_id'] == DIRECTORY_ID


def test_replacing_a_taken_time_and_replaying_the_request_after_a_pause(stack):
    client, _, _, _ = stack
    expert(client)
    first = slot(client)
    replacement = slot(client, hour=5, durations=(60,))
    ok(call(client, 'POST', '/bookings', OTHER, request_body(first)))
    taken = call(client, 'POST', '/bookings', body=request_body(first))
    assert (taken.status_code, taken.json()['code']) == (409, 'slot_unavailable')
    assert ok(call(client, 'GET', f'/experts/{DIRECTORY_ID}/slots')) == [replacement]
    invalid = call(client, 'POST', '/bookings', body=request_body(replacement))
    assert (invalid.status_code, invalid.json()['code']) == (422, 'invalid_slot')
    command = request_body(replacement, duration=60)
    booking = ok(call(client, 'POST', '/bookings', body=command))
    assert booking['status'] == 'requested'
    ok(call(client, 'PUT', '/expert/availability', EXPERT, {
        'expected_version': 0, 'mutation_id': key(), 'accepting': False, 'weekly': None,
    }))
    paused = call(client, 'POST', '/bookings', body={**command, 'mutation_id': key()})
    assert (paused.status_code, paused.json()['code']) == (409, 'requests_paused')
    assert ok(call(client, 'POST', '/bookings', body=command)) == booking
    assert workspace(client)['bookings'] == [booking]
    assert ok(call(client, 'GET', '/agenda')) == []


def test_daily_schedules_prevent_overlaps_and_preserve_publish_replays(stack):
    client, _, _, _ = stack
    expert(client)
    path = f'/operator/experts/{DIRECTORY_ID}/slots'
    command = slot_body()
    results = race(
        lambda: call(client, 'POST', path, OPERATOR, command),
        lambda: call(client, 'POST', path, OPERATOR, command),
    )
    assert ok(results[0]) == ok(results[1])
    conflict = call(client, 'POST', path, OPERATOR, slot_body(offset=30))
    assert (conflict.status_code, conflict.json()['code']) == (409, 'slot_overlap')
    adjacent = slot(client, offset=60)
    assert adjacent['id'] != ok(results[0])['id']
    changed = call(client, 'POST', path, OPERATOR, {**command, 'durations': [30]})
    assert (changed.status_code, changed.json()['code']) == (409, 'mutation_reused')


def race(first, second):
    start = Barrier(2)

    def execute(action):
        start.wait(timeout=5)
        return action()

    with ThreadPoolExecutor(max_workers=2) as workers:
        futures = [workers.submit(execute, operation) for operation in (first, second)]
        return [result.result(timeout=15) for result in futures]


def test_a_slot_is_exclusive_but_a_member_can_request_different_slots_concurrently(stack, monkeypatch):
    client, store, _, _ = stack
    expert(client)
    shared_slot = slot(client)
    ready_to_claim = Barrier(2)
    original_claim = store.schedules.claim

    def race_claim(booking):
        ready_to_claim.wait(timeout=5)
        return original_claim(booking)

    with monkeypatch.context() as patch:
        patch.setattr(store.schedules, 'claim', race_claim)
        requests = race(
            lambda: call(client, 'POST', '/bookings', OWNER, request_body(shared_slot)),
            lambda: call(client, 'POST', '/bookings', OTHER, request_body(shared_slot)),
        )
    assert {ok(response)['status'] for response in requests} == {'requested', 'slot_unavailable'}
    loser = next(actor for actor in (OWNER, OTHER) if workspace(client, actor)['bookings'][0]['status'] == 'slot_unavailable')
    assert call(client, 'POST', '/bookings', loser, request_body(shared_slot)).json()['code'] == 'slot_unavailable'

    first, second = slot(client, hour=5), slot(client, hour=6)
    requests = race(
        lambda: call(client, 'POST', '/bookings', OPERATOR, request_body(first)),
        lambda: call(client, 'POST', '/bookings', OPERATOR, request_body(second)),
    )
    assert [ok(response)['status'] for response in requests] == ['requested', 'requested']
    assert len(workspace(client, OPERATOR)['bookings']) == 2


def test_decline_and_accept_race_settles_once(stack):
    client, store, _, _ = stack
    expert(client)
    offer = slot(client)
    booking = ok(call(client, 'POST', '/bookings', body=request_body(offer)))
    results = race(
        lambda: decide(client, booking, 'accept'),
        lambda: decide(client, booking, 'decline'),
    )
    assert sorted(response.status_code for response in results) == [200, 409]
    status = workspace(client)['bookings'][0]['status']
    store.recover()
    assert workspace(client)['experts'][0]['open_slots'] == int(status == 'declined')


@pytest.mark.parametrize('interrupted', [False, True])
def test_a_late_first_wallet_cannot_claim_a_slot_for_a_deleted_member(stack, monkeypatch, interrupted):
    client, store, database, _ = stack
    expert(client)
    offer = slot(client)
    insert = store.wallets.insert_one

    def erase_before_insert(wallet):
        store.delete_account(OWNER)
        result = insert(wallet)
        if interrupted:
            raise AutoReconnect('Synthetic interruption after wallet insert')
        return result

    monkeypatch.setattr(store.wallets, 'insert_one', erase_before_insert)
    response = call(client, 'POST', '/bookings', body=request_body(offer))
    Socials(database).recover()
    assert database.wallets.find_one({'_id': OWNER}) is None
    assert store.schedules.find(offer['id'])[1]['held_by'] is None
    assert response.status_code == (503 if interrupted else 404)


def expire_window(monkeypatch):
    class Later(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.now(tz) + timedelta(hours=2)

    for module in ('bookings', 'network', 'erasures'):
        monkeypatch.setattr(f'app.{module}.datetime', Later)


def test_first_wallet_cannot_publish_if_its_erasure_lookup_outlasts_the_marker(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    offer = slot(client)
    insert = store.wallets.insert_one
    check = store.erasures.active

    def delayed(*ids):
        expire_window(monkeypatch)
        return check(*ids)

    def deleted_before_insert(row):
        store.delete_account(OWNER)
        result = insert(row)
        monkeypatch.setattr(store.erasures, 'active', delayed)
        return result

    monkeypatch.setattr(store.wallets, 'insert_one', deleted_before_insert)
    response = call(client, 'POST', '/bookings', body=request_body(offer))
    Socials(database).recover()
    assert database.wallets.find_one({'_id': OWNER}) is None
    assert store.schedules.find(offer['id'])[1]['held_by'] is None
    assert response.status_code == 404


@pytest.mark.parametrize('kind', ['booking', 'invitation'])
def test_requests_paused_during_authentication_cannot_outlive_the_erasure_window(stack, monkeypatch, kind):
    client, store, database, upstream = stack
    expert(client)
    offer = slot(client)
    authenticate = upstream.account

    async def paused(token):
        account = await authenticate(token)
        store.delete_account(OWNER)
        expire_window(monkeypatch)
        assert not store.erasures.active(OWNER)
        return account

    monkeypatch.setattr(upstream, 'account', paused)
    if kind == 'booking':
        response = call(client, 'POST', '/bookings', body=request_body(offer))
    else:
        response = call(client, 'POST', f'/experts/{DIRECTORY_ID}/connection', body={
            'mutation_id': key(), 'action': 'request', 'expected_version': 0,
        })
    Socials(database).recover()
    assert database.wallets.find_one({'_id': OWNER}) is None
    assert database.connections.find_one({'member_id': OWNER}) is None
    assert store.schedules.find(offer['id'])[1]['held_by'] is None
    assert response.status_code in (401, 404, 409)


@pytest.mark.parametrize('interrupted', [False, True])
def test_report_commit_after_erasure_does_not_keep_the_reporter_or_reason(stack, monkeypatch, interrupted):
    client, store, database, _ = stack
    expert(client)
    booking = ok(call(client, 'POST', '/bookings', body=request_body(slot(client))))
    insert = store.reports.insert_one

    def deleted_before_insert(report):
        store.delete_account(OWNER)
        result = insert(report)
        if interrupted:
            raise AutoReconnect('Lost acknowledgement after report insertion')
        return result

    monkeypatch.setattr(store.reports, 'insert_one', deleted_before_insert)
    response = call(client, 'POST', f'/bookings/{booking["id"]}/reports', body={
        'mutation_id': key(), 'reason': 'Private report',
    })
    assert ok(call(client, 'GET', '/operator/reports', OPERATOR)) == []
    Socials(database).recover()
    assert not database.reports.count_documents({})
    assert response.status_code == (503 if interrupted else 404)


def test_recovery_publishes_interrupted_bookmark_and_report_for_live_accounts(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    booking = ok(call(client, 'POST', '/bookings', body=request_body(slot(client))))
    report_path = f'/bookings/{booking["id"]}/reports'
    report = {'mutation_id': key(), 'reason': 'Review this booking'}

    def interrupt(collection):
        insert = collection.insert_one

        def lose_ack(row):
            insert(row)
            raise AutoReconnect('Lost acknowledgement')

        monkeypatch.setattr(collection, 'insert_one', lose_ack)

    interrupt(store.network.saved)
    interrupt(store.reports)
    assert call(client, 'PUT', f'/experts/{DIRECTORY_ID}/saved', body={'saved': True}).status_code == 503
    assert call(client, 'POST', report_path, body=report).status_code == 503
    assert workspace(client)['saved_expert_ids'] == []
    assert ok(call(client, 'GET', '/operator/reports', OPERATOR)) == []
    restarted = Socials(database)
    restarted.recover()
    restarted.recover()
    assert workspace(client)['saved_expert_ids'] == [DIRECTORY_ID]
    assert 'expert_account_id' not in database.saved_experts.find_one({'member_id': OWNER})
    [row] = ok(call(client, 'GET', '/operator/reports', OPERATOR))
    assert row['reason'] == report['reason']
    assert ok(call(client, 'POST', report_path, body=report)) == {'id': row['id']}


def test_expert_cleanup_does_not_keep_a_late_first_wallet_of_an_erased_member(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    offer = slot(client)
    insert = store.wallets.insert_one

    def erase_both(wallet):
        store.delete_account(OWNER)
        insert(wallet)
        store.delete_account(EXPERT)
        raise AutoReconnect('Synthetic interruption after wallet insert')

    monkeypatch.setattr(store.wallets, 'insert_one', erase_both)
    assert call(client, 'POST', '/bookings', body=request_body(offer)).status_code == 503
    Socials(database).recover()
    assert database.wallets.find_one({'_id': OWNER}) is None
    assert store.schedules.find(offer['id'])[1] is None


def test_expert_cleanup_discards_an_expired_first_wallet_before_anonymizing_live_bookings(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    offer = slot(client)
    live = ok(call(client, 'POST', '/bookings', OTHER, request_body(slot(client, hour=6))))
    insert = store.wallets.insert_one

    def interrupt_late_insert(wallet):
        store.delete_account(OWNER)
        insert(wallet)
        raise AutoReconnect('Synthetic interruption after wallet insert')

    with monkeypatch.context() as patch:
        patch.setattr(store.wallets, 'insert_one', interrupt_late_insert)
        assert call(client, 'POST', '/bookings', body=request_body(offer)).status_code == 503
    past = datetime.now(UTC) - timedelta(hours=2)
    database.account_erasures.update_many({}, {'$set': {'expires_at': past}})
    database.wallets.update_one({'_id': OWNER}, {'$set': {'bookings.0.publish_by': past}})
    restarted = Socials(database)
    restarted.delete_account(EXPERT)
    restarted.recover()
    assert database.wallets.find_one({'_id': OWNER}) is None
    retained, = database.wallets.find_one({'_id': OTHER})['bookings']
    assert (retained['id'], retained['status'], retained['expert_name']) == (live['id'], 'declined', 'Deleted account')


def test_expiring_a_first_submission_preserves_a_later_booking_in_the_same_wallet(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    first = slot(client)
    first_request = request_body(first)
    later = slot(client, hour=6)
    later_request = request_body(later)
    claim = store.schedules.claim

    def interrupt_after_claim(booking):
        assert claim(booking)
        raise AutoReconnect('Synthetic interruption before publishing')

    with monkeypatch.context() as patch:
        patch.setattr(store.schedules, 'claim', interrupt_after_claim)
        assert call(client, 'POST', '/bookings', body=first_request).status_code == 503
    current = ok(call(client, 'POST', '/bookings', body=later_request))
    past = datetime.now(UTC) - timedelta(hours=2)
    database.wallets.update_one({'_id': OWNER}, {'$set': {'bookings.0.publish_by': past}})
    ok(decide(client, current, 'accept'))
    wallet = database.wallets.find_one({'_id': OWNER})
    retained, = wallet['bookings']
    assert (retained['id'], retained['status']) == (current['id'], 'accepted')
    assert first_request['mutation_id'] not in wallet['receipts']
    assert later_request['mutation_id'] in wallet['receipts']
    assert store.schedules.find(first['id'])[1]['held_by'] is None
    assert store.schedules.find(later['id'])[1]['held_by'] == current['id']


def test_a_booking_retry_cannot_recreate_the_deleted_members_wallet(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    set_access(client)
    offer = slot(client)
    replace = store.wallets.replace_one

    def erase_before_commit(predicate, wallet):
        monkeypatch.setattr(store.wallets, 'replace_one', replace)
        store.delete_account(OWNER)
        return replace(predicate, wallet)

    monkeypatch.setattr(store.wallets, 'replace_one', erase_before_commit)
    response = call(client, 'POST', '/bookings', body=request_body(offer))
    store.recover()
    assert database.wallets.find_one({'_id': OWNER}) is None
    assert store.schedules.find(offer['id'])[1]['held_by'] is None
    assert response.status_code == 404


def test_unverified_first_booking_cannot_claim_a_slot_or_publish_after_the_erasure_window(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    offer = slot(client)
    insert = store.wallets.insert_one

    def unavailable(*args):
        raise AutoReconnect('Synthetic erasure check failure')

    def interrupt_after_insert(wallet):
        result = insert(wallet)
        monkeypatch.setattr(store.erasures, 'active', unavailable)
        return result

    monkeypatch.setattr(store.wallets, 'insert_one', interrupt_after_insert)
    assert call(client, 'POST', '/bookings', body=request_body(offer)).status_code == 503
    assert store.schedules.find(offer['id'])[1]['held_by'] is None
    past = datetime.now(UTC) - timedelta(hours=2)
    database.wallets.update_one({'_id': OWNER}, {'$set': {'bookings.0.publish_by': past}})
    Socials(database).recover()
    assert database.wallets.find_one({'_id': OWNER}) is None
    assert store.schedules.find(offer['id'])[1]['held_by'] is None


@pytest.mark.parametrize('interrupted', [False, True])
def test_an_in_flight_request_cannot_retain_a_deleted_experts_details(stack, monkeypatch, interrupted):
    client, store, database, _ = stack
    expert(client)
    command = request_body(slot(client))
    insert = store.wallets.insert_one

    def delete_before_commit(wallet):
        store.delete_account(EXPERT)
        result = insert(wallet)
        if interrupted:
            raise AutoReconnect('Synthetic interruption after wallet insert')
        return result

    monkeypatch.setattr(store.wallets, 'insert_one', delete_before_commit)
    response = call(client, 'POST', '/bookings', body=command)
    store.recover()
    booking, = database.wallets.find_one({'_id': OWNER})['bookings']
    assert (booking['expert_name'], booking['status'], booking['meeting_url']) == ('Deleted account', 'declined', None)
    assert response.status_code == (503 if interrupted else 200)
    assert ok(call(client, 'POST', '/bookings', body=command))['expert_name'] == 'Deleted account'


def test_an_expert_cannot_take_a_new_booking_during_cleanup(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    command = request_body(slot(client))
    cleanup = store.network.delete_account
    replies = []

    def try_to_book(account_id, listing_ids):
        response = call(client, 'POST', '/bookings', body=command)
        replies.append(response.status_code)
        if response.is_success:
            decide(client, response.json(), 'accept')
        cleanup(account_id, listing_ids)

    monkeypatch.setattr(store.network, 'delete_account', try_to_book)
    store.delete_account(EXPERT)
    store.recover()
    assert database.wallets.count_documents({'bookings.expert_name': 'Rao'}) == 0
    assert database.wallets.count_documents({'bookings.status': 'accepted'}) == 0
    assert replies == [404]


def test_recovery_worker_retries_after_an_unexpected_failure(stack, monkeypatch, caplog):
    _, store, _, _ = stack
    calls = []

    def recover_once():
        calls.append(True)
        if len(calls) == 1:
            raise RuntimeError('Synthetic private details')

    class TwoPasses(asyncio.Event):
        async def wait(self):
            if len(calls) == 2:
                self.set()

    monkeypatch.setattr(store, 'recover', recover_once)
    asyncio.run(recovery(store, TwoPasses()))
    assert len(calls) == 2
    assert 'RuntimeError' in caplog.text and 'Synthetic private details' not in caplog.text


@pytest.mark.parametrize('when', ['after_scan', 'before_claim', 'after_claim'])
def test_recovery_continues_when_an_account_is_erased_during_submission(stack, monkeypatch, when):
    client, store, database, _ = stack
    expert(client)
    offers = {OWNER: slot(client), OTHER: slot(client, hour=6)}

    def pause(_booking):
        raise AutoReconnect('Synthetic interruption')

    with monkeypatch.context() as patch:
        patch.setattr(store.schedules, 'claim', pause)
        for actor, offer in offers.items():
            assert call(client, 'POST', '/bookings', actor, request_body(offer)).status_code == 503
    finish = store.finish_submission
    claim = store.schedules.claim

    def finish_after_scan(owner, booking_id):
        if owner == OWNER and when == 'after_scan':
            store.delete_account(owner)
        return finish(owner, booking_id)

    def claim_with_deletion(booking):
        if booking['slot_id'] == offers[OWNER]['id'] and when == 'before_claim':
            store.delete_account(OWNER)
        claimed = claim(booking)
        if booking['slot_id'] == offers[OWNER]['id'] and when == 'after_claim':
            store.delete_account(OWNER)
        return claimed

    monkeypatch.setattr(store, 'finish_submission', finish_after_scan)
    monkeypatch.setattr(store.schedules, 'claim', claim_with_deletion)
    store.recover()
    assert not database.wallets.count_documents({'_id': OWNER})
    assert store.schedules.find(offers[OWNER]['id'])[1]['held_by'] is None
    assert workspace(client, OTHER)['bookings'][0]['status'] == 'requested'
    store.recover()


def test_recovery_releases_orphaned_claim_after_member_erasure_and_lost_acknowledgement(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    lost = slot(client)
    requested = slot(client, hour=6)
    accepted = slot(client, hour=8)
    pending = ok(call(client, 'POST', '/bookings', OTHER, request_body(requested)))
    confirmed = ok(call(client, 'POST', '/bookings', OTHER, request_body(accepted)))
    ok(decide(client, confirmed, 'accept'))
    claim = store.schedules.claim

    def erase_before_claim(booking):
        store.delete_account(OWNER)
        assert claim(booking)
        raise AutoReconnect('Synthetic interruption after claim')

    monkeypatch.setattr(store.schedules, 'claim', erase_before_claim)
    assert call(client, 'POST', '/bookings', body=request_body(lost)).status_code == 503
    assert database.wallets.find_one({'_id': OWNER}) is None
    assert store.schedules.find(lost['id'])[1]['held_by'] is not None
    restarted = Socials(database)
    restarted.recover()
    restarted.recover()
    assert store.schedules.find(lost['id'])[1]['held_by'] is None
    assert store.schedules.find(requested['id'])[1]['held_by'] == pending['id']
    assert store.schedules.find(accepted['id'])[1]['held_by'] == confirmed['id']
    assert [item['id'] for item in ok(call(client, 'GET', f'/experts/{DIRECTORY_ID}/slots', OTHER))] == [lost['id']]


def test_recovery_prioritises_new_claims_and_eventually_checks_unmarked_legacy_holds(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    offer = slot(client)
    booking = ok(call(client, 'POST', '/bookings', body=request_body(offer)))
    monkeypatch.setattr('app.schedules.CHECK_BATCH', 1)
    for name in ('a', 'b'):
        database.schedules.insert_one({'_id': name, 'version': 1, 'slots': [
            {'id': name, 'version': 1, 'held_by': key()},
        ]})
    database.wallets.delete_one({'_id': OWNER})
    assert store.schedules.find(offer['id'])[1]['held_by'] == booking['id']
    restarted = Socials(database)
    restarted.recover()
    assert restarted.schedules.find(offer['id'])[1]['held_by'] is None
    assert restarted.schedules.find('a')[1]['held_by'] is None
    assert restarted.schedules.find('b')[1]['held_by'] is not None
    restarted.recover()
    assert restarted.schedules.find('b')[1]['held_by'] is None


def test_a_claim_committed_while_recovery_is_checking_keeps_its_priority(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    first, second = slot(client), slot(client, hour=6)
    first_booking = ok(call(client, 'POST', '/bookings', body=request_body(first)))
    read = store.wallets.find

    def book_while_checking(*args, **kwargs):
        monkeypatch.setattr(store.wallets, 'find', read)
        ok(call(client, 'POST', '/bookings', OTHER, request_body(second)))
        return read(*args, **kwargs)

    monkeypatch.setattr(store.wallets, 'find', book_while_checking)
    store.schedules.release_orphans(store.wallets)
    schedule, _ = store.schedules.find(first['id'])
    assert schedule['check_holds']
    database.wallets.delete_one({'_id': OTHER})
    store.recover()
    store.recover()
    schedule, slot_one = store.schedules.find(first['id'])
    assert slot_one['held_by'] == first_booking['id']
    assert store.schedules.find(second['id'])[1]['held_by'] is None
    assert 'check_holds' not in schedule


def test_recovery_releases_a_missing_booking_after_the_wallet_scan(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    offer = slot(client)
    booking = ok(call(client, 'POST', '/bookings', body=request_body(offer)))
    database.wallets.update_one({'_id': OWNER}, {'$set': {'bookings.0.release_pending': True}})
    release = store.finish_release

    def remove_before_release(owner, booking_id):
        database.wallets.update_one({'_id': owner}, {'$set': {'bookings': []}})
        release(owner, booking_id)

    monkeypatch.setattr(store, 'finish_release', remove_before_release)
    assert store.schedules.find(offer['id'])[1]['held_by'] == booking['id']
    store.recover()
    assert store.schedules.find(offer['id'])[1]['held_by'] is None


def test_recovery_resumes_claim_and_releases_decline_after_interruption(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    offer = slot(client)
    command = request_body(offer)
    real_claim = store.schedules.claim

    def interrupt_after_claim(booking):
        assert real_claim(booking)
        raise AutoReconnect('Synthetic interruption')

    with monkeypatch.context() as patch:
        patch.setattr(store.schedules, 'claim', interrupt_after_claim)
        assert call(client, 'POST', '/bookings', body=command).status_code == 503
    assert database.wallets.find_one({'_id': OWNER})['bookings'][0]['status'] == 'submitting'
    store.recover()
    booking = ok(call(client, 'POST', '/bookings', body=command))
    assert booking['status'] == 'requested'
    decision = {'mutation_id': key(), 'expected_version': booking['version'], 'decision': 'decline'}

    def unavailable(_booking):
        raise AutoReconnect('Synthetic interruption')

    with monkeypatch.context() as patch:
        patch.setattr(store.schedules, 'release', unavailable)
        assert decide(client, booking, 'decline', decision).status_code == 503
    current = workspace(client)
    assert current['experts'][0]['open_slots'] == 0
    store.recover()
    assert ok(decide(client, booking, 'decline', decision))['status'] == 'declined'
    reopened = ok(call(client, 'GET', f'/experts/{DIRECTORY_ID}/slots'))[0]
    assert reopened['version'] > offer['version']
    assert store.schedules.claim(database.wallets.find_one({'_id': OWNER})['bookings'][0]) is False
    assert ok(call(client, 'POST', '/bookings', body=request_body(reopened)))['status'] == 'requested'


def test_database_clock_closes_expired_offer_before_claim(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    offer = slot(client)
    command = request_body(offer)
    with monkeypatch.context() as patch:
        def interrupt_before_claim(_booking):
            raise AutoReconnect('Synthetic interruption')

        patch.setattr(store.schedules, 'claim', interrupt_before_claim)
        assert call(client, 'POST', '/bookings', body=command).status_code == 503

    previous = database.wallets.find_one({'_id': OWNER})['bookings'][0]
    past = datetime.now(UTC) - timedelta(seconds=10)
    database.schedules.update_one({'slots.id': offer['id']}, {'$set': {'slots.$.starts_at': past}})
    store.recover()
    assert ok(call(client, 'POST', '/bookings', body=command))['status'] == 'slot_unavailable'
    _, closed = store.schedules.find(offer['id'])
    assert closed['closed'] and closed['held_by'] is None
    assert store.schedules.claim(previous) is False
    assert not workspace(client)['experts'][0]['open_slots']


def test_expert_cannot_accept_after_start(stack):
    client, store, database, _ = stack
    expert(client)
    offer = slot(client)
    booking = ok(call(client, 'POST', '/bookings', body=request_body(offer)))
    past = datetime.now(UTC) - timedelta(seconds=10)
    database.wallets.update_one({'bookings.id': booking['id']}, {'$set': {'bookings.$.starts_at': past}})
    assert decide(client, booking, 'accept').status_code == 409
    store.recover()
    current = workspace(client)
    assert current['bookings'][0]['status'] == 'expired'
    assert current['bookings'][0]['meeting_url'] is None
    assert ok(call(client, 'GET', '/agenda')) == []


@pytest.mark.parametrize('payload', [{'adult_attested': False}, {'adult_attested': 1}, {'duration_minutes': 45}])
def test_request_validates_age_and_duration(stack, payload):
    client, _, _, _ = stack
    expert(client)
    offer = slot(client)
    response = call(client, 'POST', '/bookings', body={**request_body(offer), **payload})
    assert response.status_code == 422
    assert workspace(client)['bookings'] == []
