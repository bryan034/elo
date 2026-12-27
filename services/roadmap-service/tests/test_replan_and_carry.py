from datetime import date, timedelta

import pytest

from app.planning.weeks import arrange
from app.schemas.roadmap import PlannerConfig
from planner_fixtures import NOW, OWNER, settings
from test_editable_tasks import by_title, definition, request, save
from test_planner_flow import Clock, Scripted, accepted, client_for, later_weeks, long_draft, next_window


@pytest.mark.parametrize(('selected', 'week'), [(None, '2030-01-07'), (1, '2030-01-14')])
def test_replan_revises_the_selected_session_week_or_defaults_to_the_earliest(monkeypatch, selected, week):
    clock = Clock()
    with client_for(Scripted([long_draft()], weeks=later_weeks()), clock=clock) as client:
        accepted(client)
        state = next_window(client, clock)
        task = definition(estimated_minutes=60, schedule=[
            {'date': day, 'start_time': '18:00', 'duration_minutes': 30}
            for day in ('2030-01-15', '2030-01-16')
        ])
        state = save(client, 'add', state, task=task)
        task_id = by_title(state, task['title'])['id']
        sessions = [s for s in state['planner']['active_sessions'] if s['task_id'] == task_id]
        assert len(sessions) == 2
        monkeypatch.setattr('app.planning.task_routes.launch', lambda *args: None)
        other = next(s for s in state['planner']['active_sessions'] if s['task_id'] != task_id)
        rejected = request(client, 'replan', state, task_id=task_id, session_id=other['id'], reasons=['too_long'])
        assert rejected.status_code == 422, rejected.text
        session_id = sessions[selected]['id'] if selected is not None else None
        response = request(client, 'replan', state, task_id=task_id, session_id=session_id, reasons=['too_long'])
        assert response.status_code == 202, response.text
        pending = client.app.state.store.load(OWNER)['pending']
        assert pending['body']['week_start'] == week


def carry_plan(action='carry'):
    first = date(2030, 1, 14)
    config = PlannerConfig.model_validate(settings(blackouts=[], blocks=[
        {'day': 0, 'start_time': '09:00', 'duration_minutes': 30},
        {'day': 1, 'start_time': '09:00', 'duration_minutes': 120},
    ]))
    previous = {'date': '2030-01-08', 'start_time': '09:00', 'duration_minutes': 60}
    existing = {'editable_tasks': [{'id': 'setup', 'schedule': [previous]}]}
    carry = {'task_id': 'setup', 'action': action, 'estimated_minutes': 60, 'minutes': 30}
    follow = {'id': 'finish', 'prerequisites': ['setup'], 'estimated_minutes': 30}
    reasons = {}
    placed, unplaced = arrange(config, NOW, existing, first, first + timedelta(days=2), [], [carry], [follow], reasons=reasons)
    return carry, placed, unplaced, reasons


def test_dependent_waits_for_the_new_end_of_the_carried_prerequisite():
    carry, placed, unplaced, _ = carry_plan()
    assert carry['schedule'] == [{'date': '2030-01-15', 'start_time': '09:00', 'duration_minutes': 60}]
    assert not unplaced
    assert placed[0]['schedule'] == [{'date': '2030-01-15', 'start_time': '10:00', 'duration_minutes': 30}]


@pytest.mark.parametrize('action', ['defer', 'drop', 'split'])
def test_unfinished_prerequisite_keeps_dependent_out_of_the_schedule(action):
    _, placed, unplaced, reasons = carry_plan(action)
    assert not placed
    assert [task['id'] for task in unplaced] == ['finish']
    assert reasons['finish'] == ('prerequisite_unplaced', 'setup')
