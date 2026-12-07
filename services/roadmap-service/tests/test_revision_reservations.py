"""Saved unfinished sessions reduce the model's budget for the window that shares their scheduled week."""
from datetime import timedelta

from planner_fixtures import NOW, assignment
from test_editable_tasks import by_title, definition, save
from test_planner_flow import Clock, Scripted, Sources, accept_week, accepted, client_for, long_draft, parts, plan_week, read, task, week_draft


def test_missed_sessions_reduce_the_model_budget_for_the_current_week():
    clock = Clock()

    def proposal(minutes):
        return lambda context: week_draft(
            [task('b1', 'Add a second endpoint', 60), *parts('b2', 'Validate request bodies', minutes)],
            carryover=[{'task_id': item['task_id'], 'action': 'defer', 'reason': 'Review later.'}
                       for item in context['progress']['unfinished']],
        )

    model = Scripted([long_draft()], weeks=[week_draft([assignment()]), proposal(180), proposal(100)])
    sources = Sources()
    sources.periods = [{'id': 'p1', 'start_date': '2030-01-14', 'end_date': '2030-01-27', 'weekly_hours': 5}]
    with client_for(model, sources, clock) as client:
        state = accepted(client)
        state = save(client, 'add', state, task=definition(title='Missed practice', estimated_minutes=240,
            schedule=[{'date': day, 'start_time': time, 'duration_minutes': 60}
                      for day in ('2030-01-14', '2030-01-15') for time in ('19:00', '20:10')]))
        clock.now = NOW + timedelta(days=7)
        state = plan_week(client, read(client), '2030-01-14')
        assert state['operation']['status'] == 'succeeded', state['operation']
        first, retry = model.sent('WeekDraft')[-2:]
        assert first['target_minutes'] == first['new_task_minutes'] == 170
        assert by_title(state, 'Missed practice')['id'] in {item['task_id'] for item in first['progress']['unfinished']}
        assert any('room for 170' in error for error in retry['validation_errors'])
        state = accept_week(client, state)
        assert by_title(state, 'Missed practice')['deferred_week'] == '2030-01-14'
