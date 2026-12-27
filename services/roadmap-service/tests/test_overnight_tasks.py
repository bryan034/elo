"""A user's own task may run past midnight; moves of planned tasks may not."""
from datetime import date
from types import SimpleNamespace

import pytest
from elo_shared.runtime import Problem

from app.planning.sessions import busy_on, check_time
from app.schemas.tasks import SavedTaskSlot

DAY = date(2030, 1, 9)
NEXT = date(2030, 1, 10)


def capacity(calendar=None, blackouts=None):
    return SimpleNamespace(today=date(2030, 1, 1), now_minute=0, target=None, calendar_windows=calendar or {},
                           blackout_windows=lambda day: (blackouts or {}).get(day, []))


def plan(*slots):
    return {'editable_tasks': [{'id': f't{i}', 'title': title, 'removed': False, 'schedule': [slot]} for i, (title, slot) in enumerate(slots)]}


def slot(day, start, minutes):
    return {'date': day.isoformat(), 'start_time': start, 'duration_minutes': minutes}


def test_a_saved_slot_may_end_after_midnight():
    saved = SavedTaskSlot(date=DAY, start_time='23:30', duration_minutes=60)
    assert saved.duration_minutes == 60


def test_an_edit_may_run_past_midnight_but_a_move_may_not():
    check_time(plan(), capacity(), None, DAY, '23:30', 60, strict=False)
    with pytest.raises(Problem) as caught:
        check_time(plan(), capacity(), None, DAY, '23:30', 60, strict=True)
    assert caught.value.status == 422


def test_a_task_running_into_the_next_day_overlaps_that_days_first_task():
    existing = plan(('Morning review', slot(NEXT, '00:15', 30)))
    with pytest.raises(Problem) as caught:
        check_time(existing, capacity(), None, DAY, '23:30', 60, strict=False)
    assert caught.value.code == 'overlap' and 'Morning review' in caught.value.detail
    check_time(existing, capacity(), None, DAY, '23:30', 30, strict=False)


def test_an_overnight_task_is_busy_time_on_the_following_day_only_up_to_its_end():
    existing = plan(('Late study', slot(DAY, '23:00', 120)))
    assert busy_on(existing, DAY) == [(1380, 1440, 'Late study')]
    assert busy_on(existing, NEXT) == [(0, 60, 'Late study')]
    with pytest.raises(Problem):
        check_time(existing, capacity(), None, NEXT, '00:30', 30, strict=False)
    check_time(existing, capacity(), None, NEXT, '01:00', 30, strict=False)


def test_the_part_after_midnight_respects_blackouts_and_calendar_events():
    with pytest.raises(Problem) as blocked:
        check_time(plan(), capacity(blackouts={NEXT: [(0, 60)]}), None, DAY, '23:30', 60, strict=False)
    assert blocked.value.code == 'blackout'
    with pytest.raises(Problem) as busy:
        check_time(plan(), capacity(calendar={NEXT: [(10, 20)]}), None, DAY, '23:30', 60, strict=False)
    assert busy.value.code == 'calendar_busy'
