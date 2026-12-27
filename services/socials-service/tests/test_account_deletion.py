from datetime import UTC, datetime, timedelta

import pytest
from pymongo.errors import AutoReconnect

from app.bookings import Socials, new_wallet
from tests.test_applications import APPLY, DETAILS, mutation
from tests.test_bookings import OWNER, call, expire_window, ok, stack


@pytest.mark.parametrize('operation', ['read_profile', 'save_profile', 'save_draft'])
@pytest.mark.parametrize('when', ['before_insert', 'lost_ack', 'expired_auth'])
def test_first_profile_or_application_cannot_recreate_erased_data(stack, monkeypatch, operation, when):
    client, store, database, upstream = stack
    records = store.applications.records if operation == 'save_draft' else store.profiles.records
    insert = records.insert_one
    authenticate = upstream.account

    def late_insert(row):
        store.delete_account(OWNER)
        result = insert(row)
        if when == 'lost_ack':
            raise AutoReconnect('Lost acknowledgement after first insert')
        return result

    async def paused(token):
        account = await authenticate(token)
        store.delete_account(OWNER)
        expire_window(monkeypatch)
        assert not store.erasures.active(OWNER)
        return account

    if when == 'expired_auth':
        monkeypatch.setattr(upstream, 'account', paused)
    else:
        monkeypatch.setattr(records, 'insert_one', late_insert)
    if operation == 'save_draft':
        response = call(client, 'PUT', APPLY, body=mutation(0, details=DETAILS))
    elif operation == 'save_profile':
        response = call(client, 'PUT', '/profile', body={
            'headline': 'Private headline', 'photo': None, 'experiences': [], 'discoverable': True,
            'adult_attested': True, 'expected_version': 0,
        })
    else:
        response = call(client, 'GET', '/profile')
    restarted = Socials(database)
    restarted.recover()
    restarted.recover()
    assert database.member_profiles.find_one({'account_id': OWNER}) is None
    assert database.expert_applications.find_one({'_id': OWNER}) is None
    assert response.status_code == (503 if when == 'lost_ack' else 409)


def test_live_profile_and_first_draft_survive_a_lost_insert_acknowledgement(stack, monkeypatch):
    client, store, database, _ = stack
    command = mutation(0, details=DETAILS)
    for records, method, path, body in [
        (store.profiles.records, 'GET', '/profile', None),
        (store.applications.records, 'PUT', APPLY, command),
    ]:
        insert = records.insert_one

        def lose_ack(row):
            insert(row)
            raise AutoReconnect('Lost acknowledgement after first insert')

        with monkeypatch.context() as patch:
            patch.setattr(records, 'insert_one', lose_ack)
            assert call(client, method, path, body=body).status_code == 503
    before = database.member_profiles.find_one({'account_id': OWNER})
    Socials(database).recover()
    assert ok(call(client, 'GET', '/profile'))['id'] == before['_id']
    draft = ok(call(client, 'GET', APPLY))
    assert draft['details']['mobile'] == DETAILS['mobile']
    assert ok(call(client, 'PUT', APPLY, body=command)) == draft
    assert 'publish_by' not in database.member_profiles.find_one({'account_id': OWNER})
    assert 'publish_by' not in database.expert_applications.find_one({'_id': OWNER})


def test_erasure_markers_expire_and_store_only_a_digest_and_deadline(socials_database):
    database = socials_database
    database.account_erasures.delete_many({})
    store = Socials(database)
    store.ensure_indexes()
    before = datetime.now(UTC).replace(microsecond=0)
    store.delete_account('departing-member')
    store.delete_account('departing-member')
    marker, = database.account_erasures.find()
    assert set(marker) == {'_id', 'expires_at'}
    assert len(bytes.fromhex(marker['_id'])) == 32
    assert before + timedelta(hours=1) <= marker['expires_at'] <= datetime.now(UTC) + timedelta(hours=1)
    ttl = database.account_erasures.index_information()['expires_at_1']
    assert ttl['expireAfterSeconds'] == 0
    assert store.erasures.active('other-member', 'departing-member')
    assert not store.erasures.active('other-member')
    database.account_erasures.update_one({'_id': marker['_id']}, {'$set': {'expires_at': before}})
    assert not store.erasures.active('departing-member')


