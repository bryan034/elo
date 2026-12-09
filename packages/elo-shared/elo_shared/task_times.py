from datetime import datetime, timezone


def stamp_task_times(tasks, times, now=None):
    """Adds `started_at`/`finished_at` to each top-level progress task from its status and returns the
    updated `times` map to persist. A running task starts when first seen running; a task that went
    straight from pending to finished starts where the previous one ended; a task that runs again
    after finishing restarts."""
    now = now or datetime.now(timezone.utc).isoformat()
    result = {}
    last_end = None
    for task in tasks:
        saved = times.get(task['id'])
        status = task['status']
        if status == 'pending':
            continue
        if status == 'running':
            span = saved if saved and not saved.get('finished_at') else {'started_at': now, 'finished_at': None}
        else:
            span = saved or {'started_at': last_end or now, 'finished_at': None}
            if not span.get('finished_at'):
                span = {**span, 'finished_at': now}
        result[task['id']] = span
        task['started_at'] = span['started_at']
        task['finished_at'] = span['finished_at']
        last_end = span['finished_at'] or last_end
    return result


def apply_task_times(tasks, times):
    """Copies saved spans onto tasks without recording anything, for read paths."""
    for task in tasks:
        span = times.get(task['id'])
        if span:
            task['started_at'] = span['started_at']
            task['finished_at'] = span['finished_at'] if task['status'] in ('done', 'failed') else None
