"""No path that places or moves a session may save one on top of a synced busy event."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from elo_shared.runtime import Problem

from app.planning.calendar_busy import reconcile_calendar
from app.planning.sessions import backlog_plan, free_times
from app.planning.weeks import routine_occurrences
from planner_fixtures import NOW, OWNER, assignment, draft, outcome
from test_calendar_busy import busy, config, plan, task
from test_editable_tasks import definition
from test_goal_alignment import GoalSources, RefreshModel
from test_planner_flow import (PREFIX, Clock, H, Scripted, accepted, chat, client_for, long_draft, next_window, post,
                               read, request, week_draft)
from test_task_curation import CuratingModel, curate, exercise

ZONE = ZoneInfo('Asia/Singapore')
SEEDED = 'Write one tested endpoint'


def span(day, start, end):
    return tuple(datetime.fromisoformat(f'{day}T{clock}').replace(tzinfo=ZONE).astimezone(timezone.utc)
                 for clock in (start, end))


def sync_busy(client, *intervals):
    records = client.app.state.calendars.records
    record = records.load(OWNER)
    record['google'] = {'credentials': 'synthetic', 'selected': [], 'destination': None, 'published': {},
                        'busy': [list(interval) for interval in intervals], 'synced_at': NOW}
    records.cas(OWNER, record['version'], record)


def slots(state):
    return [(item['title'], slot['date'], slot['start_time'], slot['duration_minutes'])
            for item in state['planner']['active']['editable_tasks'] if not item.get('removed')
            for slot in item['schedule']]


def overlapping(found, intervals):
    result = []
    for title, day, clock, minutes in found:
        start = datetime.fromisoformat(f'{day}T{clock}').replace(tzinfo=ZONE)
        end = start + timedelta(minutes=minutes)
        if any(start < high and low < end for low, high in intervals):
            result.append((title, day, clock, minutes))
    return result


def times(state, title):
    return [(day, clock) for name, day, clock, _ in slots(state) if name == title]


def test_first_week_generation_offers_the_model_and_saves_only_free_time():
    events = [span('2030-01-09', '19:00', '19:45')]
    model = Scripted([long_draft()], weeks=[week_draft([assignment(duration_minutes=45)])])
    with client_for(model) as client:
        sync_busy(client, *events)
        state = accepted(client)
        offered = model.sent('WeekDraft')[0]['availability']
        assert [s for day in offered if day['date'] == '2030-01-09' for s in day['slots']] == [
            {'start': '19:45', 'end': '20:30', 'kind': 'preferred'}]
        assert slots(state) and not overlapping(slots(state), events)


def test_next_week_generation_avoids_busy_time():
    events = [span('2030-01-16', '19:00', '19:45'), span('2030-01-19', '10:00', '13:00')]
    added = week_draft([assignment(f'b{n}', title=f'Test error response {n}', task=f'Test error response {n}.',
                                   duration_minutes=45) for n in (1, 2)])
    model = Scripted([long_draft()], weeks=[week_draft([assignment()]), added, added, added, added])
    clock = Clock()
    with client_for(model, clock=clock) as client:
        accepted(client)
        sync_busy(client, *events)
        state = next_window(client, clock)
        assert state['operation']['status'] == 'succeeded', state['operation']
        assert times(state, 'Test error response 1')
        assert not overlapping(slots(state), events)


def test_a_routine_is_placed_around_busy_time_or_refused():
    outline = {'milestones': [{'key': 'm1'}], 'gaps': [], 'assessment_hash': 'hash', 'assessment_id': 'assessment',
               'routine_rules': [{'id': 'daily', 'milestone_key': 'm1', 'activity': 'Practise SQL', 'weekdays': [2],
                                  'duration_minutes': 60, 'start_date': '2030-01-09', 'end_date': '2030-01-09'}]}
    start, end = NOW.date(), NOW.date() + timedelta(days=1)
    with busy(*span(start, '09:00', '10:30')[:0], span(start, '09:00', '10:30')):
        placed, = routine_occurrences(outline, config(), start, end, NOW, None)
        assert placed['schedule'] == [{'date': str(start), 'start_time': '10:30', 'duration_minutes': 60}]
    with busy(span(start, '09:00', '12:00')), pytest.raises(Problem) as error:
        routine_occurrences(outline, config(), start, end, NOW, None)
    assert error.value.code == 'routine_conflict'


def test_resync_never_restores_an_unplaced_session_onto_busy_time():
    active = plan(task('first', '09:00'))
    row = {'planner': {'active': active}}
    with busy(span(NOW.date(), '09:00', '12:00')):
        reconcile_calendar(row, NOW)
        assert active['editable_tasks'][0]['schedule'] == []
    with busy(span(NOW.date(), '09:00', '09:45')):
        reconcile_calendar(row, NOW)
    assert [s['start_time'] for s in active['editable_tasks'][0]['schedule']] == ['09:45']


def test_suggested_times_skip_busy_time():
    missed = task('missed', '09:00')
    missed['schedule'][0]['date'] = str(NOW.date() - timedelta(days=1))
    active = plan(missed)
    with busy(span(NOW.date(), '09:00', '10:00')):
        assert free_times(active, NOW, 30)['days'][0]['starts'][0] == '10:00'
        move, = backlog_plan(active, NOW)
    assert (move['date'], move['start_time']) == (str(NOW.date()), '10:00')


def test_session_and_task_routes_refuse_busy_time_and_save_nothing():
    clash = {'date': '2030-01-16', 'start_time': '19:15', 'duration_minutes': 30}
    model = Scripted([draft()])
    with client_for(model) as client:
        state = accepted(client)
        state = post(client, '/tasks/add', state, task=definition(title='Own task'))
        sync_busy(client, span('2030-01-16', '19:00', '20:00'))
        state = read(client)
        seeded = next(row for row in state['planner']['active_sessions'] if row['title'] == SEEDED)
        own = next(item for item in state['planner']['active']['editable_tasks'] if item['title'] == 'Own task')
        attempts = [
            ('/sessions/move', {'moves': [{'session_id': seeded['id'], 'date': '2030-01-16', 'start_time': '19:15'}]}),
            ('/sessions/save', {'session_id': seeded['id'], 'allow_overlap': True,
                                'changes': {'date': '2030-01-16', 'start_time': '19:15'}}),
            ('/sessions/add', {'allow_overlap': True,
                               'session': {'title': 'Clashing', 'skills': [], **clash}}),
            ('/tasks/add', {'task': definition(title='Clashing', schedule=[clash])}),
            ('/tasks/edit', {'task_id': own['id'], 'changes': {'schedule': [clash]}}),
        ]
        for path, body in attempts:
            response = request(client, path, state, **body)
            assert (response.status_code, response.json()['code']) == (409, 'calendar_busy'), path
        assert read(client)['planner']['active'] == state['planner']['active']


@pytest.mark.parametrize('event,expected', [
    (('19:00', '19:45'), [('2030-01-16', '19:45')]),
    (('19:00', '20:30'), []),
])
def test_curation_cannot_save_the_models_chosen_day_onto_busy_time(event, expected):
    events = [span('2030-01-16', *event)]
    model = CuratingModel([exercise()], [exercise()])
    with client_for(model) as client:
        accepted(client)
        sync_busy(client, *events)
        state = curate(client, read(client), '2030-01-16')
        assert [(item['date'], item['start_time']) for item in state['curated']] == expected
        assert not overlapping(slots(state), events)


def test_chat_task_actions_cannot_save_a_model_proposed_clash():
    events = [span('2030-01-16', '19:00', '20:00')]
    proposed = {'date': '2030-01-16', 'start_time': '19:15'}
    model = Scripted([long_draft()], weeks=[week_draft([assignment()])])
    with client_for(model) as client:
        state = accepted(client)
        sync_busy(client, *events)
        seeded = read(client)['planner']['active_sessions'][0]['id']
        model.chats.append({'reply': 'On it.', 'settings': {}, 'task_actions': [
            {'kind': 'add', 'title': 'Clashing', **proposed},
            {'kind': 'move', 'session_id': seeded, **proposed},
            {'kind': 'add', 'title': 'Placed by the service', 'date': '2030-01-16', 'duration_minutes': 30},
        ]})
        state = chat(client, state if not sync_busy else read(client), 'Change my tasks.')
        assert state['operation']['status'] == 'succeeded', state['operation']
        assert state['messages'][-1]['content'].count('overlaps a busy event') == 2
        assert times(state, 'Placed by the service') == [('2030-01-16', '20:00')]
        assert not overlapping(slots(state), events)


def test_refreshed_goal_skills_are_scheduled_around_busy_time():
    events = [span(day, '09:00', '23:00') for day in ('2030-01-09', '2030-01-16')]
    source = GoalSources()
    model = RefreshModel(draft(assignments=[assignment('python', gap_id='python')]))
    with client_for(model, source) as client:
        accepted(client)
        before = deepcopy(read(client)['planner']['active']['editable_tasks'])
        sync_busy(client, *events)
        source.hash = 'hash2'
        source.inputs['goal_skill_versions']['job:git'] = 1
        source.save_assessment()
        source.result['job_skill_gaps'][2] = outcome('job:git', 'uncertain')
        state = post(client, '/sessions/refresh-goal-skills', read(client))
        added = [item for item in state['planner']['active']['editable_tasks']
                 if item['id'] not in {old['id'] for old in before}]
        new_slots = [(item['title'], s['date'], s['start_time'], s['duration_minutes'])
                     for item in added for s in item['schedule']]
        assert new_slots and not overlapping(new_slots, events)
