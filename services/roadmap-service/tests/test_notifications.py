"""Roadmap's in-app notifications: a planned week, a Pip adviser reply and a growing backlog, sent best effort."""
import asyncio
import json
import time
from datetime import datetime, timedelta, timezone

import httpx
from elo_shared.runtime import MemoryStore
from fastapi.testclient import TestClient
from planner_fixtures import NOW, OWNER, assignment, draft, settings
from test_planner_flow import Clock, Scripted, Sources, accepted, chat, configure, long_draft, next_window, parts, plan_week, read, week_draft
from app.clients.notifications import Notifications
from app.main import create_app
from app.planning import notices

TOKEN = 'synthetic-notification-token'


class Recorder:
    def __init__(self, status=201, error=None):
        self.calls = []
        self.status = status
        self.error = error

    def __call__(self, request):
        self.calls.append({'url': str(request.url), 'token': request.headers.get('x-notification-token'),
                           'body': json.loads(request.content)})
        if self.error:
            raise self.error
        return httpx.Response(self.status, json={})

    def bodies(self):
        return [call['body'] for call in self.calls]


def notifier(recorder, token=TOKEN):
    return Notifications(httpx.AsyncClient(transport=httpx.MockTransport(recorder)), url='http://notification.test', token=token)


def client_with(model, recorder, *, token=TOKEN, clock=None):
    sources = Sources()
    if clock:
        sources.clock = clock
    return TestClient(create_app(MemoryStore(), sources, model, clock=sources.clock, notifications=notifier(recorder, token)))


def settle(recorder, count):
    for _ in range(300):
        if len(recorder.calls) >= count:
            return
        time.sleep(.01)
    raise AssertionError(f'expected {count} notifications, got {len(recorder.calls)}')


def test_the_first_and_next_weeks_notify_once_each_and_a_revision_does_not():
    clock = Clock()
    future = lambda ctx: week_draft([*parts('new', 'Add validation', 220)], carryover=[
        {'task_id': ctx['progress']['unfinished'][0]['task_id'], 'action': 'carry', 'reason': 'Continue.'}])
    model = Scripted([long_draft()], weeks=[week_draft([assignment()]), future, week_draft([*parts('revised', 'Write request validation', 220)])])
    recorder = Recorder()
    with client_with(model, recorder, clock=clock) as client:
        state = accepted(client)
        outline_id = state['planner']['outline_active']['id']
        settle(recorder, 1)
        state = next_window(client, clock)
        assert state['operation']['status'] == 'succeeded'
        settle(recorder, 2)
        state = plan_week(client, state, '2030-01-14', revision=True)
        assert state['operation']['status'] == 'succeeded'
        time.sleep(.05)
    weeks = [body for body in recorder.bodies() if body['dedupe_key'].startswith('roadmap:week-ready:')]
    assert [body['dedupe_key'] for body in weeks] == [f'roadmap:week-ready:{outline_id}:2030-01-07', f'roadmap:week-ready:{outline_id}:2030-01-14']
    first, second = weeks
    assert (first['account_id'], first['section'], first['action_label']) == (OWNER, 'roadmap', 'Open week')
    assert first['title'] == 'Week 1 is ready' and second['title'] == 'Week 2 is ready'
    assert (first['body'], first['link']) == ('Pip planned 1 session for 9 Jan to 15 Jan.', '/roadmap?view=week&date=2030-01-09')
    assert (second['body'], second['link']) == ('Pip planned 5 sessions for 16 Jan to 22 Jan.', '/roadmap?view=week&date=2030-01-16')
    assert {call['token'] for call in recorder.calls} == {TOKEN}
    assert {call['url'] for call in recorder.calls} == {'http://notification.test/internal/v1/notifications'}


def test_a_blank_token_sends_nothing():
    recorder = Recorder()
    with client_with(Scripted([long_draft()]), recorder, token='  ') as client:
        state = accepted(client)
        assert state['planner']['week_blocks']
        time.sleep(.05)
    assert recorder.calls == []


def test_a_failing_notification_service_leaves_the_week_published(caplog):
    recorder = Recorder(error=httpx.ConnectError('refused'))
    with caplog.at_level('WARNING'), client_with(Scripted([long_draft()]), recorder) as client:
        state = accepted(client)
        settle(recorder, 1)
        state = read(client)
    assert state['operation']['status'] == 'succeeded' and state['planner']['week_blocks'][0]['status'] == 'accepted'
    assert 'notification_failed error_type=ConnectError' in caplog.text


