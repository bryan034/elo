from datetime import UTC, datetime

from app.notifications import chat_accepted, chat_requested, message_sent


def test_each_notice_names_the_preference_it_belongs_to():
    booking = {'id': 'b1', 'expert_account_id': 'expert', 'member_name': 'Member', 'expert_name': 'Expert',
               'duration_minutes': 30, 'starts_at': datetime(2030, 1, 7, 2, tzinfo=UTC)}
    connection = {'_id': 'c1', 'expert_account_id': 'expert', 'member_id': 'member'}
    assert chat_requested(booking)['kind'] == 'chat_requested'
    assert chat_accepted('member', booking)['kind'] == 'chat_accepted'
    message = message_sent(connection, 'member', 'Member', {'_id': 'm1', 'text': 'Hello'})
    assert message['kind'] == 'direct_message' and message['account_id'] == 'expert'
