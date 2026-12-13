from datetime import datetime, timedelta

import pytest
from pymongo.errors import AutoReconnect

from app.schedules import SINGAPORE
from tests.test_bookings import (
    DIRECTORY_ID, EXPERT, OPERATOR, OTHER, OWNER, call, decide, expert, grant, key, ok, request_body,
    stack, workspace,
)
from tests.test_network import CONNECT, change, decision

LISTING = '/expert/listing'
HOURS = '/expert/availability'
SLOTS = f'/experts/{DIRECTORY_ID}/slots'


def availability(version=0, accepting=True, weekday=1, time='17:00'):
    return {'expected_version': version, 'mutation_id': key(), 'accepting': accepting,
            'weekly': {'weekday': weekday, 'time': time}}


def test_only_the_assigned_expert_can_edit_public_details_and_cannot_bypass_team_review(stack):
    client, _, database, _ = stack
    expert(client)
    assert not workspace(client)['operator']
    assert workspace(client, OPERATOR)['operator']
    for actor in (OWNER, OTHER, OPERATOR):
        assert call(client, 'GET', LISTING, actor).status_code == 403
        assert call(client, 'PUT', HOURS, actor, availability()).status_code == 403
    profile = ok(call(client, 'GET', LISTING, EXPERT))
    assert profile['version'] == 0 and profile['active'] and not profile['weekly']
    command = {'mutation_id': key(), 'expected_version': 0, 'bio': ' Career transitions. ',
               'years_experience': 8, 'skill_ids': ['language.python']}
    for invalid in [{'name': 'Different'}, {'account_id': OTHER}, {'verified': True}, {'skill_ids': ['unknown']},
                    {'skill_ids': ['language.python'] * 2}, {'bio': 'x' * 261}, {'years_experience': 200}]:
        assert call(client, 'PUT', LISTING, EXPERT, {**command, **invalid}).status_code == 422
    saved = ok(call(client, 'PUT', LISTING, EXPERT, command))
    assert saved['version'] == 1
    assert ok(call(client, 'PUT', LISTING, EXPERT, command)) == saved
    assert call(client, 'PUT', LISTING, EXPERT, {**command, 'bio': 'Unexpected'}).status_code == 409
    assert call(client, 'PUT', HOURS, EXPERT, availability()).status_code == 409
    public = workspace(client)['experts'][0]
    assert public['bio'] == 'Career transitions.' and public['years_experience'] == 8 and not public['verified']
    assert public['skills'] == [{'id': 'language.python', 'name': 'Python'}]
    assert 'account_id' not in public and 'settings_change' not in public
    database.experts.update_one({'account_id': EXPERT}, {'$set': {'active': False}})
    assert call(client, 'PUT', HOURS, EXPERT, availability(1)).status_code == 403
    assert not ok(call(client, 'GET', LISTING, EXPERT))['active']
    assert not workspace(client)['experts']


def test_weekly_slots_follow_singapore_time_and_honor_booking_holds_and_schedule_changes(stack):
    client, _, _, _ = stack
    expert(client)
    grant(client, credits=3)
    for invalid in [availability(weekday=7), availability(time='25:00'), availability(time='00:02'),
                    availability(time='23:30'), availability(accepting=1)]:
        assert call(client, 'PUT', HOURS, EXPERT, invalid).status_code == 422
    hours = availability()
    assert ok(call(client, 'PUT', HOURS, EXPERT, hours))['expert']['open_slots'] == 4
    assert ok(call(client, 'PUT', HOURS, EXPERT, hours))['version'] == 1
    offers = ok(call(client, 'GET', SLOTS))
    assert len(offers) == workspace(client)['experts'][0]['open_slots'] == 4
    assert all(item['durations'] == [30] for item in offers)
    times = [datetime.fromisoformat(item['starts_at']).astimezone(SINGAPORE) for item in offers]
    assert all(stamp.weekday() == 1 and stamp.hour == 17 and not stamp.minute for stamp in times)
    assert times[3] - times[0] == timedelta(weeks=3)
    booking = ok(call(client, 'POST', '/bookings', body=request_body(offers[0])))
    assert booking['status'] == 'requested'
    assert ok(call(client, 'GET', SLOTS)) == offers[1:]
    assert call(client, 'POST', '/bookings', body=request_body(offers[0])).status_code == 409
    ok(call(client, 'PUT', HOURS, EXPERT, availability(1, time='19:30')))
    assert call(client, 'POST', '/bookings', body=request_body(offers[1])).status_code == 422
    assert len(ok(call(client, 'GET', SLOTS))) == 4
    ok(decide(client, booking, 'decline'))
    assert workspace(client)['credits'] == 3
    ok(call(client, 'PUT', HOURS, EXPERT, availability(2)))
    reopened = ok(call(client, 'GET', SLOTS))
    assert len(reopened) == 4 and reopened[0]['version'] > offers[0]['version']


