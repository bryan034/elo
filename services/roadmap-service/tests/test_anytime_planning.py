"""Planning next week on any day: current work stays as it is and is read as projected, and a Free week token is spent only with consent."""
from datetime import date, datetime, timedelta, timezone

from elo_shared.runtime import Problem
from planner_fixtures import assignment, settings
from test_planner_flow import (RESET_DAY, WEEK_TOKEN_SPEND, Clock, Scripted, Sources, accept_week, accepted, before_third_week, client_for,
    free_extra_week, long_draft, next_window, plan_week, published_week, read, request, task, week_draft)
from app.planning.capacity import Capacity
from app.planning.week_agent import WEEK_INSTRUCTIONS
from app.planning.week_summary import milestone_progress, projected_work
from app.schemas.roadmap import PlannerConfig


def next_tasks(context):
    return week_draft([task('b1', 'Add a second endpoint'), task('b2', 'Validate request bodies'), task('b3', 'Return clear errors'),
                       task('b4', 'Tidy the README', 30)])


def test_next_week_planned_early_keeps_the_current_week_and_reads_its_work_as_projected():
    clock = Clock()
    model = Scripted([long_draft()], weeks=[week_draft([assignment()]), next_tasks])
    feedback = {'difficulty': 'too_hard', 'time_available': 'busier', 'note': 'More SQL practice, please.'}
    with client_for(model, clock=clock) as client:
        before = accepted(client)
        current = before['planner']['active']['editable_tasks'][0]
        assert before['planner']['week_planning']['reason'] == 'early'
        state = plan_week(client, before, '2030-01-14', feedback=feedback)
        assert state['operation']['status'] == 'succeeded', state['operation']
        sent = model.sent('WeekDraft')[-1]
        kept = next(t for t in state['planner']['active']['editable_tasks'] if t['id'] == current['id'])
        assert (kept['schedule'], kept['status']) == (current['schedule'], 'not_started')
        assert sent['progress']['unfinished'] == []
        assert [(t['task_id'], t['minutes_left'], t['next_date']) for t in sent['progress']['upcoming']] == [(current['id'], 60, '2030-01-09')]
        assert sent['last_week']['tasks_upcoming'] == 1 and sent['last_week']['minutes_upcoming'] == 60
        progress = sent['milestone_progress'][0]
        assert (progress['key'], progress['completed_minutes'], progress['projected_minutes'], progress['backlog_minutes']) == ('m1', 0, 60, 0)
        assert sent['feedback'] == {'workload': None, **feedback}
        week = published_week(state, '2030-01-14')
        opening = before['planner']['week_planning']['start_date']
        assert week['start_date'] == opening and all(slot['date'] >= opening for t in week['tasks'] for slot in t['schedule'])
        assert 'progress.upcoming' in WEEK_INSTRUCTIONS and 'feedback.note' in WEEK_INSTRUCTIONS and 'feedback.difficulty' in WEEK_INSTRUCTIONS


