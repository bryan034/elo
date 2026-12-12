"""Changing single tasks from the adviser chat."""
from datetime import timedelta

import pytest
from elo_shared.runtime import Problem

from app.planning.chat_tasks import SESSION_LIMIT, apply_action, chat_sessions
from app.planning.sessions import calendar
from app.schemas.roadmap import TaskAction
from planner_fixtures import NOW, assignment, settings
from test_planner_flow import PREFIX, H, Clock, Scripted, accepted, chat, client_for, configure, long_draft, post, week_draft


def acts(*actions, **changes):
    return {'reply': 'On it.', 'settings': {}, 'task_actions': list(actions), **changes}


def scripted(*chats):
    return Scripted([long_draft()], chats=chats, weeks=[week_draft([assignment()])])


def said(state): return state['messages'][-1]['content']
def sessions(state): return state['planner']['active_sessions']
def named(state, title): return [row for row in sessions(state) if row['title'] == title]
def seeded(state): return named(state, 'Write one tested endpoint')[0]


def ask(client, model, state, action, **changes):
    model.chats.append(acts(action, **changes))
    state = chat(client, state, 'Change my tasks.')
    assert state['operation']['status'] == 'succeeded', state['operation']
    return state


def test_an_added_task_without_a_time_takes_the_first_free_start_today():
    model = scripted()
    with client_for(model) as client:
        before = accepted(client, extra_time=True)
        times = client.post(PREFIX + '/sessions/free-times', headers=H, json={'duration_minutes': 45}).json()
        first = times['days'][0]['starts'][0]
        state = ask(client, model, before, {'kind': 'add', 'title': 'Revise ML model evaluation', 'date': '2030-01-09',
                                            'skills': ['Python', 'Unknown skill']})
        assert said(state) == f'On it.\n\nI’ve added “Revise ML model evaluation” on Wed 9 Jan at {first} (45 min).'
        added = named(state, 'Revise ML model evaluation')[0]
        assert (added['date'], added['start_time'], added['duration_minutes'], added['origin']) == ('2030-01-09', first, 45, 'user')
        assert [skill['name'] for skill in added['skills']] == ['Python']
        assert state['planner']['active']['id'] != before['planner']['active']['id']
        assert client.get('/api/v1/roadmaps/history/' + state['planner']['active']['id'], headers=H).status_code == 200
        assert model.sent('ChatTurn')[-1]['sessions'] == [{name: seeded(before)[name] for name in
            ('id', 'task_id', 'title', 'date', 'start_time', 'duration_minutes', 'status', 'missed')}]


def test_an_added_task_on_a_day_with_no_free_start_is_an_anytime_task():
    model = scripted()
    with client_for(model) as client:
        state = ask(client, model, accepted(client), {'kind': 'add', 'title': 'Read about ML', 'date': '2030-01-12', 'duration_minutes': 30})
        assert said(state).endswith('I’ve added “Read about ML” on Sat 12 Jan at any time that day (30 min).')
        assert (named(state, 'Read about ML')[0]['start_time'], named(state, 'Read about ML')[0]['date']) == (None, '2030-01-12')


def test_a_session_moves_to_the_first_free_start_and_fails_on_a_day_without_one():
    model = scripted()
    with client_for(model) as client:
        state = accepted(client)
        ident = seeded(state)['id']
        state = ask(client, model, state, {'kind': 'move', 'session_id': ident, 'date': '2030-01-16'})
        assert said(state) == 'On it.\n\nI’ve moved “Write one tested endpoint” to Wed 16 Jan at 19:00.'
        assert (seeded(state)['date'], seeded(state)['start_time']) == ('2030-01-16', '19:00')
        blocked = ask(client, model, state, {'kind': 'move', 'session_id': ident, 'date': '2030-01-12'})
        assert said(blocked).endswith('I couldn’t move “Write one tested endpoint”: There’s no free time on Sat 12 Jan for it. Choose another day or give a time.')
        assert blocked['planner']['active'] == state['planner']['active']


@pytest.mark.parametrize('kind,sentence', [('remove', 'I’ve removed'), ('complete', 'I’ve marked')])
def test_a_session_is_removed_or_completed(kind, sentence):
    model = scripted()
    with client_for(model) as client:
        state = accepted(client)
        state = ask(client, model, state, {'kind': kind, 'session_id': seeded(state)['id']})
        assert sentence in said(state) and '“Write one tested endpoint”' in said(state)
        task = state['planner']['active']['editable_tasks'][0]
        assert (task['removed'], task['status']) == ((True, 'not_started') if kind == 'remove' else (False, 'completed'))


def test_completing_one_session_of_a_two_session_task_leaves_the_other_open():
    model = scripted()
    with client_for(model) as client:
        state = accepted(client)
        slots = [{'date': day, 'start_time': '19:00', 'duration_minutes': 30} for day in ('2030-01-09', '2030-01-16')]
        state = post(client, '/tasks/edit', state, task_id=seeded(state)['task_id'], changes={'schedule': slots})
        state = ask(client, model, state, {'kind': 'complete', 'session_id': sessions(state)[0]['id']})
        assert [row['status'] for row in sessions(state)] == ['completed', 'scheduled']