def test_a_rejected_notification_is_logged_without_its_content(caplog):
    recorder = Recorder(status=503)
    with caplog.at_level('WARNING'), client_with(Scripted([long_draft()]), recorder) as client:
        accepted(client)
        settle(recorder, 1)
        time.sleep(.05)
    assert 'notification_rejected status=503' in caplog.text and 'Week 1' not in caplog.text


def test_an_adviser_reply_notifies_the_owner_with_a_short_preview():
    reply = 'Saved those. ' + 'Plan steadily through the week. ' * 10
    recorder = Recorder()
    with client_with(Scripted(chats=[{'reply': reply, 'settings': {}}]), recorder) as client:
        state = chat(client, configure(client), 'start at 5pm')
        settle(recorder, 1)
    message = state['messages'][-1]
    body = recorder.bodies()[0]
    assert (body['account_id'], body['section'], body['title'], body['action_label'], body['link']) == (
        OWNER, 'pip_chats', 'Pip replied', 'Open chat', '/roadmap?chat=1')
    assert body['dedupe_key'] == 'roadmap:adviser-reply:' + message['id']
    assert len(body['body']) == notices.PREVIEW_CHARS and body['body'].endswith('…') and body['body'].startswith('Saved those. Plan')


def test_missed_sessions_notify_once_per_step_with_the_earliest_missed_day():
    clock = Clock()
    recorder = Recorder()
    with client_with(Scripted([draft()]), recorder, clock=clock) as client:
        state = accepted(client)
        settle(recorder, 1)
        outline_id = state['planner']['outline_active']['id']
        planned = state['planner']['active_sessions']
        assert planned and not any(item['missed'] for item in planned)
        clock.now = datetime.fromisoformat(max(item['date'] for item in planned)).replace(tzinfo=timezone.utc) + timedelta(days=2)
        state = read(client)
        backlog = [item for item in state['planner']['active_sessions'] if item['missed']]
        settle(recorder, 2)
        read(client)
        time.sleep(.05)
    sent = [body for body in recorder.bodies() if body['dedupe_key'].startswith('roadmap:backlog:')]
    assert len(sent) == 1
    count = len(backlog)
    step = max(size for size in notices.BACKLOG_STEPS if size <= count)
    assert sent[0]['title'] == (f'{count} sessions in your backlog' if count > 1 else '1 session in your backlog')
    assert sent[0]['body'] == f'Missed since {notices.short_date(min(item["date"] for item in backlog))}.'
    assert (sent[0]['section'], sent[0]['action_label'], sent[0]['link']) == ('roadmap', 'Reschedule', '/roadmap?view=backlog')
    assert sent[0]['dedupe_key'].startswith(f'roadmap:backlog:{outline_id}:') and sent[0]['dedupe_key'].endswith(f':{step}')


def test_the_backlog_notice_names_each_step_and_none_without_missed_sessions():
    state = {'outline_active': {'id': 'outline-1'}}
    plan = {'config': settings()}
    sessions = [{'date': f'2030-01-0{day}', 'missed': True} for day in range(2, 8)] + [{'date': '2030-01-10', 'missed': False}]
    notice = notices.backlog(OWNER, state, plan, sessions, NOW)
    assert notice['title'] == '6 sessions in your backlog' and notice['body'] == 'Missed since 2 Jan.'
    assert notice['dedupe_key'].startswith('roadmap:backlog:outline-1:') and notice['dedupe_key'].endswith(':5')
    assert notices.backlog(OWNER, state, plan, sessions[-1:], NOW) is None
    assert notices.backlog(OWNER, {}, plan, sessions, NOW) is None


def test_sends_once_per_key_in_a_process_and_retries_after_a_failure():
    recorder = Recorder(status=500)
    client = notifier(recorder)
    notice = notices.notice(OWNER, 'roadmap', 'Week 1 is ready', '', None, '/roadmap', 'roadmap:week-ready:o:2030-01-07')

    async def run():
        await client.send(notice)
        recorder.status = 201
        await client.send(notice)
        await client.send(notice)
        await client.send(None)
    asyncio.run(run())
    assert len(recorder.calls) == 2


def test_adviser_reply_preview_keeps_short_replies_and_skips_missing_ones():
    row = {'messages': [{'id': 'op:reply', 'role': 'assistant', 'content': ' Done.\n\nNext: SQL. '}]}
    assert notices.adviser_reply(OWNER, row, 'op')['body'] == 'Done. Next: SQL.'
    assert notices.adviser_reply(OWNER, row, 'other') is None
