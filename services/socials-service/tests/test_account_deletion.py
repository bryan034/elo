from datetime import UTC, datetime, timedelta

from app.bookings import Socials, new_wallet


def booking(expert_account, status, days):
    return {'id': f'{status}{days}', 'slot_id': 'missing', 'expert_account_id': expert_account, 'status': status,
            'version': 1, 'credits': 2, 'starts_at': datetime.now(UTC) + timedelta(days=days),
            'expert_name': 'Departing Expert', 'meeting_url': 'https://meet.example.test/room', 'release_pending': False}


def test_a_departing_expert_is_removed_and_members_are_refunded(socials_database):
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
    database.reports.insert_one({'_id': 'report', 'reporter_id': 'expert', 'mutation_id': 'm'})
    database.wallets.insert_one({**new_wallet('member'), 'version': 1, 'bookings': [
        booking('expert', 'accepted', 3), booking('expert', 'accepted', -3)]})

    socials.delete_account('expert')
    socials.delete_account('expert')

    for name in ('experts', 'schedules', 'saved_experts', 'connections', 'direct_messages', 'expert_applications', 'reports'):
        assert database[name].count_documents({}) == 0, name
    wallet = database.wallets.find_one({'_id': 'member'})
    assert wallet['credits'] == 2
    assert [item['status'] for item in wallet['bookings']] == ['declined', 'accepted']
    assert {(item['expert_name'], item['meeting_url']) for item in wallet['bookings']} == {('Deleted account', None)}
