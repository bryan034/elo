"""Pip carrying out roadmap and application actions through the owning services (synthetic data)."""
import json
from datetime import date, timedelta
import httpx
import pytest
from app.ai.errors import AIError
from app.ai.pip_route import PipActionRequest, PipRoute
from app.workflows import pip_context
from tests.pip_upstreams import APPLICATIONS, Services, session, today, workspace
from tests.test_pip_route import AUTH, ROUTE, FakeAI, answers, client, decisions_client, sent_context

APPLICATION = '/api/v1/jobs/applications/application-secret-id'


def day(offset=1):
    return date.fromisoformat(today()) + timedelta(days=offset)


def spoken(value):
    return f'{value:%a} {value.day} {value:%b}'


def free(starts, on=None):
    return {'version': 7, 'today': today(), 'days': [{'date': (on or day()).isoformat(), 'rest_day': False,
        'kind': 'study' if starts else 'none', 'starts': starts}]}


class Writes(Services):
    """Answers writes from a queue per path; a number is a status, a tuple a status and body, an exception is raised."""
    def __init__(self, replies=None, **bodies):
        super().__init__(**bodies)
        self.replies = {path: list(queue) for path, queue in (replies or {}).items()}
        self.writes = []

    def handle(self, request):
        if request.method == 'GET':
            return super().handle(request)
        assert request.headers['authorization'] == AUTH['Authorization']
        path = request.url.path.removeprefix('/api/v1/roadmaps/planner/')
        self.writes.append((request.method, path, json.loads(request.content)))
        reply = self.replies[path].pop(0)
        if isinstance(reply, Exception):
            raise reply
        if isinstance(reply, tuple):
            return httpx.Response(reply[0], json=reply[1])
        return httpx.Response(200, json=reply)


def act(services, *actions):
    ai = FakeAI(PipRoute(target=None, reply='I will try that.', actions=[PipActionRequest(**item) for item in actions]))
    with client(ai, services) as http:
        response = http.post(ROUTE, json={'message': 'Please do that'}, headers=AUTH)
        assert response.status_code == 200, response.text
        body = response.json()
        saved = http.get(f'/api/v1/career/pip/chats/{body["chat"]["id"]}', headers=AUTH).json()['messages']
    return body, saved, ai


def test_add_task_takes_the_first_free_time_and_posts_with_the_workspace_version():
    services = Writes({'sessions/free-times': [free(['19:00', '19:15'])], 'sessions/add': [{'version': 8}]})
    body, saved, _ = act(services, {'kind': 'add_task', 'title': 'Revise ML model evaluation', 'date': day().isoformat(),
        'skills': ['SQL']})
    summary = f'Added “Revise ML model evaluation” on {spoken(day())} at 19:00.'
    assert body['actions'] == [{'kind': 'add_task', 'status': 'done', 'summary': summary, 'service': 'roadmap'}]
    assert body['reply'] == 'I will try that.' and body['destination'] is None
    assert [item['content'] for item in saved] == ['Please do that', f'I will try that.\n\n{summary}']
    (_, first, times), (method, second, added) = services.writes
    assert (first, times) == ('sessions/free-times', {'duration_minutes': 45, 'session_id': None})
    assert (method, second) == ('POST', 'sessions/add')
    assert added.pop('mutation_id') and added == {'expected_version': 7, 'session': {'title': 'Revise ML model evaluation',
        'completion_criterion': '', 'skills': ['SQL'], 'date': day().isoformat(), 'start_time': '19:00', 'duration_minutes': 45}}


def test_add_task_without_a_free_time_is_added_for_any_time():
    services = Writes({'sessions/free-times': [free([])], 'sessions/add': [{'version': 8}]})
    body, _, _ = act(services, {'kind': 'add_task', 'title': 'Read about indexes', 'date': day().isoformat(),
        'duration_minutes': 60})
    assert body['actions'][0]['summary'] == f'Added “Read about indexes” on {spoken(day())}, any time.'
    assert services.writes[-1][2]['session']['start_time'] is None


