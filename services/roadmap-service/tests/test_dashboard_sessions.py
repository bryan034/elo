from test_editable_tasks import by_title, definition, save
from test_planner_flow import Scripted, accepted, client_for, draft, read


def test_toggling_one_scheduled_session_leaves_the_other_open():
    with client_for(Scripted([draft()])) as client:
        state = accepted(client)
        task = definition(estimated_minutes=60, schedule=[
            {'date': '2030-01-09', 'start_time': '17:00', 'duration_minutes': 30},
            {'date': '2030-01-10', 'start_time': '17:00', 'duration_minutes': 30},
        ])
        state = save(client, 'add', state, task=task)
        task_id = by_title(state, task['title'])['id']
        sessions = [x for x in state['planner']['active_sessions'] if x['task_id'] == task_id]
        assert len(sessions) == 2 and all(s['status'] != 'completed' for s in sessions)
        today = next(x for x in sessions if x['date'] == '2030-01-09')
        payload = {'session_id': today['id']}
        save(client, 'status', state, task_id=task_id, status='completed', **payload)
        saved = read(client)['planner']['active_sessions']
        done = [x['date'] for x in saved if x['task_id'] == task_id and x['status'] == 'completed']
        assert done == ['2030-01-09']
        save(client, 'status', read(client), task_id=task_id, status='not_started', **payload)
        saved = read(client)['planner']['active_sessions']
        assert all(x['status'] != 'completed' for x in saved if x['task_id'] == task_id)
