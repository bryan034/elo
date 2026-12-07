"""One week's feedback (time, weekdays, carry-over choices), the planning view and the session-length limit."""
from datetime import date, timedelta
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.planning.capacity import Capacity
from app.planning.chat import apply_settings
from app.schemas.roadmap import PlannerConfig, SettingsPatch, WeekFeedback
from planner_fixtures import NOW, assignment, draft, settings
from test_planner_flow import (H, PREFIX, RESET_DAY, Clock, Scripted, Sources, accept_week, accepted, client_for,
    long_draft, plan_week, read, request, task, week_draft)

TOO_LONG = "Sessions can't be longer than your daily study time."


def config(**changes):
    return PlannerConfig.model_validate(settings(**changes))


def test_week_feedback_validates_days_and_keeps_old_feedback_unchanged():
    old = {'workload': 'too_much', 'difficulty': None, 'note': ''}
    assert WeekFeedback.model_validate(old).model_dump(mode='json') == old
    full = {**old, 'confidence': 'low', 'time_available': 'busier', 'adjust_days': [0, 6], 'skip_task_ids': ['t1']}
    assert WeekFeedback.model_validate(full).model_dump(mode='json') == full
    for invalid in ({'adjust_days': [7]}, {'adjust_days': [1, 1]}, {'confidence': 'none'}, {'time_available': 'less'},
                    {'skip_task_ids': ['t'] * 201}):
        with pytest.raises(ValidationError):
            WeekFeedback.model_validate(invalid)


def test_a_busier_or_freer_week_changes_the_day_limit_only_where_asked():
    saturday, monday = date(2030, 1, 19), date(2030, 1, 21)
    limits = lambda feedback: [Capacity(config(), NOW, feedback=feedback).day_limit(day) for day in (saturday, monday)]
    assert limits(None) == limits({'time_available': 'same', 'adjust_days': [5]}) == [120, 120]
    assert limits({'time_available': 'busier', 'adjust_days': [5]}) == [60, 120]
    assert limits({'time_available': 'busier'}) == [120, 120]
    assert limits({'time_available': 'freer', 'adjust_days': [5]}) == [180, 120]
    assert limits({'time_available': 'freer'}) == [150, 150]


@pytest.mark.parametrize('feedback,new_minutes,saturday,sizes', [
    ({'time_available': 'busier', 'adjust_days': [5]}, 180, 60, (60, 60, 60)),
    ({'time_available': 'freer', 'adjust_days': [5]}, 300, 180, (60, 60, 60, 60, 60)),
])
def test_a_weeks_time_feedback_sizes_that_week_and_leaves_settings_alone(feedback, new_minutes, saturday, sizes):
    clock = Clock()
    names = ['Add a second endpoint', 'Validate request bodies', 'Return clear errors', 'Tidy the README',
             'Write a health check']
    planned = week_draft([task(f'b{number}', names[number], minutes) for number, minutes in enumerate(sizes)])
    opening = week_draft([assignment(), task('a2', 'Document the endpoint', 30)])
    model = Scripted([long_draft()], weeks=[opening, planned])
    with client_for(model, Sources('free'), clock) as client:
        before = accepted(client, break_minutes_per_hour=0)['planner']['config']
        clock.now = RESET_DAY
        state = plan_week(client, read(client), '2030-01-14', feedback=feedback)
        assert state['operation']['status'] == 'succeeded', state['operation']
        sent = model.sent('WeekDraft')[-1]
        assert sent['new_task_minutes'] - 90 == new_minutes and sent['feedback']['time_available'] == feedback['time_available']
        free = {day['date']: day['free_minutes'] for day in sent['availability']}
        assert free['2030-01-19'] == saturday and free['2030-01-21'] == 120
        target = state['planner']['week_candidate']['target']
        assert target['target_minutes'] == 90 + new_minutes
        assert feedback['time_available'] + '_week' in [reason['code'] for reason in target['reasons']]
        state = accept_week(client, state)
        used = sum(slot['duration_minutes'] for item in state['planner']['active']['editable_tasks']
                   for slot in item['schedule'] if slot['date'] == '2030-01-19')
        assert used == saturday and state['planner']['config'] == before


