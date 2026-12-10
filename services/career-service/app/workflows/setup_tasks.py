from datetime import timezone
from elo_shared.task_times import stamp_task_times
from app.schemas.workspace import ProgressTask
from app.workflows.goal_summary import CATEGORY_LABELS

REFINING = 'Refining the response…'
NOT_FOUND_OUTCOMES = ('validation_failed','information_not_found','no_relevant_sources')


def setup_tasks(*, exploration=False):
    return [
        ProgressTask(id='read_jd', label='Understand your chosen direction' if exploration else 'Read the job description', status='pending'),
        ProgressTask(id='skills', label='Work out the skills needed', status='pending'),
        ProgressTask(id='research', label='Research the role', status='pending', subtasks=[
            ProgressTask(id=key, label=label, status='pending') for key,label in CATEGORY_LABELS.items()
        ]),
        ProgressTask(id='summary', label='Prepare your summary', status='pending'),
    ]


def operation_tasks(kind, status, activities, previous):
    if kind == 'jd':
        tasks = setup_tasks()
        read,skills,*_ = tasks
        if 'extracting_requirements' in activities or status == 'succeeded':
            read.status = 'done'
            current = skills
        else:
            current = read
    elif kind == 'summary' and previous:
        tasks = [task.model_copy(deep=True) for task in previous]
        current = tasks[-1]
    else:
        return []
    current.status = 'done' if status == 'succeeded' else 'failed' if status == 'failed' else 'running'
    current.detail = REFINING if status == 'repairing' else None
    return tasks


def workspace_tasks(goal, workspace, job, phase):
    if goal is None:
        return []
    exploration = goal.requirements_source == 'career_exploration'
    tasks = setup_tasks(exploration=exploration)
    read,skills,research,summary = tasks
    read.status = 'done'
    failed = phase == 'research_failed'
    if exploration and not goal.skills:
        skills.status = 'failed' if failed else 'running' if phase in ('researching','waiting_quota') else 'pending'
        if skills.status == 'running' and workspace.get('refining_response'):
            skills.detail = REFINING
        return tasks
    skills.status = 'done'
    skills.detail = f'{len(goal.skills)} skills found'
    if job:
        categories = job.get('categories',{})
        left_out = 'failed' if failed else 'done'
        statuses = {'completed':'done','not_applicable':'done','partial':left_out,'failed':left_out,'running':'running'}
        for task in research.subtasks:
            category = categories.get(task.id,{})
            task.status = statuses.get(category.get('status'),'pending')
            if category.get('status') == 'not_applicable':
                task.detail = 'Does not apply'
            elif category.get('status') == 'completed' and category.get('outcome') in NOT_FOUND_OUTCOMES:
                task.detail = 'Not found'
            elif category.get('status') == 'failed' and not failed:
                task.detail = 'Left out'
        if all(task.status == 'done' for task in research.subtasks):
            research.status = 'done'
            summary.status = 'failed' if failed else 'done' if phase == 'ready' else 'running' if 'preparing_summary' in job.get('activities',[]) else 'pending'
        elif job['finished'] and (failed or any(task.status == 'failed' for task in research.subtasks)):
            research.status = 'failed'
            if all(task.status != 'failed' for task in research.subtasks):
                next(task for task in research.subtasks if task.status != 'done').status = 'failed'
        elif phase in ('researching','waiting_quota'):
            research.status = 'running'
        return tasks
    interview,*other_categories = research.subtasks
    for task in other_categories:
        task.status = 'done'
        task.detail = 'Does not apply'
    if phase == 'ready':
        interview.status = research.status = summary.status = 'done'
    elif failed:
        interview.status = research.status = 'failed'
    elif phase in ('researching','waiting_quota'):
        interview.status = research.status = 'running'
        if workspace.get('refining_response'):
            research.detail = REFINING
    return tasks


def iso(value):
    return (value if value.tzinfo else value.replace(tzinfo=timezone.utc)).isoformat()


def timed_workspace_tasks(store, owner, workspace, goal, job, phase):
    """Workspace tasks with `started_at`/`finished_at`. Spans are saved on the workspace per research run;
    the research task takes its own span from the research job, which records when it began and last changed."""
    tasks = [task.model_dump() for task in workspace_tasks(goal, workspace, job, phase)]
    key = f"{workspace.get('session_id')}:{workspace.get('run_id')}"
    saved = workspace.get('task_times', {}) if workspace.get('task_times_key') == key else {}
    times = stamp_task_times(tasks, saved)
    if workspace and times != saved:
        store.rows.update_one({'_id': owner}, {'$set': {'workspace.task_times': times, 'workspace.task_times_key': key}})
    research = next((task for task in tasks if task['id'] == 'research'), None)
    if research and job and job.get('created_at') and research['status'] != 'pending':
        research['started_at'] = iso(job['created_at'])
        research['finished_at'] = iso(job['updated_at']) if research['status'] in ('done', 'failed') and job.get('finished') else None
    return tasks