def booking(expert_account, status, days):
    return {'id': f'{status}{days}', 'slot_id': 'missing', 'expert_account_id': expert_account, 'status': status,
            'version': 1, 'starts_at': datetime.now(UTC) + timedelta(days=days),
            'expert_name': 'Departing Expert', 'meeting_url': 'https://meet.example.test/room', 'release_pending': False}


def test_a_departing_expert_is_removed_and_upcoming_chats_are_cancelled(socials_database):
    database = socials_database
    for name in database.list_collection_names():
        database[name].delete_many({})
    socials = Socials(database)
    database.experts.insert_one({'_id': 'listing', 'account_id': 'expert'})
    database.schedules.insert_one({'_id': 'listing:day', 'expert_id': 'listing', 'slots': []})
    database.saved_experts.insert_one({'member_id': 'member', 'expert_id': 'listing'})
    database.connections.insert_one({'_id': 'link', 'member_id': 'member', 'expert_account_id': 'expert',
                                     'expert_id': 'listing', 'channel': 'now', 'past_channels': ['before']})
    database.direct_messages.insert_many([{'channel': channel, 'sender': 'member', 'mutation_id': channel}
                                          for channel in ('now', 'before')])
    database.expert_applications.insert_one({'_id': 'expert'})
    database.dev_roles.insert_one({'_id': 'expert', 'role': 'reviewer'})
    database.reports.insert_one({'_id': 'report', 'reporter_id': 'expert', 'mutation_id': 'm'})
    database.wallets.insert_one({**new_wallet('member'), 'version': 1, 'bookings': [
        booking('expert', 'accepted', 3), booking('expert', 'accepted', -3)]})

    socials.delete_account('expert')
    socials.delete_account('expert')

    for name in ('experts', 'schedules', 'saved_experts', 'connections', 'direct_messages', 'expert_applications', 'reports', 'dev_roles'):
        assert database[name].count_documents({}) == 0, name
    wallet = database.wallets.find_one({'_id': 'member'})
    assert [item['status'] for item in wallet['bookings']] == ['declined', 'accepted']
    assert {(item['expert_name'], item['meeting_url']) for item in wallet['bookings']} == {('Deleted account', None)}


def test_deleting_a_member_erases_their_profile_photo_and_peer_links(socials_database):
    database = socials_database
    for name in database.list_collection_names():
        database[name].delete_many({})
    socials = Socials(database)
    database.member_profiles.insert_one({'_id': 'member_leaving', 'account_id': 'leaving', 'name': 'Leaving Member',
                                         'headline': 'Analyst', 'photo': 'data:image/jpeg;base64,AA==',
                                         'experiences': [{'role': 'Analyst', 'company': 'Example', 'dates': '', 'description': ''}],
                                         'discoverable': True, 'version': 1})
    database.member_profiles.insert_one({'_id': 'member_staying', 'account_id': 'staying', 'name': 'Staying Member',
                                         'headline': '', 'photo': None, 'experiences': [], 'discoverable': True, 'version': 1})
    database.saved_experts.insert_one({'member_id': 'staying', 'expert_id': 'member_leaving'})
    database.connections.insert_one({'_id': 'peer', 'member_id': 'staying', 'expert_account_id': 'leaving',
                                     'expert_id': 'member_leaving', 'channel': 'peer', 'past_channels': []})
    database.direct_messages.insert_one({'channel': 'peer', 'sender': 'leaving', 'mutation_id': 'peer'})

    socials.delete_account('leaving')

    assert database.member_profiles.find_one({'account_id': 'leaving'}) is None
    assert database.member_profiles.count_documents({'account_id': 'staying'}) == 1
    for name in ('saved_experts', 'connections', 'direct_messages'):
        assert database[name].count_documents({}) == 0, name
