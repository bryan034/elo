"""To-do sessions: the roadmap page's read model, and the rules for adding, editing, moving and skipping them.

A session is one scheduled slot of an editable task, or the day of a task without a set time.
Editable tasks stay the saved record; nothing here is stored separately.
"""
import copy
from datetime import date, timedelta
from uuid import uuid4
from elo_shared.competence_scale import practised_level
from elo_shared.runtime import Problem, stamp
from elo_shared.skills import normalize
from app.planning.capacity import Capacity, Placer, merge, require_calendar_free, to_minute, to_clock
from app.planning.milestone_membership import mark_membership_review
from app.planning.practice import effective_skills, identity, known_skills, task_gains
from app.planning.tasks import ensure_tasks, find_task, finished_sessions, fix_slot_ids, project_assignments, requirement_ids, slot_id, validate_links
from app.schemas.roadmap import PlannerConfig

STEP=15
SKIP_REASON='Skipped missed session.'

def calendar(plan,now):
    return Capacity(PlannerConfig.model_validate(plan['config']),now)

def task_day(task,index):
    """The local date of one session, as text."""
    return str(task['anytime_date']) if index is None else str(task['schedule'][index]['date'])

def session_ids(task):
    ids=[slot_id(task,index) for index in range(len(task.get('schedule') or []))]
    return ids or ([task['id']] if task.get('anytime_date') else [])

def prerequisite_views(task,by_id):
    """The task's prerequisites for a session row, each with the session to open: its first unfinished session, else its first."""
    views=[]
    for ident in task.get('prerequisites') or []:
        other=by_id.get(ident)
        if not other or other.get('removed'):continue
        ids=session_ids(other);open_ids=[found for found in ids if found not in finished_sessions(other)]
        views.append({'task_id':ident,'title':other['title'],'done':other['status']=='completed','session_id':(open_ids or ids or [None])[0]})
    return views

def repeat_view(task,by_id):
    earlier=by_id.get(task.get('repeat_of'))
    return {'task_id':earlier['id'],'title':earlier['title'],'reason':task.get('repeat_reason') or ''} if earlier else None

def session_gain(gain,levels,completed):
    skill=levels.get(identity(gain),{})
    level=skill.get('level')
    projected=None if completed else practised_level(level,gain['points'])
    return {**gain,'level':level,'target':skill.get('target'),'projected_level':projected}

def steps_for_slot(task,index):
    steps=task.get('steps')
    slots=task.get('schedule') or []
    if not steps or len(slots)<2 or any(not step.get('minutes') for step in steps):
        return steps
    boundaries={0:0}
    total=0
    for count,step in enumerate(steps,1):
        total+=step['minutes']
        boundaries[total]=count
    start=sum(slot['duration_minutes'] for slot in slots[:index])
    end=start+slots[index]['duration_minutes']
    if total!=sum(slot['duration_minutes'] for slot in slots) or start not in boundaries or end not in boundaries:
        return steps
    return steps[boundaries[start]:boundaries[end]]

def session_views(plan,now,skill_levels=None):
    today=calendar(plan,now).today.isoformat()
    levels={identity(skill):skill for skill in skill_levels or []}
    rows=[];by_id={task['id']:task for task in ensure_tasks(plan)}
    for task in ensure_tasks(plan):
        if task.get('removed'):continue
        places=[(index,str(slot['date']),slot['start_time'],slot['duration_minutes']) for index,slot in enumerate(task.get('schedule') or [])]
        if not places and task.get('anytime_date'):places=[(None,str(task['anytime_date']),None,task['estimated_minutes'])]
        source=task.get('source_assignment') or {};original=task.get('original');rating=task.get('self_rating') or {}
        finished=finished_sessions(task);skills=effective_skills(plan,task);gains=task_gains(plan,task)
        if skill_levels is not None:gains=[session_gain(gain,levels,task['status']=='completed') for gain in gains]
        edited=bool(original and (original['title']!=task['title'] or original['completion_outcome']!=task['completion_outcome']))
        for index,day,start,minutes in places:
            ident=slot_id(task,index);done=task['status']=='completed' or ident in finished
            rows.append({'id':ident,'task_id':task['id'],'title':task['title'],'instructions':task['instructions'],'description':task.get('description'),
                'label':task.get('label'),'materials':task.get('materials') or [],'category':task.get('category'),'outcome':task.get('outcome'),'steps':steps_for_slot(task,index),
                'check_questions':task.get('check_questions') or [],'prerequisites':prerequisite_views(task,by_id),'repeat_of':repeat_view(task,by_id),'completion_criterion':task['completion_outcome'],'date':day,'start_time':start,'duration_minutes':minutes,
                'status':'completed' if done else 'scheduled','completed_at':task.get('completed_at') if task['status']=='completed' else None,'missed':not done and day<today,
                'origin':task.get('origin','generated'),'kind':source.get('kind') or 'study','milestone_key':task.get('milestone_key'),'checkpoint_key':task.get('checkpoint_key'),
                'skills':skills,'skill_gains':gains,'edited':edited,
                'original':{'title':original['title'],'completion_criterion':original['completion_outcome']} if edited else None,
                'notes':task.get('notes'),'confidence':rating.get('confidence'),'difficulty':rating.get('difficulty'),'feel':rating.get('feel'),'rated_at':rating.get('recorded_at'),
                'moved_from_backlog':bool(task.get('backlog_moved_at')),'slots':max(len(places),1)})
    return sorted(rows,key=lambda row:(row['date'],row['start_time'] or '99:99',row['title']))