def test_versions_chain_across_actions_and_each_action_has_its_own_mutation_id():
    services = Writes({'sessions/move': [{'version': 8}], 'tasks/status': [{'version': 9}], 'tasks/remove': [{'version': 10}],
        'sessions/skip': [{'version': 11}]}, roadmaps=workspace([
            session('Practise SQL joins', today(), id='s1', task_id='t1'),
            session('Read about indexing', '2000-01-01', id='s2', task_id='t2', missed=True)]))
    body, _, _ = act(services, {'kind': 'move_task', 'session_id': 's1', 'date': day().isoformat(), 'start_time': '20:00'},
        {'kind': 'complete_task', 'session_id': 's1'}, {'kind': 'remove_task', 'session_id': 's1'},
        {'kind': 'skip_task', 'session_id': 's2'})
    assert [item['summary'] for item in body['actions']] == [f'Moved “Practise SQL joins” to {spoken(day())} at 20:00.',
        'Marked “Practise SQL joins” as done.', 'Removed “Practise SQL joins” from your roadmap.',
        'Skipped the missed session “Read about indexing”.']
    sent = [dict(payload) for _, _, payload in services.writes]
    mutations = [payload.pop('mutation_id') for payload in sent]
    assert len(set(mutations)) == 4
    assert sent == [{'expected_version': 7, 'moves': [{'session_id': 's1', 'date': day().isoformat(), 'start_time': '20:00'}]},
        {'expected_version': 8, 'task_id': 't1', 'status': 'completed', 'session_id': 's1'},
        {'expected_version': 9, 'task_id': 't1'}, {'expected_version': 10, 'session_id': 's2'}]


def test_move_without_a_time_uses_that_sessions_free_time_or_fails():
    services = Writes({'sessions/free-times': [free(['18:00']), free([])], 'sessions/move': [{'version': 8}]})
    move = {'kind': 'move_task', 'session_id': 'session-secret-id', 'date': day().isoformat()}
    body, _, _ = act(services, move, move)
    assert [item['status'] for item in body['actions']] == ['done', 'failed']
    assert body['actions'][1]['summary'] == (
        f'Couldn’t move “Practise SQL joins”: I found no free time on {spoken(day())}. Tell me a start time.')
    assert services.writes[0][2] == {'duration_minutes': 45, 'session_id': 'session-secret-id'}
    assert [path for _, path, _ in services.writes] == ['sessions/free-times', 'sessions/move', 'sessions/free-times']


@pytest.mark.parametrize('action,summary', [
    ({'kind': 'remove_task', 'session_id': 'invented'},
        'Couldn’t remove that task: it isn’t among your upcoming or missed sessions.'),
    ({'kind': 'move_task', 'session_id': 'invented', 'date': '2027-01-01'},
        'Couldn’t move that task: it isn’t among your upcoming or missed sessions.'),
    ({'kind': 'application_status', 'application_id': 'closed-id', 'status': 'applied'},
        'Couldn’t update that application: it isn’t among your open applications.'),
    ({'kind': 'add_task', 'title': 'Revise SQL'}, 'Couldn’t add “Revise SQL”: I need a date for it.'),
    ({'kind': 'add_task', 'title': 'Revise SQL', 'date': '2027-02-30'}, 'Couldn’t add “Revise SQL”: that isn’t a valid date.')])
def test_unlisted_ids_and_missing_details_fail_without_a_call(action, summary):
    services = Writes()
    body, _, _ = act(services, action)
    assert body['actions'][0]['status'] == 'failed' and body['actions'][0]['summary'] == summary
    assert services.writes == []


@pytest.mark.parametrize('reply,reason', [
    ((409, {'detail': 'This was updated somewhere else.', 'code': 'conflict'}), 'This was updated somewhere else.'),
    ((422, {'detail': [{'msg': 'synthetic'}]}), 'elo couldn’t accept that change.'),
    ((500, {'detail': 'x' * 20000}), 'elo couldn’t accept that change.'),
    (httpx.ReadTimeout('synthetic'), 'I couldn’t confirm the change. Check your Roadmap before trying again.'),
    (httpx.ConnectError('synthetic'), 'I couldn’t confirm the change. Check your Roadmap before trying again.')])
def test_a_failed_write_is_reported_and_later_actions_still_run(reply, reason):
    services = Writes({'tasks/status': [reply], 'tasks/remove': [{'version': 8}]})
    body, saved, _ = act(services, {'kind': 'complete_task', 'session_id': 'session-secret-id'},
        {'kind': 'remove_task', 'session_id': 'session-secret-id'})
    failed, done = body['actions']
    assert failed == {'kind': 'complete_task', 'status': 'failed', 'service': 'roadmap',
        'summary': f'Couldn’t finish “Practise SQL joins”: {reason}'}
    assert done['status'] == 'done' and services.writes[-1][2]['expected_version'] == 7
    assert failed['summary'] in saved[-1]['content'] and done['summary'] in saved[-1]['content']


