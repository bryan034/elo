"""Completing one session of a multi-session task leaves its other sessions open."""
import pytest

from elo_shared.runtime import Problem
from app.planning.tasks import change_session_status, project_assignments
from test_split_assignment_keys import slot, task


def timed(*starts):
    item=task('task-a','a',[slot(start) for start in starts])
    item['estimated_minutes']=15*len(starts)
    return item


def statuses(plan):
    return [a['status'] for a in project_assignments(plan)]


def test_one_session_done_leaves_the_others_open_and_the_last_completes_the_task():
    item=timed('19:00','19:15','19:30')
    plan={'milestones':[{'key':'m1'}],'editable_tasks':[item]}
    ids=[a['id'] for a in project_assignments(plan)]
    change_session_status(item,ids[1],'completed')
    assert item['status']=='in_progress'
    assert statuses(plan)==['scheduled','completed','scheduled']
    change_session_status(item,ids[0],'completed')
    change_session_status(item,ids[2],'completed')
    assert item['status']=='completed'
    assert statuses(plan)==['completed']*3


def test_unticking_one_session_reopens_only_that_session():
    item=timed('19:00','19:15')
    plan={'milestones':[{'key':'m1'}],'editable_tasks':[item]}
    ids=[a['id'] for a in project_assignments(plan)]
    change_session_status(item,ids[0],'completed')
    change_session_status(item,ids[1],'completed')
    change_session_status(item,ids[1],'not_started')
    assert item['status']=='in_progress'
    assert statuses(plan)==['completed','scheduled']
    change_session_status(item,ids[0],'not_started')
    assert item['status']=='not_started'
    assert statuses(plan)==['scheduled']*2


def test_unknown_session_is_rejected():
    item=timed('19:00','19:15')
    with pytest.raises(Problem):
        change_session_status(item,'missing','completed')