def locate(plan,session_id):
    """The task and slot index behind a session id; the index is None for an anytime task."""
    for task in ensure_tasks(plan):
        if task.get('removed'):continue
        slots=task.get('schedule') or []
        if not slots and task.get('anytime_date') and task['id']==session_id:return task,None
        for index in range(len(slots)):
            if slot_id(task,index)==session_id:return task,index
    raise Problem('This task was not found in your active roadmap.',404,'not_found')

def record_edit(task,previous):
    """History and override bookkeeping shared with the task edit route."""
    if not previous:return
    task.setdefault('history',[]).append({'at':stamp(),'event':'edited','fields':list(previous),'previous':previous})
    task['overrides']=sorted(set(task.get('overrides',[]))|set(previous))

def choose_skills(plan,source,names,current=()):
    """Resolve submitted names. A skill the task already has stays valid if its source is unavailable."""
    known=known_skills(plan,source);kept={normalize(skill['name']):skill for skill in current or ()};chosen={}
    for name in names:
        key=normalize(name)
        skill=known.get(key) or kept.get(key)
        if not skill:raise Problem('Choose skills from this plan or your Skills Profile.',422,'validation')
        chosen.setdefault(key,skill)
    return list(chosen.values())

def link_own_task(plan,task):
    """A user's task follows its plan skills: their requirements, and the first one's milestone."""
    gaps={gap['id']:gap for gap in plan.get('gaps',[])};known=requirement_ids(plan)
    linked=[gaps[skill['gap_id']] for skill in task.get('skills') or [] if skill.get('gap_id') in gaps]
    before=task.get('milestone_key')
    task['requirement_refs']=list(dict.fromkeys(gap['requirement_ref'] for gap in linked if gap.get('requirement_ref') in known))
    task['requirement_source_hash']=plan.get('assessment_hash');task['requirement_source_id']=plan.get('assessment_id')
    task['milestone_key']=next((m['key'] for gap in linked[:1] for m in plan.get('milestones',[]) if gap['id'] in m.get('gap_ids',[])),None)
    validate_links(plan,task)
    if before!=task['milestone_key']:mark_membership_review(plan,[before,task['milestone_key']])

def busy_on(plan,day,skip=None,extra=(),visible=None):
    """Scheduled time of every current task on a day, except the one session being placed, plus extra (title, slot) reservations."""
    spans=[]
    before=(day-timedelta(days=1)).isoformat()
    def add(slot,title):
        begin=to_minute(slot['start_time']);end=begin+slot['duration_minutes']
        if str(slot['date'])==day.isoformat():spans.append((begin,min(end,1440),title))
        elif str(slot['date'])==before and end>1440:spans.append((0,end-1440,title))
    for task in ensure_tasks(plan):
        if task.get('removed'):continue
        for index,slot in enumerate(task.get('schedule') or []):
            if skip!=(task['id'],index):add(slot,task['title'] if visible is None or visible(task) else '')
    for title,slot in extra:add(slot,title)
    return spans

