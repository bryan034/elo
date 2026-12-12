from contextlib import contextmanager
from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from elo_shared.runtime import Problem

from app.planning.calendar_busy import calendar_busy, reconcile_calendar
from app.planning.capacity import Capacity, Placer, calendar_windows
from app.planning.curate import Curation, confirm_dates
from app.planning.placement import week_target
from app.planning.sessions import add_session, free_times, move_sessions, save_session
from app.planning.state import schedule_digest
from app.planning.task_routes import check_calendar
from app.planning.tasks import schedule_warnings, slot_id
from app.planning.visibility import active_visibility
from app.planning.week_agent import availability
from app.planning.weeks import accept_week, arrange, week_basis
from app.schemas.roadmap import NewSession, PlannerConfig, SessionMove
from planner_fixtures import NOW, settings

DAY = NOW.date()
END = DAY + timedelta(days=2)
ZONE = ZoneInfo('Asia/Singapore')


@contextmanager
def busy(*intervals):
    token = calendar_busy.set(tuple(intervals))
    try:
        yield
    finally:
        calendar_busy.reset(token)


def event(start, end):
    def instant(clock):
        return datetime.fromisoformat(f'{DAY}T{clock}').replace(tzinfo=ZONE).astimezone(timezone.utc)
    return instant(start), instant(end)


def config(**changes):
    blocks = [{'day': DAY.weekday(), 'start_time': '09:00', 'duration_minutes': 180}]
    return PlannerConfig.model_validate(settings(extra_time=True, target_date=END.isoformat(), blocks=blocks, **changes))


def slot(start, minutes=30):
    return {'date': str(DAY), 'start_time': start, 'duration_minutes': minutes}


def task(key, *starts, **changes):
    return {'id': key, 'title': key, 'instructions': 'Practise.', 'completion_outcome': 'Done.',
            'estimated_minutes': len(starts)*30, 'status': 'not_started', 'milestone_key': 'm1',
            'schedule': [slot(start) for start in starts], 'prerequisites': [], **changes}


def plan(*tasks, **changes):
    return {'config': config(**changes).model_dump(mode='json'), 'milestones': [{'key': 'm1'}],
            'editable_tasks': list(tasks)}


def test_busy_time_only_reduces_available_windows_and_preserves_saved_blocks():
    cfg = config()
    saved = cfg.model_dump()
    with busy(event('10:20', '10:55'), event('09:30', '10:30'), event('10:55', '11:00')):
        capacity = Capacity(cfg, NOW)
        assert capacity.days[DAY]['preferred'] == [(540, 570), (660, 720)]
        assert capacity.report()['study']['usable_minutes'] == 90
        assert week_target(cfg, NOW, [], DAY, END)['target_minutes'] == 90
        assert availability(cfg, NOW, [], DAY, END)[0]['free_minutes'] == 90
        tasks = [task('A', '09:00', estimated_minutes=60), task('B', '10:00', estimated_minutes=60)]
        placed, unplaced = arrange(cfg, NOW, None, DAY, END, [], [], tasks)
        assert [item['schedule'] for item in placed] == [[slot('11:00', 60)]]
        assert len(unplaced) == 1
        assert cfg.model_dump() == saved
    assert Capacity(cfg, NOW).report()['study']['usable_minutes'] == 120


def test_overnight_busy_time_rounds_outwards_and_blocks_extra_time():
    start = event('11:59:59', '12:00')[0]
    end = event('10:00', '10:00:01')[1] + timedelta(days=1)
    with busy((start, end)):
        cfg = config()
        capacity = Capacity(cfg, NOW)
        assert capacity.days[DAY] == {'preferred': [(540, 719)], 'overflow': []}
        assert capacity.days[DAY+timedelta(days=1)]['overflow'] == [(601, 1380)]
        assert not Placer(cfg, NOW, [], DAY, END).accepts(DAY, 11*60, 60)
        days = free_times(plan(), NOW, 30)['days']
        assert days[1]['starts'][0] == '10:15'


def test_repeated_wall_clock_minutes_are_blocked_on_both_sides_of_the_clock_change():
    with busy((datetime.fromisoformat('2030-11-03T05:45:00Z'), datetime.fromisoformat('2030-11-03T06:15:00Z'))):
        assert calendar_windows(ZoneInfo('America/New_York')) == {date(2030, 11, 3): [(60, 75), (105, 120)]}


def test_calendar_conflicts_cannot_be_overridden_by_manual_edits_or_curation():
    active = plan(task('A', '11:00'), task('B', '11:30'))
    state = {'active': active, 'config': active['config']}
    saved = deepcopy(active)
    with busy(event('12:30', '13:00')):
        capacity = Capacity(config(), NOW)
        new = NewSession(title='C', **slot('12:15')).model_dump(mode='json')
        moves = [SessionMove(session_id='A', date=DAY, start_time='09:00'),
                 SessionMove(session_id='B', date=DAY, start_time='12:15')]
        attempts = [
            lambda: add_session(active, capacity, {}, 'C', new, allow_overlap=True),
            lambda: save_session(active, capacity, {}, 'A', {'start_time': '12:15'}, allow_overlap=True),
            lambda: move_sessions(active, capacity, moves),
            lambda: check_calendar(active, [slot('09:00'), slot('12:15')]),
            lambda: confirm_dates(state, {'account_type': 'premium'}, {}, NOW, [], Curation([task('C', '12:15')], '')),
        ]
        for attempt in attempts:
            with pytest.raises(Problem) as error:
                attempt()
            assert (error.value.status, error.value.code) == (409, 'calendar_busy')
            assert active == saved
        check_calendar(active, [slot('12:00'), slot('13:00')])