def test_a_failed_free_time_check_does_not_add_the_task():
    services = Writes({'sessions/free-times': [(503, {'detail': 'synthetic'})]})
    body, _, _ = act(services, {'kind': 'add_task', 'title': 'Revise SQL', 'date': day().isoformat()})
    assert body['actions'][0]['status'] == 'failed' and [path for _, path, _ in services.writes] == ['sessions/free-times']


def test_application_status_is_patched_with_the_listed_version_and_chained():
    services = Writes({APPLICATION: [{'version': 4}, {'version': 5}]})
    change = {'kind': 'application_status', 'application_id': 'application-secret-id', 'status': 'interviewing'}
    body, _, _ = act(services, change, {**change, 'status': 'offer'})
    assert body['actions'][0] == {'kind': 'application_status', 'status': 'done', 'service': 'jobs',
        'summary': 'Updated your application for “Data Analyst” at Synthetic Pte Ltd to interviewing.'}
    assert services.writes == [('PATCH', APPLICATION, {'expected_version': 3, 'status': 'interviewing'}),
        ('PATCH', APPLICATION, {'expected_version': 4, 'status': 'offer'})]


def test_an_unread_roadmap_blocks_its_actions_only():
    services = Writes({APPLICATION: [{'version': 4}]}, roadmaps=500)
    body, _, _ = act(services, {'kind': 'add_task', 'title': 'Revise SQL', 'date': day().isoformat()},
        {'kind': 'application_status', 'application_id': 'application-secret-id', 'status': 'offer'})
    assert [item['status'] for item in body['actions']] == ['failed', 'done']
    assert body['actions'][0]['summary'] == 'Couldn’t add “Revise SQL”: I couldn’t read your roadmap just now.'


def test_the_model_sees_only_the_ids_it_may_act_on():
    sessions = [session('Today', today(), id='now'), session('Edge', day(13).isoformat(), id='edge'),
        session('Later', day(14).isoformat(), id='later'), session('Missed', '2000-01-01', id='missed', missed=True),
        session('Finished long ago', '2000-01-02', id='old', status='completed')]
    _, _, ai = act(Writes(roadmaps=workspace(sessions)))
    listed = sent_context(ai)['actionable']
    assert [(item['id'], item['status']) for item in listed['sessions']] == [
        ('missed', 'missed'), ('now', 'scheduled'), ('edge', 'scheduled')]
    assert all('task_id' not in item for item in listed['sessions'])
    assert listed['applications'] == [{'id': APPLICATIONS['items'][0]['id'], 'title': 'Data Analyst',
        'company': 'Synthetic Pte Ltd', 'status': 'applied', 'version': 3}]


def test_listed_sessions_are_capped_and_keep_room_for_missed_ones():
    sessions = [session('Next', today(), id=f'next-{number}') for number in range(60)]
    sessions += [session('Missed', f'2000-01-{number:02d}', id=f'missed-{number}', missed=True) for number in range(1, 21)]
    listed = pip_context.actionable_sessions(sessions, day(0))
    ids = [item['id'] for item in listed]
    assert len(ids) == 40 and sum(item.startswith('missed') for item in ids) == 15
    assert 'missed-20' in ids and 'missed-1' not in ids


@pytest.mark.parametrize('decided', [True, False])
def test_the_page_guide_never_drops_actions(monkeypatch, decided):
    decisions = decisions_client(monkeypatch, answers('page_help'))[0] if decided else None
    services = Writes({'tasks/status': [{'version': 8}]})
    ai = FakeAI(PipRoute(intent='page_help', target=None, reply='On it.',
        actions=[PipActionRequest(kind='complete_task', session_id='session-secret-id')]))
    with client(ai, services, decisions_client=decisions) as http:
        body = http.post(ROUTE, json={'message': 'Tick off SQL here', 'path': '/roadmap'}, headers=AUTH).json()
    assert body['reply'] == 'On it.' and body['offer'] is None
    assert [item['status'] for item in body['actions']] == ['done']


def test_a_failed_model_call_runs_nothing():
    services = Writes()
    with client(FakeAI(error=AIError('unavailable', True)), services) as http:
        body = http.post(ROUTE, json={'message': 'Remove my SQL task'}, headers=AUTH).json()
    assert body['actions'] == [] and services.writes == []