def test_paused_expert_can_reply_to_connections_without_taking_new_requests(stack):
    client, _, _, _ = stack
    expert(client)
    first = ok(call(client, 'POST', CONNECT, body=change()))
    ok(call(client, 'POST', f"/connections/{first['id']}/decision", EXPERT, decision(first)))
    ok(call(client, 'PUT', HOURS, EXPERT, availability()))
    offer = ok(call(client, 'GET', SLOTS))[0]
    ok(call(client, 'PUT', HOURS, EXPERT, availability(1, accepting=False)))
    assert not workspace(client, OTHER)['experts']
    assert not workspace(client)['recommendations']
    assert not workspace(client)['experts'][0]['accepting']
    assert not ok(call(client, 'GET', SLOTS))
    assert call(client, 'POST', CONNECT, OTHER, change()).status_code == 409
    assert call(client, 'PUT', f'/experts/{DIRECTORY_ID}/saved', OTHER, {'saved': True}).status_code == 409
    grant(client)
    assert call(client, 'POST', '/bookings', body=request_body(offer)).status_code == 409
    assert ok(call(client, 'POST', f"/conversations/{first['id']}/messages", EXPERT, {
        'mutation_id': key(), 'expected_version': 2, 'text': 'You can still ask me a question.',
    }))['mine']
    ok(call(client, 'PUT', HOURS, EXPERT, {'expected_version': 2, 'mutation_id': key(), 'accepting': True, 'weekly': None}))
    assert workspace(client, OTHER)['experts'][0]['open_slots'] == 0


@pytest.mark.parametrize('already_held', [False, True])
def test_recovery_respects_changed_availability_and_preserves_existing_holds(stack, monkeypatch, already_held):
    client, store, _, _ = stack
    expert(client)
    grant(client)
    ok(call(client, 'PUT', HOURS, EXPERT, availability()))
    offer = ok(call(client, 'GET', SLOTS))[0]
    command = request_body(offer)
    claim = store.schedules.claim

    def interrupt(booking):
        if already_held:
            assert claim(booking)
        raise AutoReconnect('Interrupted while claiming weekly slot')

    with monkeypatch.context() as patch:
        patch.setattr(store.schedules, 'claim', interrupt)
        assert call(client, 'POST', '/bookings', body=command).status_code == 503
    ok(call(client, 'PUT', HOURS, EXPERT, availability(1, time='19:00')))
    store.recover()
    booking = ok(call(client, 'POST', '/bookings', body=command))
    assert booking['status'] == ('requested' if already_held else 'slot_unavailable')
    assert workspace(client)['credits'] == (0 if already_held else 1)
    manual = {'mutation_id': key(), 'starts_at': offer['starts_at'], 'durations': [30, 60]}
    path = f'/operator/experts/{DIRECTORY_ID}/slots'
    if already_held:
        assert call(client, 'POST', path, OPERATOR, manual).status_code == 409
        ok(decide(client, booking, 'decline'))
    published = ok(call(client, 'POST', path, OPERATOR, manual))
    assert published in ok(call(client, 'GET', SLOTS))
    assert workspace(client)['credits'] == 1
    assert store.schedules.find(offer['id']) == (None, None)
