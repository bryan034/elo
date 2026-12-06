"""What the week agent sees of the other weeks' tasks, and the checks on how new tasks link to them."""
import copy
from datetime import date
from uuid import NAMESPACE_URL, uuid5
from elo_shared.runtime import Problem
from app.planning.tasks import ensure_tasks, validate_links

EARLIER_LIMIT=60
LATER_LIMIT=30
LOW_CONFIDENCE=4

def new_task_id(operation_id,key):
    return str(uuid5(NAMESPACE_URL,operation_id+':week-task:'+key))

def task_week(task):
    """The planned week of a task, else the date of its first session."""
    if task.get('week_start'):return str(task['week_start'])
    slots=task.get('schedule') or []
    if slots:return min(str(slot['date']) for slot in slots)
    return str(task['anytime_date']) if task.get('anytime_date') else None

def other_task(task):
    rating=task.get('self_rating') or {}
    return {'task_id':task['id'],'title':task['title'],'label':task.get('label'),'category':task.get('category'),'week_start':task_week(task),
        'status':task['status'],'estimated_minutes':task['estimated_minutes'],'confidence':rating.get('confidence'),'difficulty':rating.get('difficulty'),
        'feel':rating.get('feel'),'has_evidence':bool(task.get('evidence_note')),'prerequisites':list(task.get('prerequisites') or []),
        'repeat_of':task.get('repeat_of')}

def other_weeks(tasks,week):
    """The saved tasks of every other week, so the agent keeps prerequisites in order and never writes the same task twice."""
    placed=[(task_week(task) or '',task) for task in tasks if not task.get('removed')]
    first=week.isoformat()
    ordered=lambda rows:[other_task(task) for _,task in sorted(rows,key=lambda row:row[0])]
    return {'earlier':ordered([row for row in placed if row[0]<first])[-EARLIER_LIMIT:],
        'this_week':ordered([row for row in placed if row[0]==first]),
        'later':ordered([row for row in placed if row[0]>first])[:LATER_LIMIT]}

def record_fields(item,prerequisites):
    """The saved form of a drafted task: its steps as saved steps, or null when it has none, and the resolved prerequisite ids."""
    fields=item.model_dump(mode='json')
    fields['steps']=[{'text':step.text,'minutes':step.minutes} for step in item.steps] or None
    fields['prerequisites']=prerequisites
    return fields

def step_errors(draft):
    errors=[]
    for item in draft.tasks:
        label=f"Task '{item.key}'"
        total=sum(step.minutes for step in item.steps)
        if item.steps and abs(total-item.duration_minutes)>max(10,item.duration_minutes*0.25):
            errors.append(f"{label} has steps totalling {total} minutes against duration_minutes {item.duration_minutes}. Make the step minutes add up to about the task's duration.")
    return errors

def link_errors(draft,existing,end,ids):
    """Unknown, later-week or cyclic prerequisites. Returns the errors and each task's prerequisite ids by key."""
    errors=[];saved={task['id']:task for task in existing if not task.get('removed')};keys={item.key for item in draft.tasks}
    resolved={};stubs=[{'id':task['id'],'prerequisites':list(task.get('prerequisites') or []),'requirement_refs':[]} for task in saved.values()]
    for item in draft.tasks:
        label=f"Task '{item.key}'";found=[]
        for ref in item.prerequisites:
            if ref in keys:found.append(ids[ref])
            elif ref in saved:
                later=[slot for slot in saved[ref].get('schedule') or [] if date.fromisoformat(str(slot['date']))>=end]
                if later:errors.append(f"{label} needs '{ref}' first, but that task is planned for a later week.")
                else:found.append(ref)
            else:errors.append(f"{label} lists prerequisite '{ref}', which is neither a key of this week's tasks nor the task_id of a saved task.")
        resolved[item.key]=found
        stubs.append({'id':ids[item.key],'prerequisites':found,'requirement_refs':[]})
    if errors:return errors,resolved
    plan={'editable_tasks':stubs}
    for item,stub in zip(draft.tasks,stubs[len(saved):]):
        try:validate_links(plan,stub)
        except Problem as problem:errors.append(f"Task '{item.key}' prerequisites are invalid: {problem.detail}")
    return errors,resolved

def poorly_done(task):
    """Whether an earlier task's progress shows it was not done properly."""
    rating=task.get('self_rating') or {}
    if task['status']!='completed' or task.get('definition_review_required') or rating.get('feel')=='too_hard':return True
    if rating.get('confidence') is not None and rating['confidence']<=LOW_CONFIDENCE:return True
    return not rating and not (task.get('evidence_note') or '').strip()

def repeat_errors(draft,existing,pending):
    """A task may repeat an earlier one only with its id, a reason, and progress that shows the earlier one was not done properly."""
    errors=[];saved={task['id']:task for task in existing if not task.get('removed')};unfinished={task['id'] for task in pending};repeated=set()
    for item in draft.tasks:
        label=f"Task '{item.key}'"
        if not item.repeat_of:
            if item.repeat_reason:errors.append(f'{label} gives repeat_reason without repeat_of. Leave it null, or set repeat_of to the task_id it repeats.')
            continue
        target=saved.get(item.repeat_of)
        if not item.repeat_reason:errors.append(f'{label} repeats an earlier task without a repeat_reason.')
        if not target:errors.append(f"{label} repeats '{item.repeat_of}', which is not a saved task.")
        elif item.repeat_of in unfinished:errors.append(f"{label} repeats '{item.repeat_of}', which is unfinished. Decide it in carryover instead.")
        elif not poorly_done(target):errors.append(f"{label} repeats '{item.repeat_of}', but its progress shows it was done properly. Write a new task or leave it.")
        if item.repeat_of in repeated:errors.append(f"'{item.repeat_of}' is repeated by more than one task.")
        repeated.add(item.repeat_of)
    return errors

def in_dependency_order(draft,resolved,ids):
    """The drafted tasks with every prerequisite before the task that needs it, otherwise in the order written."""
    position={ids[item.key]:index for index,item in enumerate(draft.tasks)}
    placed=set();ordered=[];waiting=list(draft.tasks)
    while waiting:
        ready=next(item for item in waiting if all(ident in placed or ident not in position for ident in resolved[item.key]))
        waiting.remove(ready);placed.add(ids[ready.key]);ordered.append(ready)
    draft.tasks=ordered

def replan_view(plan,request):
    """The handoff form of a re-plan request, with the title of the task it names."""
    task=next((t for t in ensure_tasks(copy.deepcopy(plan)) if t['id']==request['task_id'] and not t.get('removed')),None) if plan else None
    if not task:raise Problem('The task to re-plan was not found in your active roadmap.',404,'not_found')
    return {'task_id':task['id'],'title':task['title'],'reasons':list(request.get('reasons') or []),'note':request.get('note')}