def test_only_a_missed_session_is_skipped():
    model = scripted()
    clock = Clock()
    with client_for(model, clock=clock) as client:
        state = accepted(client)
        ident = seeded(state)['id']
        early = ask(client, model, state, {'kind': 'skip', 'session_id': ident})
        assert said(early).endswith('I couldn’t skip “Write one tested endpoint”: Only a missed session can be skipped.')
        clock.now = NOW + timedelta(days=1)
        state = ask(client, model, early, {'kind': 'skip', 'session_id': ident})
        assert said(state) == 'On it.\n\nI’ve skipped “Write one tested endpoint”.' and sessions(state) == []


def test_a_failed_action_does_not_stop_the_others_and_no_week_or_outline_is_replanned():
    model = scripted()
    with client_for(model) as client:
        state = accepted(client)
        model.chats.append(acts(
            {'kind': 'add', 'title': 'Practise SQL joins', 'date': '2030-01-16'},
            {'kind': 'remove', 'session_id': 'not-a-session'},
            {'kind': 'complete', 'session_id': seeded(state)['id']},
            week_replan={'week_start': '2030-01-07', 'instruction': 'Add more ML.'}, revision_instruction='Add more ML.'))
        state = chat(client, state, 'Add SQL, remove that one and finish the endpoint.')
        assert said(state) == ('On it.\n\nI’ve added “Practise SQL joins” on Wed 16 Jan at 19:00 (45 min).\n'
                               'I couldn’t remove that task: This task was not found in your active roadmap.\n'
                               'I’ve marked “Write one tested endpoint” as done.')
        assert named(state, 'Practise SQL joins') and seeded(state)['status'] == 'completed'
        assert model.schemas == ['OutlineDraft', 'WeekDraft', 'TaskDesignBatch', 'ChatTurn']


def test_without_a_roadmap_no_task_is_changed():
    model = Scripted(chats=[acts({'kind': 'add', 'title': 'Revise ML', 'date': '2030-01-09'})])
    with client_for(model) as client:
        state = chat(client, configure(client), 'Add a task today.')
        assert said(state).startswith('On it.') and said(state).endswith('You need a roadmap first, so I haven’t changed any tasks.')
        assert state['planner']['active'] is None and 'sessions' not in model.sent('ChatTurn')[0]


def active_plan(client):
    return accepted(client)['planner']['active']


def test_a_retried_add_creates_one_task():
    with client_for(scripted()) as client:
        plan = active_plan(client)
    action = TaskAction(kind='add', title='Revise ML', date='2030-01-16')
    first = apply_action(plan, calendar(plan, NOW), {}, 'retried-task', action, set())
    again = apply_action(plan, calendar(plan, NOW), {}, 'retried-task', action, set())
    assert first == again and [task['id'] for task in plan['editable_tasks']].count('retried-task') == 1


def test_the_session_list_is_capped_and_keeps_the_coming_days_over_old_missed_work():
    with client_for(scripted()) as client:
        plan = active_plan(client)
    original = plan['editable_tasks'][0]

    def copies(count, day):
        return [{**original, 'id': f'{day}-{n}', 'schedule': [{'date': day, 'start_time': '19:00', 'duration_minutes': 30}]} for n in range(count)]

    plan['editable_tasks'] = copies(SESSION_LIMIT, '2030-01-02') + copies(2, '2030-01-22') + copies(1, '2030-01-23')
    found = chat_sessions({**plan, 'config': settings()}, NOW)
    assert len(found) == SESSION_LIMIT and [row['date'] for row in found[-2:]] == ['2030-01-22', '2030-01-22']
    assert '2030-01-23' not in {row['date'] for row in found}


def test_the_session_list_leaves_out_tasks_the_account_cannot_see():
    with client_for(scripted()) as client:
        plan = active_plan(client)
    original = plan['editable_tasks'][0]
    plan['editable_tasks'] = [{**original, 'id': name, 'schedule': [{'date': '2030-01-10', 'start_time': '19:00', 'duration_minutes': 30}]}
                              for name in ('open', 'locked')]
    found = chat_sessions({**plan, 'config': settings()}, NOW, lambda task: task['id'] != 'locked')
    assert {row['task_id'] for row in found} == {'open'}


@pytest.mark.parametrize('action', [{'kind': 'add', 'date': '2030-01-09'}, {'kind': 'add', 'title': 'Revise ML'},
                                    {'kind': 'move', 'session_id': 'one'}, {'kind': 'skip'}])
def test_an_action_missing_what_its_kind_needs_fails_alone(action):
    with pytest.raises(Problem) as error:
        apply_action({}, None, None, 'task-id', TaskAction(**action), set())
    assert error.value.status == 422
