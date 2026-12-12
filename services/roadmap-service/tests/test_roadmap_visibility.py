import copy
from datetime import timedelta

from planner_fixtures import OWNER
from app.planning.visibility import active_visibility
from test_planner_flow import H, PREFIX, RESET_DAY, Clock, Scripted, Sources, accepted, client_for, later_weeks, long_draft, next_window, post, read, request

ROADMAP = '/api/v1/roadmaps'
LOCKED_WEEK = '2030-01-21'
LOCKED_TASK_ID = 'locked-task'
LOCKED_TEXT = 'Practice the hidden integration'
LOCKED_CHECKPOINT = 'Deploy the hidden integration'


def test_free_date_access_ends_even_when_the_week_brief_is_visible():
    sources = Sources('free')
    sources.premium_acc_access = '2030-01-25'
    with client_for(Scripted([long_draft()]), sources=sources) as client:
        store, active_id = with_locked_content(client)
        state = store.data[OWNER]['planner']
        clock = client.app.state.clock()
        access = active_visibility(state, {'account_type': 'free', 'premium_acc_access': '2030-01-25'}, clock)

        assert access.week_visible(LOCKED_WEEK)
        assert access.date_visible('2030-01-24')
        assert not access.date_visible('2030-01-25')
        assert not access.date_visible('2030-01-26')
        assert LOCKED_TEXT in str(get(client, '/workspace'))
        assert LOCKED_TEXT in str(get(client, '/history/' + active_id))


def get(client, path):
    response = client.get(ROADMAP + path, headers=H)
    assert response.status_code == 200, response.text
    return response.json()


def with_locked_content(client):
    accepted(client)
    store = client.app.state.store
    state = store.data[OWNER]['planner']
    outline = state['outline_active']
    week = outline['weeks'][-1]
    assert week['week_start'] == LOCKED_WEEK
    week.update(objective=LOCKED_TEXT, topic='Hidden integration', focus=[LOCKED_TEXT], planner_notes=LOCKED_TEXT)
    outline['summary'] = LOCKED_TEXT
    outline['deadline_outcome']['achievable_by_target'] = [LOCKED_TEXT]
    checkpoint = {'key': 'checkpoint-3', 'title': LOCKED_CHECKPOINT, 'date': LOCKED_WEEK}
    outline['milestones'][0]['checkpoints'] = [checkpoint]
    active = state['active']
    active['milestones'][0]['checkpoints'] = [checkpoint]
    active['summary'] = LOCKED_TEXT
    for saved in (outline, active):
        closing_plan = saved['closing_plans'][0]
        step = copy.deepcopy(closing_plan['steps'][0])
        step.update(id='locked-step', title=LOCKED_TEXT, sub_skill=LOCKED_TEXT)
        step['tasks'][0].update(id='locked-closing-task', title=LOCKED_TEXT)
        closing_plan['steps'].append(step)
    week['items'].append({
        'id': 'locked-brief', 'title': LOCKED_TEXT, 'plan_ref': outline['closing_plans'][0]['ref'],
        'step_id': 'locked-step', 'task_ids': ['locked-closing-task'], 'minutes': 60, 'done_when': LOCKED_TEXT,
    })
    locked_task = {
        **active['editable_tasks'][0],
        'id': LOCKED_TASK_ID,
        'title': LOCKED_TEXT,
        'instructions': LOCKED_TEXT,
        'week_start': LOCKED_WEEK,
        'schedule': [{'date': LOCKED_WEEK, 'start_time': '19:00', 'duration_minutes': 60}],
    }
    active['editable_tasks'].append(locked_task)
    store.results[(OWNER, active['id'])] = copy.deepcopy(active)
    return store, active['id']


def test_downgrade_redacts_workspace_history_dashboard_and_task_reads_without_changing_saved_content():
    source = Sources()
    with client_for(Scripted([long_draft()]), sources=source) as client:
        store, active_id = with_locked_content(client)
        premium = get(client, '/workspace')
        assert LOCKED_TEXT in str(premium)
        assert LOCKED_CHECKPOINT in str(get(client, '/dashboard-source'))
        assert premium['planner']['overview']['weeks'][-1]['locked'] is False

        before = copy.deepcopy(store.data[OWNER])
        snapshot = copy.deepcopy(store.results[(OWNER, active_id)])
        source.account_type = 'free'
        workspace = get(client, '/workspace')
        dashboard = get(client, '/dashboard-source')
        history = get(client, '/history/' + active_id)
        learning = get(client, '/learning')
        tasks = get(client, '/planner/tasks')
        for response in workspace, dashboard, history, learning, tasks:
            assert LOCKED_TEXT not in str(response)
            assert LOCKED_CHECKPOINT not in str(response)

        planner = workspace['planner']
        assert [week['locked'] for week in planner['overview']['weeks']] == [False, False, True]
        locked = planner['overview']['weeks'][-1]
        assert locked['start_date'] == LOCKED_WEEK and locked['end_date'] == '2030-01-27'
        assert planner['weeks'][-1]['objective'] == planner['outline_active']['weeks'][-1]['expected_outcome'] == ''
        checkpoint = dashboard['active']['milestones'][0]['checkpoints'][0]
        assert checkpoint == {'key': 'checkpoint-3', 'title': '', 'date': LOCKED_WEEK, 'reached_at': None, 'project': None, 'done_when': None, 'gap_ids': [], 'estimated_minutes': 0}
        assert LOCKED_TASK_ID not in dashboard['task_readiness']
        assert tasks['tasks'] and all(task['id'] != LOCKED_TASK_ID for task in tasks['tasks'])

        response = client.post(PREFIX + '/tasks/ask', headers=H, json={
            'task_id': LOCKED_TASK_ID, 'messages': [{'role': 'user', 'content': 'What should I do?'}],
        })
        assert response.status_code == 404 and response.json()['code'] == 'not_found'
        assert store.data[OWNER] == before
        assert store.results[(OWNER, active_id)] == snapshot

        source.account_type = 'premium'
        assert get(client, '/workspace') == premium


