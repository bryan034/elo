from elo_shared.task_times import stamp_task_times


def tasks(*statuses):
    return [{'id': f't{index}', 'status': status} for index, status in enumerate(statuses)]


def test_running_task_starts_once_and_keeps_its_start():
    times = stamp_task_times(first := tasks('running', 'pending'), {}, '10')
    assert first[0]['started_at'] == '10' and first[0]['finished_at'] is None
    stamp_task_times(second := tasks('running', 'pending'), times, '25')
    assert second[0]['started_at'] == '10' and 'started_at' not in second[1]


def test_finishing_records_the_end_and_next_task_starts_when_seen():
    times = stamp_task_times(tasks('running', 'pending'), {}, '10')
    times = stamp_task_times(done := tasks('done', 'running'), times, '30')
    assert (done[0]['started_at'], done[0]['finished_at'], done[1]['started_at']) == ('10', '30', '30')
    stamp_task_times(later := tasks('done', 'running'), times, '99')
    assert (later[0]['finished_at'], later[1]['started_at']) == ('30', '30')


def test_task_that_skips_running_starts_where_the_previous_one_ended():
    times = stamp_task_times(tasks('running', 'pending'), {}, '10')
    stamp_task_times(skipped := tasks('done', 'done'), times, '40')
    assert (skipped[1]['started_at'], skipped[1]['finished_at']) == ('40', '40')


def test_rerun_after_finish_restarts_the_span():
    times = stamp_task_times(tasks('failed'), {'t0': {'started_at': '10', 'finished_at': '20'}}, '30')
    stamp_task_times(again := tasks('running'), times, '50')
    assert again[0]['started_at'] == '50'


def test_apply_copies_saved_spans_only():
    from elo_shared.task_times import apply_task_times
    view = tasks('done', 'running', 'pending')
    apply_task_times(view, {'t0': {'started_at': '1', 'finished_at': '2'}, 't1': {'started_at': '2', 'finished_at': None}})
    assert view[0]['finished_at'] == '2' and view[1]['started_at'] == '2' and view[1]['finished_at'] is None
    assert 'started_at' not in view[2]


def test_task_without_a_saved_span_keeps_the_span_it_carries():
    view = [{'id': 't0', 'status': 'done', 'started_at': '1', 'finished_at': '5'},
            {'id': 't1', 'status': 'running', 'started_at': '5', 'finished_at': None}]
    times = stamp_task_times(view, {}, '20')
    assert times == {'t0': {'started_at': '1', 'finished_at': '5'}, 't1': {'started_at': '5', 'finished_at': None}}


def test_apply_leaves_pending_tasks_without_a_span():
    from elo_shared.task_times import apply_task_times
    view = tasks('pending')
    apply_task_times(view, {'t0': {'started_at': '1', 'finished_at': '2'}})
    assert 'started_at' not in view[0]
