from datetime import UTC, datetime, timedelta

from app.bookings import Socials, new_wallet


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
