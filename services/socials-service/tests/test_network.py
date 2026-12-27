from datetime import UTC, datetime, timedelta
from threading import Event

import pytest
from pymongo.errors import AutoReconnect

from app.bookings import Socials
from tests.test_bookings import (
    DIRECTORY_ID, EXPERT, OPERATOR, OTHER, OWNER, call, expert, key, ok, race, set_access, stack, workspace,
)

SAVE = f'/experts/{DIRECTORY_ID}/saved'
CONNECT = f'/experts/{DIRECTORY_ID}/connection'


def change(action='request', version=0):
    return {'mutation_id': key(), 'expected_version': version, 'action': action}


def decision(connection, action='accept'):
    return {'mutation_id': key(), 'expected_version': connection['version'], 'decision': action}


def peer_path(client, actor):
    profile = ok(call(client, 'PUT', '/profile', actor, {
        'expected_version': 0, 'discoverable': True, 'adult_attested': True, 'headline': 'Software developer',
        'photo': None, 'experiences': [{'role': 'Developer', 'company': 'Example', 'dates': '2024',
                                       'description': 'Worked on software.'}],
    }))
    return f"/experts/{profile['id']}/connection"


@pytest.mark.parametrize('departing', [OWNER, OTHER])
@pytest.mark.parametrize('interrupted', [False, True])
def test_a_late_first_invitation_cannot_outlive_either_participant(stack, monkeypatch, departing, interrupted):
    client, store, database, _ = stack
    path = peer_path(client, OTHER)
    insert = store.network.connections.insert_one

    def delete_before_insert(connection):
        store.delete_account(departing)
        result = insert(connection)
        if interrupted:
            raise AutoReconnect('Synthetic interruption after invitation insert')
        return result

    monkeypatch.setattr(store.network.connections, 'insert_one', delete_before_insert)
    response = call(client, 'POST', path, body=change())
    assert not workspace(client, OTHER)['incoming']
    assert not workspace(client, OWNER)['connections']
    Socials(database).recover()
    assert database.connections.count_documents({}) == 0
    assert response.status_code == (503 if interrupted else 409)


@pytest.mark.parametrize('departing', [OWNER, OTHER])
def test_first_invitation_between_channel_closure_and_profile_cleanup_is_rejected(stack, monkeypatch, departing):
    client, store, database, _ = stack
    path = peer_path(client, OTHER)
    close = store.network.connections.update_many
    replies = []

    def invite_after_channels_close(criteria, update):
        result = close(criteria, update)
        replies.append(call(client, 'POST', path, body=change()).status_code)
        return result

    monkeypatch.setattr(store.network.connections, 'update_many', invite_after_channels_close)
    store.delete_account(departing)
    store.recover()
    assert database.connections.count_documents({}) == 0
    assert replies == [409]


def test_recovery_publishes_a_live_first_invitation_once(stack, monkeypatch):
    client, store, database, _ = stack
    path, command = peer_path(client, OTHER), change()
    insert = store.network.connections.insert_one

    def interrupt_after_insert(connection):
        insert(connection)
        raise AutoReconnect('Synthetic interruption after invitation insert')

    with monkeypatch.context() as patch:
        patch.setattr(store.network.connections, 'insert_one', interrupt_after_insert)
        assert call(client, 'POST', path, body=command).status_code == 503
    assert not workspace(client, OTHER)['incoming']
    Socials(database).recover()
    invitation, = workspace(client, OTHER)['incoming']
    assert invitation['status'] == 'pending'
    assert ok(call(client, 'POST', path, body=command))['id'] == invitation['id']
    assert database.connections.count_documents({}) == 1


def test_invitation_stays_private_when_erasure_cannot_be_checked_and_expires_after_downtime(stack, monkeypatch):
    client, store, database, _ = stack
    path = peer_path(client, OTHER)
    insert = store.network.connections.insert_one

    def unavailable(*args):
        raise AutoReconnect('Synthetic erasure check failure')

    def interrupt_after_insert(connection):
        result = insert(connection)
        monkeypatch.setattr(store.erasures, 'active', unavailable)
        return result

    monkeypatch.setattr(store.network.connections, 'insert_one', interrupt_after_insert)
    assert call(client, 'POST', path, body=change()).status_code == 503
    assert not workspace(client, OTHER)['incoming']
    row, = database.connections.find()
    assert row['status'] == 'submitting'
    past = datetime.now(UTC) - timedelta(hours=2)
    database.connections.update_one({'_id': row['_id']}, {'$set': {'publish_by': past}})
    Socials(database).recover()
    assert database.connections.count_documents({}) == 0