def test_unfinished_work_is_carried_unless_the_user_leaves_it_out():
    clock = Clock()
    two = draft(milestones=long_draft()['milestones'], assignments=[task('a1', 'First', 45), task('a2', 'Second', 45)])
    chosen = lambda context: week_draft(
        [task('b1', 'Add a second endpoint'), task('b2', 'Validate request bodies'), task('b3', 'Return clear errors'),
         task('b4', 'Tidy the README'), task('b5', 'Write a smoke test', 45)],
        carryover=[{'task_id': item['task_id'], 'action': 'drop', 'reason': 'Not needed.'}
                   for item in context['progress']['unfinished']])
    model = Scripted([two], weeks=[week_draft(two['assignments']), chosen])
    with client_for(model, Sources('free'), clock) as client:
        accepted(client, break_minutes_per_hour=0)
        clock.now = RESET_DAY
        state = read(client)
        planning = state['planner']['week_planning']
        first, second = state['planner']['active']['editable_tasks']
        assert planning['unfinished'] == [{'task_id': first['id'], 'title': 'First', 'minutes': 45},
                                          {'task_id': second['id'], 'title': 'Second', 'minutes': 45}]
        objective = next(week['objective'] for week in state['planner']['outline_active']['weeks']
                         if week['week_start'] == planning['week_start'])
        assert planning['focus'] == objective
        state = plan_week(client, state, '2030-01-14', feedback={'confidence': 'low', 'skip_task_ids': [second['id']]})
        assert state['operation']['status'] == 'succeeded', state['operation']
        sent = model.sent('WeekDraft')[-1]
        assert sent['settings']['unfinished_default'] == 'carry' and sent['feedback']['confidence'] == 'low'
        assert [(entry['title'], entry['action']) for entry in state['planner']['week_candidate']['carryover']] == [
            ('First', 'carry'), ('Second', 'defer')]
        state = accept_week(client, state)
        saved = {item['title']: item for item in state['planner']['active']['editable_tasks']}
        assert saved['First']['schedule'] and not saved['Second']['schedule']
        assert not saved['Second']['removed'] and saved['Second']['deferred_week'] == '2030-01-14'


def test_saving_or_previewing_a_session_longer_than_the_daily_time_is_rejected():
    with client_for(Scripted()) as client:
        state = read(client)
        too_long = settings(weekly_minutes=300)
        responses = [client.post(PREFIX + '/runway', headers=H, json={'config': too_long}),
                     request(client, '/config', state, config=too_long)]
        assert [(r.status_code, r.json()['code'], r.json()['detail']) for r in responses] == [(422, 'validation', TOO_LONG)] * 2
        assert read(client)['planner']['config_saved'] is False
        for allowed in (settings(weekly_minutes=300, preferred_session_minutes=45), settings(weekly_minutes=0)):
            assert client.post(PREFIX + '/runway', headers=H, json={'config': allowed}).status_code == 200
        assert client.post(PREFIX + '/config', headers=H, json={
            'expected_version': state['version'], 'mutation_id': str(uuid4()),
            'config': settings(weekly_minutes=420)}).status_code == 200
    assert PlannerConfig.model_validate(too_long).preferred_session_minutes == 60


def test_chat_keeps_sessions_within_the_daily_time():
    today = date(2030, 1, 9)
    updated, note = apply_settings(config(), SettingsPatch(weekly_minutes=210), today)
    assert note is None and (updated.weekly_minutes, updated.preferred_session_minutes) == (210, 30)
    for patch in (SettingsPatch(preferred_session_minutes=180), SettingsPatch(weekly_minutes=70)):
        updated, note = apply_settings(config(), patch, today)
        assert updated == config() and note.startswith(TOO_LONG)
    old = config(weekly_minutes=300)
    updated, note = apply_settings(old, SettingsPatch(learning_notes='Videos help.'), today)
    assert note is None and updated.preferred_session_minutes == 60
