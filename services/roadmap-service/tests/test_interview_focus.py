"""The interview focus window: settings, runway, agent inputs, placement and the week check."""
from datetime import date, timedelta

import pytest
from pydantic import ValidationError

from app.planning.capacity import Capacity, interview_focus
from app.planning.state import shape_digest
from app.planning.weeks import arrange, focus_errors
from app.schemas.roadmap import PlannerConfig
from planner_fixtures import NOW, assignment, settings
from test_planner_flow import (RESET_DAY, Clock, Scripted, Sources, accept_week, accepted, client_for,
    long_draft, plan_week, read, task, week_draft)

FOCUS = (date(2030, 1, 20), date(2030, 1, 27))


def config(**changes):
    return PlannerConfig.model_validate(settings(**{'interview_focus_days': 7, **changes}))


def codes(**changes):
    return [issue['code'] for issue in Capacity(config(**changes), NOW).report()['issues']]


def record(key, category, minutes=60, **changes):
    return {'id': key, 'generated_key': key, 'category': category, 'estimated_minutes': minutes,
            'prerequisites': [], 'schedule': [], **changes}


def categorised(category, *tasks, **changes):
    value = week_draft(list(tasks), **changes)
    for item in value['tasks']:
        item['category'] = category[item['key']] if isinstance(category, dict) else category
    return value


def test_the_focus_defaults_to_seven_days_and_ends_on_the_assumed_interview_date():
    assert PlannerConfig().interview_focus_days == 7
    assert interview_focus(config(), date(2030, 1, 27)) == FOCUS
    unsure = config(interview_date='2030-01-22', interview_date_unsure=True)
    assert interview_focus(unsure, date(2030, 1, 27)) == FOCUS
    chosen = config(interview_date='2030-01-22')
    assert interview_focus(chosen, date(2030, 1, 27)) == (date(2030, 1, 15), date(2030, 1, 22))
    assert interview_focus(config(interview_focus_days=0), date(2030, 1, 27)) is None
    for invalid in (-1, '7', 7.5):
        with pytest.raises(ValidationError):
            config(interview_focus_days=invalid)
    assert shape_digest(config()) != shape_digest(config(interview_focus_days=3))


def test_a_focus_longer_than_the_roadmap_is_a_runway_issue():
    assert codes(interview_focus_days=19) == []
    assert codes(interview_focus_days=20) == ['interview_focus_too_long']
    message = Capacity(config(interview_focus_days=20), NOW).report()['issues'][0]['message']
    assert message == 'Your interview focus is longer than your 19-day roadmap. Choose 19 days or fewer.'


def test_the_outline_and_week_agents_receive_the_focus_window():
    model = Scripted([long_draft()])
    with client_for(model) as client:
        accepted(client, interview_focus_days=7)
    window = {'start_date': '2030-01-20', 'interview_date': '2030-01-27'}
    assert model.sent('OutlineDraft')[0]['interview_focus'] == window
    assert model.sent('WeekDraft')[0]['settings']['interview_focus'] == window
    assert all('interview_focus' in instructions for instructions in model.instructions)


def test_half_of_the_new_study_inside_the_window_must_be_interview_preparation_or_practice():
    def placed(category, day, minutes):
        return record(category, category, minutes, schedule=[{'date': day, 'duration_minutes': minutes}])
    outside = placed('learn', '2030-01-19', 120)
    assert focus_errors([outside, placed('practice', '2030-01-20', 30), placed('learn', '2030-01-27', 30)], FOCUS) == []
    assert focus_errors([placed('interview_prep', '2030-01-21', 60), placed(None, '2030-01-21', 60)], FOCUS) == []
    errors = focus_errors([placed('practice', '2030-01-20', 30), placed('project', '2030-01-21', 60)], FOCUS)
    assert len(errors) == 1 and 'only 30 of 90 new-task minutes' in errors[0]
    assert focus_errors([outside], FOCUS) == [] and focus_errors([placed('learn', '2030-01-20', 60)], None) == []


def test_preparation_and_practice_take_the_dates_inside_the_window():
    tasks = [record('l1', 'learn'), record('l2', 'learn'), record('p1', 'practice'), record('p2', 'interview_prep', 45)]
    placed, unplaced = arrange(config(break_minutes_per_hour=0), NOW + timedelta(days=7), None,
        date(2030, 1, 16), date(2030, 1, 23), [], [], tasks)
    dates = {item['id']: item['schedule'][0]['date'] for item in placed}
    assert not unplaced and dates['p1'] == dates['p2'] == '2030-01-21'
    assert dates['l1'] < '2030-01-20' and dates['l2'] < '2030-01-20'
    assert focus_errors(placed, FOCUS) == []


def test_a_week_without_enough_focused_work_in_the_window_is_sent_back_and_then_accepted():
    clock = Clock()
    tasks = [task('b1', 'Add a second endpoint'), task('b2', 'Validate request bodies'), task('b3', 'Return clear errors'),
             task('b4', 'Rehearse your project story'), task('b5', 'Time a mock exercise'), task('b6', 'Tidy the README', 30)]
    drop = lambda context: [{'task_id': item['task_id'], 'action': 'defer', 'reason': 'Later.'}
                            for item in context['progress']['unfinished']]
    first = lambda context: categorised('learn', *tasks, carryover=drop(context))
    fixed = lambda context: categorised({'b1': 'learn', 'b2': 'learn', 'b3': 'learn', 'b4': 'interview_prep', 'b5': 'practice', 'b6': 'review'},
                                        *tasks, carryover=drop(context))
    opening = categorised('practice', assignment(), task('a2', 'Document the endpoint', 30))
    model = Scripted([long_draft()], weeks=[opening, first, fixed])
    with client_for(model, Sources('free'), clock) as client:
        accepted(client, interview_focus_days=7, break_minutes_per_hour=0)
        clock.now = RESET_DAY
        state = plan_week(client, read(client), '2030-01-14')
        assert state['operation']['status'] == 'succeeded', state['operation']
        errors = model.sent('WeekDraft')[-1]['validation_errors']
        assert any('are interview_prep or practice. At least half must be' in error for error in errors)
        state = accept_week(client, state)
        in_window = {item['title'] for item in state['planner']['active']['editable_tasks']
                     if any('2030-01-20' <= slot['date'] for slot in item['schedule'])}
        assert {'Rehearse your project story', 'Time a mock exercise'} <= in_window
