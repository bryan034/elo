from copy import deepcopy

from elo_shared.runtime import operation_view
from elo_shared.task_times import apply_task_times, stamp_task_times
from starlette.concurrency import run_in_threadpool as thread


def task(identifier, label, status='pending'):
    return {'id': identifier, 'label': label, 'status': status, 'detail': None, 'subtasks': []}


def evaluation_tasks():
    return [
        task('evidence', 'Gather your evidence'),
        task('compare', 'Compare your evidence with your goal'),
        task('score', 'Score your skills'),
        task('link', 'Link your skills to your goal'),
    ]


def requirement_tasks(requirements, done=0, running=0):
    """One subtask per requirement: the first `done` are finished and the next `running` are being compared."""
    return [task(requirement['ref'], requirement.get('name') or requirement['ref'],
                 'done' if index < done else 'running' if index < done + running else 'pending')
            for index, requirement in enumerate(requirements)]


def evaluation_operation(row):
    view = operation_view(row)
    if not view:
        return None
    source = row.get('pending') or row['last_operation']
    view.pop('stage', None)
    saved = row.get('evaluation_progress') or {}
    current = saved.get('id') == source['id']
    tasks = deepcopy(saved['tasks'] if current else evaluation_tasks())
    times = saved.get('times', {}) if current else {}
    if view['status'] == 'succeeded':
        for item in tasks:
            item['status'] = 'done'
            for unit in item['subtasks']:
                unit['status'] = 'done'
        apply_task_times(tasks, times)
        view['tasks'] = tasks
        return view
    active = next((item for item in tasks if item['status'] != 'done'), tasks[-1])
    if view['status'] == 'failed':
        active['status'] = 'failed'
        if active['detail'] == 'Refining the response…':
            active['detail'] = None
        for unit in active['subtasks']:
            if unit['status'] == 'running':
                unit['status'] = 'failed'
    elif active['status'] == 'pending':
        active['status'] = 'running'
    apply_task_times(tasks, times)
    view['tasks'] = tasks
    return view


class EvaluationProgress:
    def __init__(self, store, owner, row):
        self.store = store
        self.owner = owner
        self.row = row
        self.checkpoint = row['pending'].setdefault('checkpoint', {})
        saved = row.get('evaluation_progress') or {}
        current = saved.get('id') == row['pending']['id']
        self.tasks = saved['tasks'] if current else evaluation_tasks()
        self.times = saved.get('times', {}) if current else {}

    async def update(self, identifier, status, *, detail=None, subtasks=None):
        item = next(item for item in self.tasks if item['id'] == identifier)
        item.update(status=status, detail=detail)
        if subtasks is not None:
            item['subtasks'] = subtasks
        self.times = stamp_task_times(self.tasks, self.times)
        self.row['evaluation_progress'] = {'id': self.row['pending']['id'], 'tasks': self.tasks, 'times': self.times}
        self.row['pending']['checkpoint'] = self.checkpoint
        await thread(self.store.checkpoint, self.owner, self.row)