def test_free_reads_show_a_milestone_with_any_visible_day_and_lock_one_with_none():
    with client_for(Scripted([long_draft()]), sources=Sources('free')) as client:
        store, _ = with_locked_content(client)
        state = store.data[OWNER]['planner']
        shown = copy.deepcopy(state['active']['milestones'][0])
        for saved in (state['outline_active'], state['active']):
            later = copy.deepcopy(saved['milestones'][0])
            later.update(key='m-later', id='m-later', title=LOCKED_TEXT, demonstrable_outcome=LOCKED_TEXT,
                projected_start=LOCKED_WEEK, checkpoints=[])
            saved['milestones'].append(later)

        workspace = get(client, '/workspace')
        dashboard = get(client, '/dashboard-source')
        assert LOCKED_TEXT not in str(workspace) and LOCKED_TEXT not in str(dashboard)

        partly, locked = workspace['planner']['overview']['milestones']
        assert partly['locked'] is False and partly['name'] == shown['title']
        assert partly['outcome'] == shown['demonstrable_outcome'] and partly['gap_names']
        assert (locked['locked'], locked['name'], locked['outcome'], locked['gap_names']) == (True, '', '', [])
        for plan in workspace['planner']['active'], workspace['planner']['outline_active'], dashboard['active']:
            first, second = plan['milestones']
            assert (first['title'], first['demonstrable_outcome'], first['gap_ids']) == (
                shown['title'], shown['demonstrable_outcome'], shown['gap_ids'])
            assert (second['title'], second['demonstrable_outcome'], second['gap_ids']) == ('', '', [])
        assert dashboard['active']['milestones'][0]['checkpoints'][0]['title'] == ''


def test_a_manual_task_in_a_locked_week_is_visible_and_editable_without_unlocking_the_week():
    sources = Sources('free')
    with client_for(Scripted([long_draft()]), sources=sources) as client:
        store, _ = with_locked_content(client)
        workspace = get(client, '/workspace')
        overlap = request(client, '/sessions/add', workspace, session={
            'title': 'Review my notes', 'date': LOCKED_WEEK, 'start_time': '19:00', 'duration_minutes': 20,
        })
        assert overlap.status_code == 409 and overlap.json()['code'] == 'overlap'
        assert LOCKED_TEXT not in overlap.text
        workspace = post(client, '/sessions/add', workspace, session={
            'title': 'Review my notes', 'date': LOCKED_WEEK, 'duration_minutes': 20,
        })
        manual = next(session for session in workspace['planner']['active_sessions'] if session['origin'] == 'user')
        assert manual['date'] == LOCKED_WEEK
        assert manual['title'] == 'Review my notes'
        assert workspace['planner']['overview']['weeks'][-1]['locked'] is True
        workspace = post(client, '/sessions/save', workspace, session_id=manual['id'], changes={'title': 'Review my own notes'})
        assert workspace['planner']['overview']['weeks'][-1]['locked'] is True
        assert any(task['title'] == 'Review my own notes' for task in get(client, '/planner/tasks')['tasks'])
        assert any(task['title'] == LOCKED_TEXT for task in store.data[OWNER]['planner']['active']['editable_tasks'])


def test_an_accepted_premium_window_and_its_history_remain_visible_after_downgrade():
    clock = Clock()
    sources = Sources()
    with client_for(Scripted([long_draft()], weeks=later_weeks()), sources=sources, clock=clock) as client:
        accepted(client)
        second = next_window(client, clock)
        assert second['operation']['status'] == 'succeeded'
        third = next_window(client, clock, RESET_DAY + timedelta(days=7), LOCKED_WEEK)
        assert third['operation']['status'] == 'succeeded'
        active_id = third['planner']['active']['id']
        third_task = next(task for task in third['planner']['active']['editable_tasks'] if task.get('week_start') == LOCKED_WEEK)

        sources.account_type = 'free'
        free = read(client)['planner']
        assert free['overview']['weeks'][-1]['locked'] is False
        assert free['outline_active']['weeks'][-1]['objective']
        assert free['week_summary']['week_start'] == LOCKED_WEEK and free['week_summary']['focus']
        for plan in free['active'], get(client, '/history/' + active_id), get(client, '/dashboard-source')['active']:
            assert any(task['id'] == third_task['id'] for task in plan['editable_tasks'])


def test_an_accepted_legacy_month_grants_its_weeks_and_keeps_the_snapshot_readable():
    with client_for(Scripted([long_draft()]), sources=Sources('free')) as client:
        store, active_id = with_locked_content(client)
        state = store.data[OWNER]['planner']
        state['month_blocks'] = [{
            'id': 'legacy-month', 'status': 'accepted', 'month': '2030-01',
            'start_date': LOCKED_WEEK, 'end_exclusive': '2030-01-28',
        }]
        planner = read(client)['planner']
        assert planner['overview']['weeks'][-1]['locked'] is False
        assert planner['outline_active']['weeks'][-1]['objective'] == LOCKED_TEXT
        assert any(task['id'] == LOCKED_TASK_ID for task in get(client, '/history/' + active_id)['editable_tasks'])