def test_acceptance_rechecks_the_current_calendar_for_a_stored_week():
    cfg = config()
    outline = {'id': 'outline', 'revision': 1, 'status': 'accepted', 'assessment_hash': 'hash',
               'config': cfg.model_dump(mode='json')}
    source = {'ready': True, 'input_hash': 'hash', 'evaluation': {'freshness': 'current'}}
    candidate = {'id': 'preview', 'outline_id': 'outline', 'outline_revision': 1, 'schedule_hash': schedule_digest(cfg),
                 'week_start': '2030-01-07', 'start_date': str(DAY), 'end_exclusive': str(END),
                 'tasks': [task('A', '10:00')], 'basis': week_basis(outline, None, DAY, END, []), 'carryover': []}
    state = {'active': None, 'outline_active': outline, 'config': outline['config'], 'week_candidate': candidate}
    assert Placer(cfg, NOW, [], DAY, END).accepts(DAY, 600, 30)
    with busy(event('10:15', '11:00')), pytest.raises(Problem) as error:
        accept_week(state, source, 'preview', NOW)
    assert error.value.code == 'week_stale'
    assert state['active'] is None


def test_sync_reserves_completed_ongoing_and_unaffected_work_and_keeps_split_session_ids():
    fixed = [task('done', '09:00', status='completed'), task('current', '09:30'), task('safe', '11:30')]
    split = task('split', '10:00', '10:30', status='in_progress', completed_sessions=['split'])
    second = slot_id(split, 1)
    active = plan(*fixed, split, weekly_minutes=1260)
    row = {'planner': {'active': active}}
    original = deepcopy(fixed)
    with busy(event('09:00', '11:00')):
        reconcile_calendar(row, NOW+timedelta(hours=1, minutes=45))
        assert fixed == original
        assert split['schedule'] == [{**slot('10:00'), 'id': 'split'}, {**slot('11:00'), 'id': second}]
        assert split['completed_sessions'] == ['split']
        assert [(a['id'], a['start_time'], a['status']) for a in active['assignments'][-2:]] == [
            ('split', '10:00', 'completed'), (second, '11:00', 'scheduled')]
        saved = deepcopy(row)
        reconcile_calendar(row, NOW+timedelta(hours=1, minutes=45))
        assert row == saved


def test_sync_respects_prerequisites_breaks_and_fixed_dependents_even_in_reverse_task_order():
    first = task('first', '09:00')
    second = task('second', '09:35', prerequisites=['first'])
    last = task('last', '11:30', prerequisites=['second'])
    active = plan(last, second, first, break_minutes_per_hour=10)
    with busy(event('09:00', '10:00')):
        reconcile_calendar({'planner': {'active': active}}, NOW)
    assert [t['schedule'] for t in (first, second, last)] == [[slot('10:00')], [slot('10:35')], [slot('11:30')]]
    assert schedule_warnings(active, NOW) == []


def test_sync_leaves_unplaceable_work_visible_without_reordering_or_using_extra_time():
    first = task('first', '09:00')
    last = task('last', '09:30', prerequisites=['first'])
    active = plan(first, last)
    row = {'planner': {'active': active}}
    saved = deepcopy(row)
    reconcile_calendar(row, NOW)
    assert row == saved
    with busy(event('09:00', '09:30')):
        reconcile_calendar(row, NOW)
    assert first == task('first', '09:00', schedule=[])
    assert last == task('last', '09:30', prerequisites=['first'])
    assert [a['id'] for a in active['assignments']] == ['last']
    assert any(w['code'] == 'unscheduled_remainder' and w['task_ids'] == ['first'] for w in schedule_warnings(active, NOW))


def test_unplaced_curated_task_stays_visible_to_free_owner_without_exposing_locked_work():
    curated = task('curated', '09:00', origin='generated')
    locked = task('locked', '09:00', origin='generated')
    locked['schedule'][0]['date'] = '2030-02-01'
    active = plan(curated, locked)
    active['first_planning_week'] = '2030-01-07'
    state = {'active': active}
    access = active_visibility(state, {'account_type': 'free'}, NOW)
    assert access.task_visible(curated) and not access.task_visible(locked)
    with busy((NOW, datetime.fromisoformat('2030-02-02T00:00:00Z'))):
        reconcile_calendar({'planner': state}, NOW)
    assert curated['schedule'] == locked['schedule'] == []
    assert access.task_visible(curated) and not access.task_visible(locked)


def test_sync_moves_multiple_slots_together_after_fixed_prerequisite_and_preserves_manual_progress():
    started = task('started', '09:00', status='in_progress')
    first = task('first', '09:30')
    split = task('split', '10:00', '10:30', milestone_key='m2')
    active = plan(started, first, split)
    active['milestones'].append({'key': 'm2', 'prerequisite_keys': ['m1']})
    with busy(event('09:00', '09:30'), event('10:00', '11:00')):
        reconcile_calendar({'planner': {'active': active}}, NOW)
    assert started == task('started', '09:00', status='in_progress')
    assert first == task('first', '09:30')
    assert [s['start_time'] for s in split['schedule']] == ['11:00', '11:30']
    assert schedule_warnings(active, NOW) == []
