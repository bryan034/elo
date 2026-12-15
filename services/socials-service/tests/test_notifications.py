import asyncio
import json
from datetime import UTC, datetime

import httpx
import pytest
from fastapi.testclient import TestClient

from app.bookings import Socials
from app.main import create_app
from app.notifications import Notifications, when
from tests.test_bookings import EXPERT, OPERATOR, OWNER, Sessions, call, decide, expert, key, ok, request_body, slot
from tests.test_messages import command, setup
from tests.test_network import decision

TOKEN = 'synthetic-notification-token'


class Recorder:
    def __init__(self, status=201, error=None):
        self.calls = []
        self.status = status
        self.error = error

    def __call__(self, request):
        self.calls.append({'token': request.headers.get('x-notification-token'), 'url': str(request.url),
                           'body': json.loads(request.content)})
        if self.error:
            raise self.error
        return httpx.Response(self.status, json={})

    def bodies(self):
        return [call['body'] for call in self.calls]


@pytest.fixture
def notified(socials_database):
    def start(recorder, token=TOKEN):
        http = httpx.AsyncClient(transport=httpx.MockTransport(recorder))
        app = create_app(store=Socials(socials_database), upstream=Sessions(), operator_ids={OPERATOR}, recover=False,
                         notifications=Notifications(http, url='http://notification.test', token=token))
        return TestClient(app)
    yield start
    for collection in socials_database.list_collection_names():
        socials_database[collection].delete_many({})


def booked(client):
    expert(client)
    return ok(call(client, 'POST', '/bookings', body=request_body(slot(client))))


def test_a_chat_request_notifies_the_expert_and_acceptance_notifies_the_member(notified):
    recorder = Recorder()
    with notified(recorder) as client:
        booking = booked(client)
        assert booking['status'] == 'requested'
        accepted = ok(decide(client, booking, 'accept'))
    requested, confirmed = recorder.bodies()
    starts = when(datetime.fromisoformat(booking['starts_at']))
    assert requested == {
        'account_id': EXPERT, 'section': 'network', 'title': 'New coffee chat request',
        'body': f'Lee asked for a 30-minute chat on {starts} (Singapore time).', 'action_label': 'View booking',
        'link': '/chats-socials?tab=expert', 'dedupe_key': f"socials:booking-requested:{booking['id']}",
    }
    assert confirmed == {
        'account_id': OWNER, 'section': 'network', 'title': 'Coffee chat confirmed',
        'body': f'Rao accepted your chat on {starts} (Singapore time).', 'action_label': 'View booking',
        'link': f"/chats-socials?tab=coffee#booking-{accepted['id']}", 'dedupe_key': f"socials:booking-accepted:{booking['id']}",
    }
    assert {(call['token'], call['url']) for call in recorder.calls} == {(TOKEN, 'http://notification.test/internal/v1/notifications')}


def test_replays_and_declines_send_nothing_more(notified):
    recorder = Recorder()
    with notified(recorder) as client:
        expert(client)
        body = request_body(slot(client))
        booking = ok(call(client, 'POST', '/bookings', body=body))
        assert ok(call(client, 'POST', '/bookings', body=body))['id'] == booking['id']
        assert ok(decide(client, booking, 'decline'))['status'] == 'declined'
    assert [item['dedupe_key'] for item in recorder.bodies()] == [f"socials:booking-requested:{booking['id']}"]


def test_a_message_notifies_the_other_participant_with_a_short_preview(notified):
    recorder = Recorder()
    with notified(recorder) as client:
        item, url = setup(client)
        intro = command('Hello ' + 'there ' * 40)
        first = ok(call(client, 'POST', url + '/messages', body=intro))
        ok(call(client, 'POST', url + '/messages', body=intro))
        ok(call(client, 'POST', f"/connections/{item['id']}/decision", EXPERT, decision(item)))
        answer = ok(call(client, 'POST', url + '/messages', EXPERT, command('Happy to help.', 2)))
    to_expert, to_member = recorder.bodies()
    assert (to_expert['account_id'], to_expert['title'], to_expert['action_label']) == (EXPERT, 'New message from Lee', 'Open chat')
    assert len(to_expert['body']) == 140 and to_expert['body'].endswith('…') and to_expert['body'].startswith('Hello there')
    assert to_expert['link'] == f"/chats-socials?tab=messages&thread={item['id']}"
    assert to_expert['dedupe_key'] == f"socials:message:{first['id']}"
    assert (to_member['account_id'], to_member['title'], to_member['body']) == (OWNER, 'New message from Rao', 'Happy to help.')
    assert to_member['dedupe_key'] == f"socials:message:{answer['id']}" and to_member['section'] == 'network'


def test_a_blank_token_sends_nothing(notified):
    recorder = Recorder()
    with notified(recorder, token=' ') as client:
        assert booked(client)['status'] == 'requested'
    assert recorder.calls == []
    asyncio.run(Notifications(None, token='').send({}))


@pytest.mark.parametrize('recorder', [Recorder(error=httpx.ConnectTimeout('slow')), Recorder(status=503)])
def test_a_failed_notification_keeps_the_saved_change(notified, recorder, caplog):
    with caplog.at_level('WARNING'), notified(recorder) as client:
        booking = booked(client)
        assert ok(decide(client, booking, 'accept'))['status'] == 'accepted'
        assert [item['status'] for item in ok(call(client, 'GET', '/workspace'))['bookings']] == ['accepted']
    assert len(recorder.calls) == 2
    assert 'Notification' in caplog.text and 'Lee' not in caplog.text


def test_singapore_time_is_shown_in_twelve_hour_format():
    assert when(datetime(2030, 1, 7, 2, 5, tzinfo=UTC)) == 'Mon 7 Jan, 10:05 am'
    assert when(datetime(2030, 1, 7, 4, 30)) == 'Mon 7 Jan, 12:30 pm'