def slot_placer(plan,capacity,day,skip=None,extra=()):
    reserved=[dict(slot) for task in ensure_tasks(plan) if not task.get('removed') for i,slot in enumerate(task.get('schedule') or []) if skip!=(task['id'],i)]
    reserved.extend({'date':task['anytime_date'],'start_time':None,'duration_minutes':task['estimated_minutes']} for task in ensure_tasks(plan) if not task.get('removed') and not task.get('schedule') and task.get('anytime_date') and skip!=(task['id'],None))
    reserved.extend(dict(slot) for _,slot in extra)
    return Placer(capacity.config,capacity.now,reserved,capacity.start_date,(capacity.target or day)+timedelta(days=1))

def check_time(plan,capacity,skip,day,start,minutes,*,strict,require_upcoming=False,allow_overlap=False,extra=(),visible=None):
    """Reject a time the day cannot hold. Moves are strict; a detail edit may keep a past time or a confirmed overlap.

    skip is the (task id, slot index) being placed, or None; extra holds (title, slot) reservations not yet saved on the plan.
    """
    begin=to_minute(start);end=begin+minutes
    if strict and end>1440:raise Problem('A task must end by midnight. Choose an earlier start or a shorter duration.',422,'validation')
    upcoming=day>capacity.today or (day==capacity.today and begin>=capacity.now_minute)
    if (strict or require_upcoming) and not upcoming:raise Problem('That time has already passed. Choose a later time.',409,'time_passed')
    if strict and capacity.target and day>capacity.target:raise Problem('That day is after your target date.',409,'outside_plan')
    parts=[(day,begin,min(end,1440))]
    if end>1440:parts.append((day+timedelta(days=1),0,end-1440))
    for part_day,low_end,high_end in parts:
        require_calendar_free(capacity.calendar_windows, part_day, low_end, high_end)
        if part_day>=capacity.today and any(low_end<high and low<high_end for low,high in capacity.blackout_windows(part_day)):
            raise Problem('That time is blocked out in your plan settings. Choose another time.',409,'blackout')
    clash=next((title for part_day,low_end,high_end in parts for low,high,title in busy_on(plan,part_day,skip,extra,visible) if low_end<high and low<high_end),None)
    if clash is not None and (strict or not allow_overlap):
        conflict=f'“{clash}”' if clash else 'a scheduled task'
        message=f'That time overlaps {conflict}.'
        raise Problem(message+' Choose another time.' if strict else message,409,'slot_taken' if strict else 'overlap')
    if strict and not slot_placer(plan,capacity,day,skip,extra).accepts(day,begin,minutes):
        raise Problem('That time does not fit your study windows, session limit, breaks or available hours. Choose an available time.',409,'schedule_constraint')

def place(task,index,day,start,minutes,*,update_estimate=True):
    """Put one session at a new time, keeping its saved session id."""
    slot={'date':day.isoformat(),'start_time':start,'duration_minutes':minutes}
    if index is None or not task.get('schedule'):task['schedule']=[slot]
    else:
        if task['schedule'][index].get('id'):slot['id']=task['schedule'][index]['id']
        task['schedule'][index]=slot
    task['anytime_date']=None
    if update_estimate and len(task['schedule'])==1:task['estimated_minutes']=minutes

def move_sessions(plan,capacity,moves,*,visible=None):
    """Move sessions together, so they may swap times; any move that does not fit rejects them all."""
    if len({item.session_id for item in moves})!=len(moves):raise Problem('Move each task only once.',422,'validation')
    prepared=[]
    for item in moves:
        task,index=locate(plan,item.session_id)
        if task['status']=='completed':raise Problem('A finished task cannot be moved. Untick it first.',409,'session_completed')
        minutes=task['estimated_minutes'] if index is None else task['schedule'][index]['duration_minutes']
        prepared.append((item,task,index,minutes,task_day(task,index),copy.deepcopy(task.get('schedule') or [])))
    moving={(task['id'],index) for _,task,index,_,_,_ in prepared}
    final=copy.deepcopy(plan)
    for task in ensure_tasks(final):
        task['schedule']=[slot for index,slot in enumerate(task.get('schedule') or []) if (task['id'],index) not in moving]
        if (task['id'],None) in moving:task['anytime_date']=None
    placed=[]
    for item,task,index,minutes,old_day,previous in prepared:
        check_time(final,capacity,None,item.date,item.start_time,minutes,strict=True,extra=placed,visible=visible)
        placed.append((task['title'] if visible is None or visible(task) else '',{'date':item.date.isoformat(),'start_time':item.start_time,'duration_minutes':minutes}))
    for item,task,index,minutes,old_day,previous in prepared:
        place(task,index,item.date,item.start_time,minutes,update_estimate=False)
        if old_day<capacity.today.isoformat():
            task['backlog_moved_at']=stamp()
        record_edit(task,{'schedule':previous,**({'anytime_date':old_day} if index is None else {})})
    project_assignments(plan)