def test_erasure_includes_an_implicit_channel_after_a_new_request(stack):
    client, store, database, _ = stack
    expert(client)
    first = ok(call(client, 'POST', CONNECT, body=change()))
    database.connections.update_one({'_id': first['id']}, {'$unset': {'channel': ''}})
    path = f"/conversations/{first['id']}/messages"
    ok(call(client, 'POST', path, body={
        'mutation_id': key(), 'expected_version': first['version'], 'text': 'First introduction',
    }))
    ok(call(client, 'POST', CONNECT, body=change('withdraw', first['version'])))
    second = ok(call(client, 'POST', CONNECT, body=change(version=2)))
    assert ok(call(client, 'GET', path))['messages'] == []
    ok(call(client, 'POST', path, body={
        'mutation_id': key(), 'expected_version': second['version'], 'text': 'New introduction',
    }))
    assert database.direct_messages.count_documents({}) == 2
    store.delete_account(OWNER)
    store.delete_account(OWNER)
    assert database.direct_messages.count_documents({}) == 0


@pytest.mark.parametrize('interrupted', [False, True])
def test_erase_during_an_in_flight_introduction_leaves_no_orphan(stack, monkeypatch, interrupted):
    client, store, database, _ = stack
    expert(client)
    first = ok(call(client, 'POST', CONNECT, body=change()))
    path = f"/conversations/{first['id']}/messages"
    insert = store.messages.messages.insert_one

    def erase_before_insert(message):
        store.delete_account(EXPERT)
        result = insert(message)
        if interrupted:
            raise AutoReconnect('Synthetic interruption after insert')
        return result

    monkeypatch.setattr(store.messages.messages, 'insert_one', erase_before_insert)
    response = call(client, 'POST', path, body={
        'mutation_id': key(), 'expected_version': first['version'], 'text': 'Late introduction',
    })
    store.recover()
    assert database.direct_messages.count_documents({}) == 0
    assert response.status_code == (503 if interrupted else 404)


