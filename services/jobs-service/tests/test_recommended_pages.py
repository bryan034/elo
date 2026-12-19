from datetime import timedelta

import pytest
from elo_shared.runtime import Problem

from app.live import LiveJobs
from jobs_fixtures import GREENHOUSE, NOW, greenhouse_job


def test_relative_window_is_fixed_across_pages_with_equal_timestamps():
    clock = [NOW]
    posted = (NOW - timedelta(days=7)).isoformat()
    board = {'jobs': [greenhouse_job(n, 'Developer', first_published=posted) for n in range(1, 4)]}
    live = LiveJobs([GREENHOUSE], fetch=lambda _: board, clock=lambda: clock[0])

    def page(cursor=None, days=7, skills=None):
        return live.search({}, cursor, limit=1, ranking={'skills': skills or []}, posted_within_days=days)

    first = page()
    clock[0] += timedelta(seconds=1)
    second = page(first['next_cursor'])
    clock[0] += timedelta(minutes=1)
    last = page(second['next_cursor'])
    assert len({p['items'][0]['id'] for p in (first, second, last)}) == 3
    assert last['next_cursor'] is None and last['total'] == 3
    assert page()['total'] == 0
    for changed in ({'days': 8}, {'skills': ['SQL']}):
        with pytest.raises(Problem) as error:
            page(first['next_cursor'], **changed)
        assert error.value.code == 'search_changed'
    clock[0] += timedelta(days=1)
    with pytest.raises(Problem) as error:
        page(second['next_cursor'])
    assert error.value.status == 409