def study_spans(capacity,day):
    return merge([(to_minute(b.start_time),to_minute(b.start_time)+b.duration_minutes) for b in capacity.config.blocks if b.day==day.weekday()])

def day_options(plan,capacity,day,minutes,skip=None):
    """Free start times on one day: inside study blocks, then the extra-time window around them. Never in a blackout."""
    placer=slot_placer(plan,capacity,day,skip)
    study=study_spans(capacity,day)
    def starts(kind):
        return [begin for low,high,found in capacity.eligible(day) or [] if found==kind
            for begin in range(-(-low//STEP)*STEP,high-minutes+1,STEP) if placer.accepts(day,begin,minutes)]
    preferred=starts('preferred')
    if preferred:return {'rest_day':False,'kind':'study','starts':preferred}
    around=starts('overflow')
    if not study:return {'rest_day':True,'kind':'rest_day' if around else 'none','starts':around}
    later=[start for start in around if start>=study[-1][1]]
    return {'rest_day':False,'kind':'after_block' if around else 'none','starts':later or around}

def horizon(capacity):
    """Today to the Sunday of next week, stopping at the target date."""
    last=capacity.week(capacity.today)+timedelta(days=13)
    if capacity.target:last=min(last,capacity.target)
    day=capacity.today
    while day<=last:
        yield day
        day+=timedelta(days=1)

def free_times(plan,now,minutes,session_id=None,*,split=False):
    capacity=calendar(plan,now);skip=None
    if split:
        if not session_id:raise Problem('Choose a session to split.',422,'validation')
        plan=copy.deepcopy(plan)
        task,_=locate(plan,session_id)
        first=single_slot(task)
        keep=first['duration_minutes']-minutes
        split_start(task,capacity,keep)
        deadline=split_deadline(plan,task)
        first['duration_minutes']=keep
    elif session_id:
        task,index=locate(plan,session_id);skip=(task['id'],index)
    days=[]
    for day in horizon(capacity):
        options=day_options(plan,capacity,day,minutes,skip)
        if split:
            if deadline and day.isoformat()>=deadline:break
            if day.isoformat()<str(first['date']):continue
            if day.isoformat()==str(first['date']):
                options['starts']=[m for m in options['starts'] if m>=to_minute(first['start_time'])+keep]
        days.append({'date':day.isoformat(),'rest_day':options['rest_day'],'kind':options['kind'],'starts':[to_clock(m) for m in options['starts']]})
    return {'today':capacity.today.isoformat(),'days':days}

def backlog_plan(plan,now,session_ids=None,*,visible=None):
    """Earliest free study time for each backlog item, with at most one moved task a day while there is room."""
    plan=copy.deepcopy(plan)
    capacity=calendar(plan,now)
    wanted=None if session_ids is None else set(session_ids)
    task_ids={task['id'] for task in ensure_tasks(plan) if visible is None or visible(task)}
    items=[row for row in session_views(plan,now) if row['missed'] and row['task_id'] in task_ids and (wanted is None or row['id'] in wanted)]
    days=list(horizon(capacity));used=set();moves=[]
    for row in items:
        task,index=locate(plan,row['id']);choice=None
        for preferred in (True,False):
            for spread in (True,False):
                for day in days:
                    if spread and day in used:continue
                    options=day_options(plan,capacity,day,row['duration_minutes'],(task['id'],index))
                    if options['starts'] and (options['kind']=='study')==preferred:
                        choice=(day,options['starts'][0]);break
                if choice:break
            if choice:break
        if choice:
            day,start=choice;used.add(day)
            place(task,index,day,to_clock(start),row['duration_minutes'],update_estimate=False)
        moves.append({'session_id':row['id'],'title':row['title'],'duration_minutes':row['duration_minutes'],
            'date':choice[0].isoformat() if choice else None,'start_time':to_clock(choice[1]) if choice else None})
    return moves

def remove_task(plan,task_id,reason=None):
    """Take a task and all its sessions off the roadmap, keeping its record."""
    task=find_task(plan,task_id);now=stamp()
    task['removed']=True;task['removal']={'at':now,'reason':(reason or '').strip() or None}
    task.setdefault('history',[]).append({'at':now,'event':'removed','reason':task['removal']['reason']})
    mark_membership_review(plan,[task.get('milestone_key')])
    project_assignments(plan)

def skip_session(plan,capacity,session_id):
    task,index=locate(plan,session_id)
    if task['status']=='completed' or task_day(task,index)>=capacity.today.isoformat():
        raise Problem('Only a missed session can be skipped.',409,'not_missed')
    now=stamp()
    if index is not None and len(task['schedule'])>1:
        previous={'schedule':[dict(slot) for slot in task['schedule']]}
        fix_slot_ids(task)
        task['schedule'].pop(index);record_edit(task,previous)
        return
    task['removed']=True;task['removal']={'at':now,'reason':SKIP_REASON}
    task.setdefault('history',[]).append({'at':now,'event':'removed','reason':SKIP_REASON})
    mark_membership_review(plan,[task.get('milestone_key')])

def single_slot(task):
    slots=task.get('schedule') or []
    if len(slots)!=1 or task['status']=='completed' or finished_sessions(task):
        raise Problem('Choose one unfinished, timed session.',409,'task_status_required')
    return slots[0]

def split_deadline(plan,task):
    dates=[str(slot['date']) for other in ensure_tasks(plan)
        if not other.get('removed') and other['status']!='completed' and task['id'] in (other.get('prerequisites') or [])
        for slot in other.get('schedule') or [{'date':other.get('anytime_date')}] if slot.get('date')]
    return min(dates,default=None)

def split_start(task,capacity,keep):
    first=single_slot(task)
    current=date.fromisoformat(str(first['date']))
    end=to_minute(first['start_time'])+keep
    if current<capacity.today or keep<5 or first['duration_minutes']-keep<5 or end>1440 or (current==capacity.today and end<=capacity.now_minute):
        raise Problem('Keep at least five minutes in each part and schedule the second part later.',422,'validation')
    steps=task.get('steps') or []
    if steps and all(step.get('minutes') for step in steps):
        edges=set()
        minutes=0
        for step in steps:
            minutes+=step['minutes']
            edges.add(minutes)
        if minutes!=first['duration_minutes'] or keep not in edges:
            raise Problem('Choose a stopping point between steps.',422,'validation')
    return current,end

def split_session(plan,capacity,task,part,visible):
    if visible and not visible(task):raise Problem('This task was not found in your active roadmap.',404,'not_found')
    keep=part['minutes']
    current,end=split_start(task,capacity,keep)
    day=date.fromisoformat(str(part['date']))
    deadline=split_deadline(plan,task)
    if day<current or (day==current and to_minute(part['start_time'])<end) or (deadline and day.isoformat()>=deadline):
        raise Problem('Schedule the second part after the first and before dependent tasks.',422,'validation')
    slots=task['schedule']
    first=slots[0]
    remaining=first['duration_minutes']-keep
    previous=copy.deepcopy(slots)
    first['duration_minutes']=keep
    check_time(plan,capacity,None,day,part['start_time'],remaining,strict=True,visible=visible)
    slots.append({'id':str(uuid4()),'date':day.isoformat(),'start_time':part['start_time'],'duration_minutes':remaining})
    fix_slot_ids(task)
    if visible and not visible(task):
        raise Problem('Choose a time within your open weeks.',409,'outside_plan')
    record_edit(task,{'schedule':previous})

def save_session(plan,capacity,source,session_id,changes,allow_overlap=False,*,visible=None):
    """Apply one saved draft of a task's details: wording, skills, time, notes and self-ratings."""
    task,index=locate(plan,session_id)
    if 'split' in changes:
        if not changes['split'] or len(changes)!=1 or allow_overlap:
            raise Problem('Save other changes before splitting a session.',422,'validation')
        split_session(plan,capacity,task,changes['split'],visible)
        return
    if any(changes.get(name,'') is None for name in ('title','completion_criterion','skills','date','duration_minutes')):
        raise Problem('Task fields cannot be empty.',422,'validation')
    previous={};had_original=bool(task.get('original'))
    wording={'title':changes.get('title',task['title']),'completion_outcome':changes.get('completion_criterion',task['completion_outcome'])}
    if changes.get('restore_original') and task.get('original'):wording=dict(task['original'])
    for name,value in wording.items():
        if value==task[name]:continue
        if task.get('origin')!='user' and not task.get('original'):
            task['original']={'title':task['title'],'completion_outcome':task['completion_outcome']}
        previous[name]=task[name];task[name]=value
        if name=='completion_outcome' and task['status']=='completed':task['definition_review_required']=True
    if task.get('original') and all(task['original'][name]==task[name] for name in ('title','completion_outcome')):
        task['original']=None
    if 'skills' in changes:
        shown=effective_skills(plan,task)
        chosen=choose_skills(plan,source,changes['skills'],shown)
        if chosen!=shown:
            previous['skills']=task.get('skills');task['skills']=chosen
            if task.get('origin')=='user':link_own_task(plan,task)
    day_text=task_day(task,index)
    start=None if index is None else task['schedule'][index]['start_time']
    minutes=task['estimated_minutes'] if index is None else task['schedule'][index]['duration_minutes']
    new_day=changes.get('date',day_text);new_start=changes['start_time'] if 'start_time' in changes else start
    new_minutes=changes.get('duration_minutes',minutes)
    if (str(new_day),new_start,new_minutes)!=(day_text,start,minutes):
        day=date.fromisoformat(str(new_day))
        previous['schedule']=[dict(slot) for slot in task.get('schedule') or []]
        if index is None:previous['anytime_date']=day_text
        if new_start is None:
            if len(task.get('schedule') or [])>1:raise Problem('This task has several sessions, so each one needs a time.',409,'task_status_required')
            if index is not None:previous['anytime_date']=None
            task['schedule']=[];task['anytime_date']=day.isoformat();task['estimated_minutes']=new_minutes
        else:
            check_time(plan,capacity,(task['id'],index),day,new_start,new_minutes,strict=False,allow_overlap=allow_overlap,visible=visible)
            place(task,index,day,new_start,new_minutes,update_estimate='duration_minutes' in changes and new_minutes!=minutes)
    record_edit(task,previous)
    if had_original and not task.get('original'):
        task['overrides']=[name for name in task.get('overrides',[]) if name not in ('title','completion_outcome')]
    if 'notes' in changes and changes['notes'] is not None and task.get('notes')!=changes['notes']:
        task['notes']=changes['notes'];task['notes_updated_at']=stamp()
    if any(name in changes for name in ('confidence','difficulty','feel')):
        old=task.get('self_rating') or {}
        rating={name:changes.get(name,old.get(name)) for name in ('confidence','difficulty','feel')}
        if rating!={name:old.get(name) for name in rating}:
            task['self_rating']={**rating,'recorded_at':stamp()} if any(rating.values()) else None

def add_session(plan,capacity,source,identifier,session,allow_overlap=False,*,allow_past=False,visible=None):
    """Add a task of the user's own, on one day, timed or anytime."""
    if len(ensure_tasks(plan))>=1000:raise Problem('This roadmap reached its task capacity.',413,'workspace_capacity')
    day=date.fromisoformat(str(session['date']))
    title=session['title'];minutes=session['duration_minutes']
    task={'id':identifier,'title':title,'instructions':title,'completion_outcome':session['completion_criterion'].strip() or f'You finished “{title}”.',
        'estimated_minutes':minutes,'requirement_refs':[],'requirement_source_hash':plan.get('assessment_hash'),'requirement_source_id':plan.get('assessment_id'),
        'prerequisites':[],'milestone_key':None,'schedule':[],'anytime_date':None,'skills':choose_skills(plan,source,session['skills']),
        'status':'not_started','completed_at':None,'evidence_note':None,'history':[],'removed':False,'removal':None,'definition_review_required':False,
        'origin':'user','generated_key':None,'overrides':[],'source_assignment':None}
    if session.get('notes'):task['notes']=session['notes'];task['notes_updated_at']=stamp()
    if session.get('steps'):task['description']='\n'.join(f'{number}. {step}' for number,step in enumerate(session['steps'],1))
    elif session.get('description'):task['description']=session['description']
    if session.get('materials'):
        task['materials']=[f"{item['name']} — {item['url']}" if item['url'] else item['name'] for item in session['materials']]
    if session['start_time'] is None:task['anytime_date']=day.isoformat()
    else:
        check_time(plan,capacity,None,day,session['start_time'],minutes,strict=False,require_upcoming=not allow_past,allow_overlap=allow_overlap,visible=visible)
        place(task,None,day,session['start_time'],minutes)
    ensure_tasks(plan).append(task)
    link_own_task(plan,task)
    project_assignments(plan)