def test_intro_during_message_cleanup_cannot_outlive_the_connection(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    first = ok(call(client, 'POST', CONNECT, body=change()))
    path = f"/conversations/{first['id']}/messages"
    remove = store.network.messages.delete_many
    replies = []

    def send_after_sweep(criteria):
        result = remove(criteria)
        replies.append(call(client, 'POST', path, body={
            'mutation_id': key(), 'expected_version': first['version'], 'text': 'During cleanup',
        }).status_code)
        return result

    monkeypatch.setattr(store.network.messages, 'delete_many', send_after_sweep)
    store.delete_account(OWNER)
    store.recover()
    assert database.direct_messages.count_documents({}) == 0
    assert replies == [404]


def test_an_interrupted_send_on_a_live_channel_publishes_once(stack, monkeypatch):
    client, store, database, _ = stack
    expert(client)
    first = ok(call(client, 'POST', CONNECT, body=change()))
    path = f"/conversations/{first['id']}/messages"
    body = {'mutation_id': key(), 'expected_version': first['version'], 'text': 'Interrupted'}
    insert = store.messages.messages.insert_one

    def interrupt_after_insert(message):
        insert(message)
        raise AutoReconnect('Synthetic interruption after insert')

    with monkeypatch.context() as patch:
        patch.setattr(store.messages.messages, 'insert_one', interrupt_after_insert)
        assert call(client, 'POST', path, body=body).status_code == 503
    assert ok(call(client, 'GET', path))['messages'] == []
    assert ok(call(client, 'GET', '/conversations')) == []
    store.recover()
    restored, = ok(call(client, 'GET', path))['messages']
    assert restored['text'] == body['text']
    assert ok(call(client, 'POST', path, body=body)) == restored
    assert database.direct_messages.count_documents({}) == 1


def test_identical_peer_request_committed_after_the_initial_read_is_replayed(stack, monkeypatch):
    client, store, database, _ = stack
    path, command = peer_path(client, OTHER), change()
    read, committed = Event(), Event()
    find = store.network.connections.find_one

    def pause_after_read(query, *args, **kwargs):
        row = find(query, *args, **kwargs)
        if query.get('member_id') == OWNER and 'expert_id' in query and not read.is_set():
            assert row is None
            read.set()
            assert committed.wait(timeout=5)
        return row

    def commit_identical_request():
        assert read.wait(timeout=5)
        try:
            return call(client, 'POST', path, OWNER, command)
        finally:
            committed.set()

    monkeypatch.setattr(store.network.connections, 'find_one', pause_after_read)
    delayed, first = race(lambda: call(client, 'POST', path, OWNER, command), commit_identical_request)
    assert ok(delayed) == ok(first)
    assert database.connections.count_documents({}) == 1


def test_simultaneous_reciprocal_invitations_leave_one_peer_relationship(stack):
    client, _, database, _ = stack
    paths = {actor: peer_path(client, actor) for actor in (OWNER, OTHER)}
    responses = race(
        lambda: call(client, 'POST', paths[OTHER], OWNER, change()),
        lambda: call(client, 'POST', paths[OWNER], OTHER, change()),
    )
    assert sorted(response.status_code for response in responses) == [200, 409]
    sender, recipient = (OWNER, OTHER) if responses[0].is_success else (OTHER, OWNER)
    request, = workspace(client, recipient)['incoming']
    assert not workspace(client, recipient)['connections']
    assert database.connections.count_documents({}) == 1
    path = f"/connections/{request['id']}/decision"
    assert call(client, 'POST', path, sender, decision(request)).status_code == 404
    assert ok(call(client, 'POST', path, recipient, decision(request)))['status'] == 'connected'
    assert call(client, 'POST', paths[sender], recipient, change()).status_code == 409
    assert database.connections.count_documents({}) == 1


def test_withdrawal_allows_the_peer_to_initiate_and_legacy_duplicates_keep_their_channels(stack):
    client, store, database, _ = stack
    first, second = peer_path(client, OWNER), peer_path(client, OTHER)
    pending = ok(call(client, 'POST', second, OWNER, change()))
    assert call(client, 'POST', first, OTHER, change()).status_code == 409
    ok(call(client, 'POST', second, OWNER, change('withdraw', pending['version'])))
    reverse = ok(call(client, 'POST', first, OTHER, change()))
    ok(call(client, 'POST', f"/connections/{reverse['id']}/decision", OWNER, decision(reverse)))
    database.connections.update_many({}, {'$unset': {'peer_pair': ''}})
    database.connections.update_one({'_id': pending['id']}, {'$set': {'status': 'pending'}})
    channels = database.connections.distinct('channel')
    for _ in range(2):
        store.network.ensure_indexes()
    assert workspace(client, OWNER)['incoming'][0]['status'] == 'connected'
    assert not workspace(client, OTHER)['incoming']
    assert set(database.connections.distinct('channel')) == set(channels)
    assert database.connections.count_documents({'peer_pair': {'$exists': True}}) == 1


@pytest.mark.parametrize('departing', [OWNER, EXPERT])
@pytest.mark.parametrize('interrupted', [False, True])
def test_bookmark_cannot_reappear_after_either_account_is_erased(stack, monkeypatch, departing, interrupted):
    client, store, database, _ = stack
    expert(client)
    insert = store.network.saved.insert_one

    def delete_before_insert(row):
        store.delete_account(departing)
        result = insert(row)
        if interrupted:
            raise AutoReconnect('Lost acknowledgement after bookmark insertion')
        return result

    monkeypatch.setattr(store.network.saved, 'insert_one', delete_before_insert)
    response = call(client, 'PUT', SAVE, body={'saved': True})
    assert workspace(client)['saved_expert_ids'] == []
    Socials(database).recover()
    assert not database.saved_experts.count_documents({})
    assert response.status_code == (503 if interrupted else 409)


def test_only_the_owner_sees_saved_experts_and_only_while_entitled(stack):
    client, _, database, upstream = stack
    expert(client)
    for _ in range(2):
        assert ok(call(client, 'PUT', SAVE, body={'saved': True})) == {'saved': True}
    assert workspace(client)['saved_expert_ids'] == [DIRECTORY_ID]
    for actor in (OTHER, EXPERT):
        assert workspace(client, actor)['saved_expert_ids'] == []
        assert workspace(client, actor)['incoming'] == []
    upstream.premium.remove(OWNER)
    assert workspace(client)['saved_expert_ids'] == []
    assert call(client, 'PUT', SAVE, body={'saved': True}).status_code == 402
    assert call(client, 'POST', CONNECT, body=change()).status_code == 402
    upstream.premium.update({OWNER, EXPERT})
    assert call(client, 'POST', CONNECT, EXPERT, change()).status_code == 403
    assert call(client, 'PUT', SAVE, EXPERT, {'saved': True}).status_code == 403
    assert call(client, 'PUT', SAVE, body={'saved': 'true'}).status_code == 422
    database.experts.update_one({'_id': DIRECTORY_ID}, {'$set': {'active': False}})
    assert workspace(client)['saved_expert_ids'] == []
    assert call(client, 'POST', CONNECT, body=change()).status_code == 404
    assert call(client, 'PUT', SAVE, body={'saved': True}).status_code == 404
    expert(client)
    assert workspace(client)['saved_expert_ids'] == [DIRECTORY_ID]
    ok(call(client, 'PUT', SAVE, body={'saved': False}))
    assert workspace(client)['saved_expert_ids'] == []
    set_access(client, enabled=False)
    assert call(client, 'POST', CONNECT, body=change()).status_code == 403


def test_requests_are_private_retryable_and_only_assigned_host_can_decide(stack):
    client, _, _, upstream = stack
    expert(client)
    command = change()
    first = ok(call(client, 'POST', CONNECT, body=command))
    assert first['status'] == 'pending'
    assert ok(call(client, 'POST', CONNECT, body=command)) == first
    assert call(client, 'POST', CONNECT, body=change()).status_code == 409
    assert call(client, 'POST', CONNECT, body={**command, 'action': 'withdraw'}).status_code == 409
    assert workspace(client)['connections'] == [first]
    assert workspace(client, EXPERT)['incoming'] == [{**first, 'member_name': 'Lee'}]
    assert workspace(client, OTHER)['connections'] == workspace(client, OTHER)['incoming'] == []
    url = f"/connections/{first['id']}/decision"
    accept = decision(first)
    for actor in (OPERATOR, OWNER, OTHER):
        assert call(client, 'POST', url, actor, accept).status_code == 404
    accepted = ok(call(client, 'POST', url, EXPERT, accept))
    assert accepted['status'] == 'connected'
    assert ok(call(client, 'POST', url, EXPERT, accept)) == accepted
    assert call(client, 'POST', url, EXPERT, decision(first, 'decline')).status_code == 409
    assert workspace(client)['connections'] == [{**first, 'status': 'connected', 'version': 2}]
    upstream.premium.remove(OWNER)
    assert workspace(client)['connections'] == []


def test_pending_introduction_and_free_host_reply_remain_available_during_a_pause(stack):
    client, _, _, _ = stack
    expert(client)
    pending = ok(call(client, 'POST', CONNECT, body=change()))
    assert ok(call(client, 'GET', '/conversations')) == []
    path = f"/conversations/{pending['id']}/messages"
    message = {'mutation_id': key(), 'expected_version': pending['version'], 'text': 'Can we discuss SQL?'}
    sent = ok(call(client, 'POST', path, body=message))
    assert ok(call(client, 'POST', path, body=message)) == sent
    duplicate = call(client, 'POST', path, body={**message, 'mutation_id': key()})
    assert (duplicate.status_code, duplicate.json()['code']) == (409, 'connection_pending')
    outgoing, = ok(call(client, 'GET', '/conversations'))
    assert outgoing['id'] == pending['id'] and outgoing['latest'] == sent
    assert not outgoing['as_expert']

    ok(call(client, 'PUT', '/expert/availability', EXPERT, {
        'expected_version': 0, 'mutation_id': key(), 'accepting': False, 'weekly': None,
    }))
    assert workspace(client, OTHER)['experts'] == []
    assert workspace(client)['experts'][0]['accepting'] is False
    assert call(client, 'POST', CONNECT, OTHER, change()).json()['code'] == 'requests_paused'
    connection = ok(call(client, 'POST', f"/connections/{pending['id']}/decision", EXPERT, decision(pending)))
    reply = {'mutation_id': key(), 'expected_version': connection['version'], 'text': 'Yes, what would you like to know?'}
    ok(call(client, 'POST', path, EXPERT, reply))
    assert [row['text'] for row in ok(call(client, 'GET', path))['messages']] == [message['text'], reply['text']]


def test_withdraw_and_decide_are_atomic_and_late_accept_cannot_reopen_a_request(stack):
    client, _, _, _ = stack
    expert(client)
    first = ok(call(client, 'POST', CONNECT, body=change()))
    url = f"/connections/{first['id']}/decision"
    assert ok(call(client, 'POST', CONNECT, body=change('withdraw', 1)))['status'] == 'withdrawn'
    assert workspace(client, EXPERT)['incoming'] == []
    second = ok(call(client, 'POST', CONNECT, body=change(version=2)))
    assert call(client, 'POST', url, EXPERT, decision(first)).status_code == 409
    responses = race(
        lambda: call(client, 'POST', CONNECT, body=change('withdraw', 3)),
        lambda: call(client, 'POST', url, EXPERT, decision(second)),
    )
    assert sorted(response.status_code for response in responses) == [200, 409]
    assert workspace(client)['connections'][0]['status'] == ('connected' if responses[1].is_success else 'withdrawn')


def test_decline_prevents_repeated_contact_and_members_cannot_assign_themselves(stack):
    client, _, _, _ = stack
    expert(client)
    assert call(client, 'POST', CONNECT, body={**change(), 'member_name': 'Fake'}).status_code == 422
    first = ok(call(client, 'POST', CONNECT, body=change()))
    url = f"/connections/{first['id']}/decision"
    assert ok(call(client, 'POST', url, EXPERT, decision(first, 'decline')))['status'] == 'declined'
    assert call(client, 'POST', CONNECT, body=change(version=2)).status_code == 409
    assert workspace(client, EXPERT)['incoming'] == []
