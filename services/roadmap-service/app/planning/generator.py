"""Helpers shared by outline and week generation."""
from elo_shared.runtime import LEASE_SECONDS
from elo_shared.task_times import apply_task_times, stamp_task_times
from starlette.concurrency import run_in_threadpool as thread

async def set_stage(app,row,owner,stage):
    pending=row['pending']
    pending['stage']=stage
    if pending.get('kind') in ('outline_generate','week_generate'):
        pending['generation_stage']=stage
    stamp_generation_times(row)
    await thread(app.state.store.checkpoint,owner,row,LEASE_SECONDS)


def is_first_week_operation(operation):
    return bool(operation.get('first_week') or (operation.get('body') or {}).get('retry_first_week'))


def generation_tasks(row):
    state=row.get('planner') or {}
    first=state.get('first_week') or {}
    operation=row.get('pending') or row.get('last_operation') or {}
    status=operation.get('status')
    stage=operation.get('generation_stage') or operation.get('stage')
    task_status='running' if status=='running' else 'failed' if status=='failed' else 'pending'
    tasks=[{'id':key,'label':label,'status':'pending'} for key,label in (
        ('check','Check your evaluation'),
        ('assess','Assess how to close each gap'),
        ('outline','Plan each week at a high level'),
        ('first_week','Build your first week’s tasks'),
    )]
    assess,outline,week=tasks[1:]
    if operation.get('kind')=='outline_generate':
        current={'assessing':1,'writing':2,'correcting':2}.get(stage,0)
        for task in tasks[:current]:
            task['status']='done'
        tasks[current]['status']=task_status
        if current==2:
            assess['subtasks']=operation.get('closing_plan_tasks',[])
            if stage=='correcting' and task_status=='running':
                outline['detail']='Refining the response…'
        elif current==1 and task_status=='running':
            assess['detail']='Preparing closing plans'
        return tasks
    saved=state.get('outline_candidate') or state.get('outline_active')
    if not saved:
        return []
    for task in tasks[:3]:
        task['status']='done'
    assess['subtasks']=[{'id':plan['ref'],'label':plan['name'],'status':'done'} for plan in saved.get('closing_plans',[])]
    outline['subtasks']=[{'id':f'week-{number}','label':f'Week {number}','detail':week.get('objective'),'status':'done'} for number,week in enumerate(saved.get('weeks',[]),1)]
    if first.get('outline_id')!=saved['id']:
        return tasks
    week['status']={'running':'running','failed':'failed','planned':'done'}.get(first['status'],'pending')
    if is_first_week_operation(operation):
        if row.get('pending'):
            week['status']=task_status
            if task_status=='running' and stage in ('correcting','scheduling'):
                week['detail']='Refining the response…' if stage=='correcting' else 'Scheduling week 1'
        elif task_status=='failed':
            week['status']='failed'
    return tasks


def stamp_generation_times(row):
    """Records when each generation task started and finished on the row, so the times survive screens and reloads."""
    operation=row.get('pending') or row.get('last_operation') or {}
    saved=row.get('task_times') or {}
    times=saved.get('times',{}) if saved.get('id')==operation.get('id') else {}
    row['task_times']={'id':operation.get('id'),'times':stamp_task_times(generation_tasks(row),times)}


def timed_generation_tasks(row):
    tasks=generation_tasks(row)
    operation=row.get('pending') or row.get('last_operation') or {}
    saved=row.get('task_times') or {}
    if operation.get('id') and saved.get('id')==operation['id']:apply_task_times(tasks,saved['times'])
    return tasks
