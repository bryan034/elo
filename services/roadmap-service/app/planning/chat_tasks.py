"""Changing single tasks from the adviser chat, through the same rules the roadmap page's task routes use."""
import copy
from datetime import timedelta
from uuid import NAMESPACE_URL, uuid5
from starlette.concurrency import run_in_threadpool as thread
from elo_shared.runtime import Problem, stamp
from elo_shared.skills import normalize
from app.planning.capacity import to_clock
from app.planning.chat_weeks import day_label
from app.planning.curate import ASK_FOR_DETAILS
from app.planning.practice import known_skills
from app.planning.sessions import add_session, calendar, day_options, locate, move_sessions, remove_task, session_views, skip_session
from app.planning.state import planner_state
from app.planning.tasks import ensure_tasks, project_assignments, set_task_status
from app.schemas.roadmap import SessionMove

SESSION_FIELDS=('id','task_id','title','date','start_time','duration_minutes','status','missed')
SESSION_LIMIT=60
DEFAULT_MINUTES=45
NEEDED={'add':('title','date'),'move':('session_id','date')}
NEEDS_ROADMAP='You need a roadmap first, so I haven’t changed any tasks.'

def chat_sessions(plan,now,visible=None):
    """The sessions the chat can act on: the next 14 days first, then the most recently missed."""
    plan=copy.deepcopy(plan);today=calendar(plan,now).today
    first,last=today.isoformat(),(today+timedelta(days=13)).isoformat()
    tasks={task['id']:task for task in ensure_tasks(plan)}
    rows=[row for row in session_views(plan,now) if visible is None or visible(tasks[row['task_id']])]
    coming=[row for row in rows if first<=row['date']<=last]
    missed=[row for row in reversed(rows) if row['missed']]
    return [{name:row[name] for name in SESSION_FIELDS} for row in sorted((coming+missed)[:SESSION_LIMIT],key=lambda row:row['date'])]

def free_start(plan,capacity,day,minutes,skip=None):
    starts=day_options(plan,capacity,day,minutes,skip)['starts']
    return to_clock(starts[0]) if starts else None

def add(plan,capacity,source,identifier,action,visible):
    if not any(task['id']==identifier for task in ensure_tasks(plan)):
        minutes=action.duration_minutes or DEFAULT_MINUTES
        known=known_skills(plan,source)
        add_session(plan,capacity,source,identifier,{'title':action.title,'description':action.description,'completion_criterion':action.completion_criterion or '',
            'skills':[name for name in action.skills if normalize(name) in known],'date':action.date.isoformat(),
            'start_time':action.start_time or free_start(plan,capacity,action.date,minutes),'duration_minutes':minutes},allow_past=True,visible=visible)
    task=next(task for task in ensure_tasks(plan) if task['id']==identifier)
    when=f"at {task['schedule'][0]['start_time']}" if task['schedule'] else 'at any time that day'
    return f"I’ve added “{task['title']}” on {day_label(action.date)} {when} ({task['estimated_minutes']} min)."

def move(plan,capacity,action,visible):
    task,index=locate(plan,action.session_id)
    minutes=task['estimated_minutes'] if index is None else task['schedule'][index]['duration_minutes']
    start=action.start_time or free_start(plan,capacity,action.date,minutes,(task['id'],index))
    if not start:raise Problem(f'There’s no free time on {day_label(action.date)} for it. Choose another day or give a time.',409,'no_free_time')
    move_sessions(plan,capacity,[SessionMove(session_id=action.session_id,date=action.date,start_time=start)],visible=visible)
    return f"I’ve moved “{task['title']}” to {day_label(action.date)} at {start}."

def apply_action(plan,capacity,source,identifier,action,listed,visible=None):
    """Make one change on the plan and return the sentence that reports it; raises Problem when it cannot be made."""
    missing=[name.replace('_',' ') for name in NEEDED.get(action.kind,('session_id',)) if getattr(action,name) is None]
    if missing:raise Problem(f"I need the {' and '.join(missing)} for that.",422,'validation')
    if action.kind=='add':return add(plan,capacity,source,identifier,action,visible)
    if action.session_id not in listed:raise Problem('This task was not found in your active roadmap.',404,'not_found')
    if action.kind=='move':return move(plan,capacity,action,visible)
    task,_=locate(plan,action.session_id);title=task['title']
    if action.kind=='remove':
        remove_task(plan,task['id'])
        return f'I’ve removed “{title}”.'
    if action.kind=='complete':
        set_task_status(plan,task['id'],'completed',task.get('evidence_note'),action.session_id)
        return f'I’ve marked “{title}” as done.'
    skip_session(plan,capacity,action.session_id);project_assignments(plan)
    return f'I’ve skipped “{title}”.'

def failure(plan,action,error):
    if action.kind=='add':name=f'“{action.title}”' if action.title else 'a task'
    else:
        try:name=f"“{locate(plan,action.session_id)[0]['title']}”"
        except Problem:name='that task'
    return f'I couldn’t {action.kind} {name}: {error.detail}'

async def save_chat_plan(app,plan,account,pending):
    plan['id']=str(uuid5(NAMESPACE_URL,account['id']+':roadmap:'+pending['id']+':'+pending['token']))
    plan.update(updated_at=stamp(),request_hash=pending['hash'])
    return await thread(app.state.store.save_result,account['id'],plan)

def user_task_details(action,messages):
    if not action.title or not action.description or not action.date:
        return False
    supplied=[normalize(message['content']) for message in messages[-12:] if message['role']=='user']
    for text in (action.title,action.description,action.completion_criterion):
        if not text:continue
        detail=normalize(text).strip(' .!?')
        if not detail or not any(detail in message for message in supplied):return False
    return True

async def act_from_chat(app,row,account,source,actions,listed,visible=None,*,outside_access=False):
    """Apply each task action in order and save the roadmap once. A failed action changes nothing. Returns the reply to append."""
    state=planner_state(row)
    if not state['active']:return NEEDS_ROADMAP
    before=copy.deepcopy(state['active']);ensure_tasks(before);project_assignments(before)
    plan=before;pending=row['pending'];outcomes=[]
    for index,action in enumerate(actions):
        if outside_access and action.kind=='add' and not user_task_details(action,row['messages']):
            if ASK_FOR_DETAILS not in outcomes:outcomes.append(ASK_FOR_DETAILS)
            continue
        mutation=uuid5(NAMESPACE_URL,f"{pending['id']}:task-action:{index}")
        identifier=str(uuid5(NAMESPACE_URL,f"{account['id']}:task:{mutation}"))
        working=copy.deepcopy(plan)
        try:outcomes.append(apply_action(working,calendar(working,app.state.clock()),source,identifier,action,listed,visible))
        except Problem as error:outcomes.append(failure(plan,action,error))
        else:plan=working
    if plan!=before:
        state['active']=await save_chat_plan(app,plan,account,pending)
    return '\n'.join(outcomes)