def test_projected_work_and_milestone_progress_split_done_coming_and_backlog():
    config = PlannerConfig.model_validate(settings())
    capacity = Capacity(config, datetime(2030, 1, 10, 12, tzinfo=timezone.utc))
    slot = lambda day, minutes=60: {'date': day, 'start_time': '19:00', 'duration_minutes': minutes}
    tasks = [
        {'id': 'done', 'title': 'Done', 'milestone_key': 'm1', 'status': 'completed', 'estimated_minutes': 45, 'schedule': [slot('2030-01-09', 45)]},
        {'id': 'coming', 'title': 'Coming', 'milestone_key': 'm1', 'status': 'in_progress', 'estimated_minutes': 90, 'schedule': [slot('2030-01-09', 30), slot('2030-01-12')]},
        {'id': 'later', 'title': 'Later', 'milestone_key': 'm1', 'status': 'not_started', 'estimated_minutes': 60, 'schedule': [slot('2030-01-15')]},
        {'id': 'missed', 'title': 'Missed', 'milestone_key': 'm1', 'status': 'not_started', 'estimated_minutes': 30, 'schedule': [slot('2030-01-09', 30)]},
        {'id': 'loose', 'title': 'Loose', 'milestone_key': 'm1', 'status': 'not_started', 'estimated_minutes': 20, 'schedule': [], 'anytime_date': '2030-01-13'},
    ]
    plan = {'editable_tasks': tasks, 'milestones': [{'key': 'm1', 'checkpoints': [{'key': 'c1', 'reached_at': '2030-01-09T10:00:00Z'}]}]}
    upcoming = projected_work(plan, capacity, date(2030, 1, 14))
    assert [(t['task_id'], t['minutes_left'], t['next_date']) for t in upcoming] == [('coming', 60, '2030-01-12'), ('loose', 20, '2030-01-13')]
    outline = {'milestones': [{'key': 'm1', 'title': 'Ship the API', 'projected_start': '2030-01-07', 'projected_end': '2030-01-27', 'estimated_minutes': 540,
                               'checkpoints': [{'key': 'c1', 'title': 'Demo', 'date': '2030-01-12'}, {'key': 'c2', 'title': 'Capstone', 'date': '2030-01-27'}]}]}
    [row] = milestone_progress(plan, outline, [tasks[3]], upcoming)
    assert (row['completed_minutes'], row['projected_minutes'], row['backlog_minutes']) == (45, 80, 30)
    assert [(c['key'], c['reached']) for c in row['checkpoints']] == [('c1', True), ('c2', False)]


def test_a_free_week_planned_early_spends_one_token_for_its_full_seven_days_only_with_consent():
    sources = Sources('free')
    client, clock = free_extra_week(sources, later_drafts=2)
    with client:
        accepted(client, target_date='2030-02-03')
        accept_week(client, next_window(client, clock))
        clock.now = RESET_DAY + timedelta(days=4)
        state = read(client)
        assert state['planner']['week_planning']['reason'] == 'early' and state['planner']['week_allowance']['needs_token']
        sources.week_tokens = 2
        refused = request(client, '/weeks/generate', state, week_start='2030-01-21')
        assert refused.status_code == 409 and refused.json()['code'] == 'week_token_confirmation_required'
        assert WEEK_TOKEN_SPEND not in sources.writes and sources.week_tokens == 2
        bought = plan_week(client, read(client), '2030-01-21', confirm_token=True)
        assert bought['operation']['status'] == 'succeeded', bought['operation']
        assert sources.spend_starts == ['2030-01-23'] and sources.premium_acc_access == '2030-01-30' and sources.week_tokens == 1
        week = published_week(bought, '2030-01-21')
        assert (week['start_date'], week['end_exclusive']) == ('2030-01-23', '2030-01-30')


def test_revising_a_bought_week_after_access_ends_spends_nothing():
    sources = Sources('free')
    client, clock = free_extra_week(sources, later_drafts=2)
    with client:
        before_third_week(client, clock)
        sources.week_tokens = 1
        bought = plan_week(client, read(client), '2030-01-21', confirm_token=True)
        assert bought['operation']['status'] == 'succeeded', bought['operation']
        sources.premium_acc_access = '2030-01-24'
        clock.now = datetime(2030, 1, 23, 16, tzinfo=timezone.utc)
        revised = plan_week(client, read(client), '2030-01-21', revision=True)
        assert revised['operation']['status'] == 'succeeded', revised['operation']
        assert sources.writes.count(WEEK_TOKEN_SPEND) == 1 and sources.week_tokens == 0


def test_failed_plan_storage_does_not_spend_a_token(monkeypatch):
    sources = Sources('free')
    client, clock = free_extra_week(sources)
    with client:
        before_third_week(client, clock)
        sources.week_tokens = 1
        state = read(client)

        def fail_save(*args):
            raise Problem('The result was too large.', 413, 'result_capacity')

        monkeypatch.setattr(client.app.state.store, 'save_result', fail_save)
        failed = plan_week(client, state, '2030-01-21', confirm_token=True)
        assert failed['operation']['status'] == 'failed'
        assert failed['operation']['error']['code'] == 'result_capacity'
        assert sources.week_tokens == 1 and WEEK_TOKEN_SPEND not in sources.writes
        assert failed['planner']['week_blocks'] == state['planner']['week_blocks']