def curated(version=8, message='Planned two SQL sessions.', tasks=None):
    tasks = [{'task_id': 't9', 'title': 'Practise window functions', 'date': day().isoformat(), 'start_time': '19:00',
        'duration_minutes': 45}] if tasks is None else tasks
    return {'version': version, 'message': message, 'curated': tasks}


PLAN = {'kind': 'plan_task', 'request': 'Help me practise SQL'}


def test_plan_task_sends_the_request_and_dates_and_reports_the_planners_message():
    services = Writes({'tasks/curate': [curated(8), curated(9, 'Planned one more.')]})
    body, saved, _ = act(services, {**PLAN, 'dates': [day(2).isoformat(), day().isoformat(), day().isoformat()]}, PLAN)
    assert body['actions'][0] == {'kind': 'plan_task', 'status': 'done', 'service': 'roadmap',
        'summary': 'Planned two SQL sessions.'}
    assert saved[-1]['content'] == 'I will try that.\n\nPlanned two SQL sessions.\nPlanned one more.'
    assert [(method, path) for method, path, _ in services.writes] == [('POST', 'tasks/curate')] * 2
    sent = [dict(payload) for _, _, payload in services.writes]
    assert len({payload.pop('mutation_id') for payload in sent}) == 2
    assert sent == [{'expected_version': 7, 'request': 'Help me practise SQL',
        'dates': [day().isoformat(), day(2).isoformat()]},
        {'expected_version': 8, 'request': 'Help me practise SQL', 'dates': []}]


def test_plan_task_without_a_message_lists_what_was_curated():
    body, _, _ = act(Writes({'tasks/curate': [curated(message='')]}), PLAN)
    assert body['actions'][0]['summary'] == f'Planned “Practise window functions” on {spoken(day())} at 19:00.'


def test_plan_task_that_curates_nothing_is_not_reported_as_done():
    services = Writes({'tasks/curate': [curated(message='Those days are already full.', tasks=[])]})
    body, _, _ = act(services, PLAN)
    assert body['actions'][0] == {'kind': 'plan_task', 'status': 'failed', 'service': 'roadmap',
        'summary': 'Couldn’t plan that: Those days are already full.'}


@pytest.mark.parametrize('status,code,detail', [
    (422, 'past_date', 'Choose today or a later date.'),
    (409, 'version_conflict', 'This was updated somewhere else.')])
def test_a_rejected_plan_explains_why(status, code, detail):
    body, _, _ = act(Writes({'tasks/curate': [(status, {'detail': detail, 'code': code})]}), PLAN)
    assert body['actions'][0]['status'] == 'failed'
    assert body['actions'][0]['summary'] == f'Couldn’t plan that: {detail}'


def test_a_free_plan_curation_refusal_is_shown_verbatim():
    detail = 'Free can plan 12 Dec to 11 Jan. Tell me the task, its steps and the date and I’ll add it as you describe.'
    body, _, _ = act(Writes({'tasks/curate': [(402, {'detail': detail, 'code': 'premium_required'})]}), PLAN)
    assert body['actions'][0] == {'kind': 'plan_task', 'status': 'failed', 'service': 'roadmap', 'summary': detail}


def test_a_payment_required_refusal_without_a_detail_keeps_the_prefix():
    body, _, _ = act(Writes({'tasks/curate': [(402, {'code': 'premium_required'})]}), PLAN)
    assert body['actions'][0]['summary'] == 'Couldn’t plan that: elo couldn’t accept that change.'


@pytest.mark.parametrize('action,reason', [
    ({'kind': 'plan_task'}, 'I need to know what to plan.'),
    ({**PLAN, 'dates': ['2027-02-30']}, 'that isn’t a valid date.')])
def test_an_unusable_plan_request_is_not_sent(action, reason):
    services = Writes()
    body, _, _ = act(services, action)
    assert body['actions'][0]['summary'] == f'Couldn’t plan that: {reason}'
    assert services.writes == []


def test_only_curation_gets_the_longer_write_timeout():
    services = Writes({'tasks/curate': [curated()], 'tasks/remove': [{'version': 9}]})
    timeouts, handle = [], services.handle

    def record(request):
        if request.method == 'POST':
            timeouts.append(request.extensions['timeout']['read'])
        return handle(request)

    services.handle = record
    act(services, PLAN, {'kind': 'remove_task', 'session_id': 'session-secret-id'})
    assert timeouts == [180, 15]
