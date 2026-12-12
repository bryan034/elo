"""Deterministic summary of the latest accepted week and the week statistics the week agent reads. Computed from saved tasks on every read; nothing is stored and no model is called."""
import copy
import re
from datetime import date, timedelta
from zoneinfo import ZoneInfo
from elo_shared.skills import normalize
from app.planning.briefs import sub_skills_by_ref
from app.planning.capacity import daily_minutes
from app.planning.practice import identity, task_gains
from app.planning.tasks import ensure_tasks, gap_skill, linked_gaps
from app.planning.weeks import brief_day, day_of, slot_passed

CARRY_EVENTS=('carried','split')
CATEGORIES=('practice','learn','review','project','interview_prep')
HISTORY_WEEKS=8
WEEK=timedelta(days=7)

def shift(day,weeks):
    """The date this many weeks away, held to the calendar's first and last dates."""
    try:return day+weeks*WEEK
    except OverflowError:return date.min if weeks<0 else date.max

def earlier_days(task):
    """Dates the task was scheduled on before a recorded change moved it."""
    days=set()
    for event in task.get('history') or []:
        previous=event.get('previous') or {}
        days.update(day_of(slot['date']) for slot in (event['previous_schedule'] if 'previous_schedule' in event else previous.get('schedule')) or [])
        if previous.get('anytime_date'):days.add(day_of(previous['anytime_date']))
    return days

def task_rows(plan):
    tasks=plan['editable_tasks'] if 'editable_tasks' in plan else ensure_tasks(copy.deepcopy(plan))
    rows=[]
    for task in tasks:
        schedule=task.get('schedule') or []
        slots=[(day_of(slot['date']),slot['duration_minutes']) for slot in schedule]
        if not slots and task.get('anytime_date'):slots=[(day_of(task['anytime_date']),task['estimated_minutes'])]
        removed=bool(task.get('removed'))
        rows.append({'task':task,'removed':removed,'done':task['status']=='completed' and not removed,'slots':slots,'days':{day for day,_ in slots},'earlier':earlier_days(task),
            'first':min((str(slot['date']),slot.get('start_time') or '') for slot in schedule) if schedule else (str(task.get('anytime_date') or ''),''),
            'carries':[event['week_start'] for event in task.get('history') or [] if event.get('event') in CARRY_EVENTS and event.get('week_start')]})
    return rows

def inside(days,low,high):
    return any(low<=day<high for day in days)

def minutes_in(row,low,high):
    return sum(minutes for day,minutes in row['slots'] if low<=day<high)

def outcome(row,low,high,today):
    """How a task planned in this window ended up: completed, rescheduled, not_done or to_do; None when it was never planned in it."""
    here=inside(row['days'],low,high)
    if not (here or inside(row['earlier'],low,high)):return None
    if row['done'] and here:return 'completed'
    if not here:return 'rescheduled'
    return 'not_done' if row['removed'] or high<=today else 'to_do'

def shares(counts):
    """Each count's share of the total in hundredths, adjusted so the shares sum to 1."""
    total=sum(counts.values())
    if not total:return {key:0.0 for key in counts}
    result={key:value*100//total for key,value in counts.items()}
    for key in sorted(counts,key=lambda key:-(counts[key]*100%total))[:100-sum(result.values())]:result[key]+=1
    return {key:value/100 for key,value in result.items()}

def week_outcomes(rows,low,high,today):
    groups={'completed':[],'rescheduled':[],'not_done':[],'to_do':[]}
    for row in rows:
        kind=outcome(row,low,high,today)
        if kind:groups[kind].append(row)
    return groups

def history_row(rows,low,high,today,current=False):
    groups=week_outcomes(rows,low,high,today)
    return {'week_start':low.isoformat(),'tasks':sum(len(group) for group in groups.values()),**shares({kind:len(group) for kind,group in groups.items()}),'current':current}

def past_history(rows,end,today,limit):
    """Up to `limit` of the seven-day weeks before `end` that had planned tasks, oldest first."""
    earliest=min((day for row in rows for day in (*row['days'],*row['earlier'])),default=None)
    found=[];low=shift(end,-1)
    while earliest and len(found)<limit and shift(low,1)>earliest:
        row=history_row(rows,low,shift(low,1),today)
        if row['tasks']:found.append(row)
        if low==date.min:break
        low=shift(low,-1)
    return found[::-1]

def local_today(config,now):
    return now.astimezone(ZoneInfo(config.time_zone)).date()

def week_stats(plan,rows,low,high,today,limit,carried_week):
    """Everything compared between two weeks, for the tasks planned in [low, high). `carried_week` says whether a carry event named this week."""
    groups=week_outcomes(rows,low,high,today)
    scheduled=[row for row in rows if not row['removed'] and inside(row['days'],low,high)]
    carried=[row for row in scheduled if any(carried_week(week) for week in row['carries'])]
    per_day={}
    for row in scheduled:
        for day,minutes in row['slots']:
            if low<=day<high:per_day[day]=per_day.get(day,0)+minutes
    points={}
    for row in groups['completed']:
        for gain in task_gains(plan,row['task']):points[gain['name']]=points.get(gain['name'],0)+gain['points']
    return {'planned':sum(len(group) for group in groups.values()),'shares':shares({kind:len(group) for kind,group in groups.items()}),
        'minutes_completed':sum(minutes_in(row,low,high) for row in groups['completed']),
        'skill_points':round(sum(points.values()),2),'points_by_skill':[{'name':name,'points':round(value,2)} for name,value in sorted(points.items(),key=lambda item:(-item[1],item[0]))],
        'longest_session':max((minutes for row in scheduled for day,minutes in row['slots'] if low<=day<high),default=0),
        'days_over_limit':sum(1 for minutes in per_day.values() if limit and minutes>limit),
        'scheduled':scheduled,'carried':carried,'new_tasks':len(scheduled)-len(carried),'per_day':per_day}

def pair(this,previous,read):
    return {'value':read(this),'previous':None if previous is None else read(previous)}

def last_week_view(this,previous):
    return {'tasks_completed_rate':pair(this,previous,lambda stats:stats['shares']['completed']),'minutes_completed':pair(this,previous,lambda stats:stats['minutes_completed']),
        'skill_points':pair(this,previous,lambda stats:stats['skill_points']),'rescheduled_rate':pair(this,previous,lambda stats:stats['shares']['rescheduled'])}

def planned_stats(plan,rows,low,high,today,limit,carried_week):
    stats=week_stats(plan,rows,low,high,today,limit,carried_week)
    return stats if stats['planned'] else None

def planning_stats(plan,config,now,week):
    """What the week agent sees of the seven days before `week` and the seven before those; None when the earlier week had no tasks."""
    if not plan:return None
    rows=task_rows(plan);today=local_today(config,now);limit=daily_minutes(config) or None
    window=lambda low:planned_stats(plan,rows,low,shift(low,1),today,limit,lambda key:low<=day_of(key)<shift(low,1))
    last=window(shift(week,-1))
    if not last:return None
    before=window(shift(week,-2))
    return {**last_week_view(last,before),'skill_points_by_skill':last['points_by_skill'],
        'carried_over_tasks':[{'task_id':row['task']['id'],'title':row['task']['title'],'minutes':minutes_in(row,shift(week,-1),week),'status':row['task']['status']} for row in last['carried']],
        'days_over_daily_limit':pair(last,before,lambda stats:stats['days_over_limit']),'longest_session_minutes':pair(last,before,lambda stats:stats['longest_session']),
        'history':[{key:row[key] for key in ('week_start','tasks','completed','rescheduled','not_done')} for row in past_history(rows,week,today,HISTORY_WEEKS)]}

def prerequisites_first(rows):
    """Tasks by first session, each after the prerequisites it has among them."""
    ids={row['task']['id'] for row in rows};pending=sorted(rows,key=lambda row:(row['first'],row['task']['title']));result=[];placed=set()
    while pending:
        ready=next((row for row in pending if all(ident in placed or ident not in ids for ident in row['task'].get('prerequisites') or [])),pending[0])
        pending.remove(ready);placed.add(ready['task']['id']);result.append(ready)
    return result

def first_sentence(text):
    return re.split(r'(?<=[.!?])\s+',(text or '').strip(),maxsplit=1)[0]

def skill_index(plan):
    """Plan skills by identity and by name: each gap's own skill and the sub-skills assessed under it."""
    subs=sub_skills_by_ref(plan.get('assessment'));index={}
    for gap in plan.get('gaps') or []:
        for key in (identity(gap_skill(plan,gap)),normalize(gap['name'])):index.setdefault(key,(gap,None))
        for sub in subs.get(gap.get('requirement_ref'),()):
            for key in (identity(sub),normalize(sub['name'])):index.setdefault(key,(gap,sub))
    return index

def skill_rows(plan,source,week_rows,carried_ids,low,high):
    """The plan skills this week's tasks work on, in priority order, with the gain each would add if every task is finished and the minutes they get."""
    index=skill_index(plan);reported={}
    for skill in (source or {}).get('skill_levels') or []:
        for key in (identity(skill),normalize(skill['name'])):reported.setdefault(key,skill)
    kinds={item['ref']:item.get('kind') for item in plan.get('closing_plans') or []};plan_gaps={gap['id']:gap for gap in plan.get('gaps') or []};gaps={}
    for row in week_rows:
        task=row['task'];gains=task_gains(plan,task);found={}
        for gain in gains:
            hit=index.get(identity(gain)) or index.get(normalize(gain['name']))
            if hit:found.setdefault(hit[0]['id'],[]).append((hit[1],gain['points']))
        linked=linked_gaps(plan,task)
        primary=linked[0] if linked else max(found,key=lambda key:sum(points for _,points in found[key]),default=None)
        for gap_id in {*found,*([primary] if primary else [])}:
            entry=gaps.setdefault(gap_id,{'gap':plan_gaps[gap_id],'gain':0.0,'subs':{},'new':0,'carried':0})
            for sub,points in found.get(gap_id,()):
                if sub is None:entry['gain']+=points
                else:
                    entry['gain']+=sub['weight']*points
                    chosen=entry['subs'].setdefault(identity(sub),{'sub':sub,'gain':0.0});chosen['gain']+=points
        if primary:gaps[primary]['carried' if task['id'] in carried_ids else 'new']+=minutes_in(row,low,high)
    def level(skill,read,fallback):
        item=reported.get(identity(skill)) or reported.get(normalize(skill['name'])) or {}
        return item.get(read) if item.get(read) is not None else fallback
    projection=[];priorities=[]
    for entry in sorted(gaps.values(),key=lambda entry:(entry['gap'].get('priority',100),entry['gap']['name'].casefold())):
        gap=entry['gap'];parent=gap_skill(plan,gap)
        projection.append({'name':gap['name'],'canonical_skill_id':parent['canonical_skill_id'],'gap_id':gap['id'],'level':level(parent,'level',None),'gain':round(entry['gain'],2),'target':level(parent,'target',None),
            'sub_skills':[{'name':sub['name'],'canonical_skill_id':sub.get('canonical_skill_id'),'level':level(sub,'level',sub.get('demonstrated_score')),'gain':round(found['gain'],2),'target':level(sub,'target',sub.get('required_score'))}
                for found in entry['subs'].values() for sub in [found['sub']] if found['gain']>0]})
        priorities.append({'name':gap['name'],'kind':kinds.get(gap.get('requirement_ref')),'priority':gap.get('priority',100),'new_minutes':entry['new'],'carried_minutes':entry['carried']})
    return projection,priorities

def week_summary(state,config,active,source,now):
    """The latest accepted week's overview, or None before one is accepted."""
    block=max((item for item in state.get('week_blocks') or [] if item.get('status')=='accepted'),key=lambda item:item['week_start'],default=None)
    if not block or not active:return None
    rows=task_rows(active);today=local_today(config,now);limit=daily_minutes(config) or None
    low,high=day_of(block['start_date']),day_of(block['end_exclusive']);start=day_of(block['week_start'])
    this=week_stats(active,rows,low,high,today,limit,lambda key:key==block['week_start'])
    window=lambda first:planned_stats(active,rows,first,shift(first,1),today,limit,lambda key:first<=day_of(key)<shift(first,1))
    last=window(shift(start,-1));before=window(shift(start,-2))
    carried_rows=prerequisites_first(this['carried']);carried_ids={row['task']['id'] for row in carried_rows}
    new_rows=[row for row in this['scheduled'] if row['task']['id'] not in carried_ids]
    projection,priorities=skill_rows(active,source,this['scheduled'],carried_ids,low,high)
    brief=next((item for item in (state.get('outline_active') or {}).get('weeks') or [] if item['week_start']==block['week_start']),None) or {}
    days=[];day=low
    while day<high:
        days.append({'date':day.isoformat(),'new_minutes':sum(minutes for row in new_rows for when,minutes in row['slots'] if when==day),
            'carried_minutes':sum(minutes for row in carried_rows for when,minutes in row['slots'] if when==day)})
        day+=timedelta(days=1)
    study_days=sum(1 for entry in days if entry['new_minutes'] or entry['carried_minutes'])
    categories=[row['task'].get('category') if row['task'].get('category') in CATEGORIES else 'other' for row in new_rows]
    history=[*past_history(rows,start,today,HISTORY_WEEKS-1),history_row(rows,low,high,today,current=True)]
    return {'block_id':block['id'],'week_start':block['week_start'],'start_date':low.isoformat(),'end_date':(high-timedelta(days=1)).isoformat(),
        'focus':first_sentence(brief.get('expected_outcome')),'skills':[row['name'] for row in projection],
        'planned_minutes':sum(minutes_in(row,low,high) for row in this['scheduled']),'budget_minutes':config.weekly_minutes,'tasks_total':len(this['scheduled']),'study_days':study_days,'rest_days':len(days)-study_days,
        'last_week':last_week_view(last,before) if last else None,'skills_projection':projection,'priorities':priorities,
        'carried':{'minutes':sum(minutes_in(row,low,high) for row in carried_rows),'tasks':[{'task_id':row['task']['id'],'title':row['task']['title']} for row in carried_rows]},
        'added':{'tasks':len(new_rows),'minutes':sum(minutes_in(row,low,high) for row in new_rows),
            'categories':[{'category':name,'tasks':categories.count(name)} for name in sorted({*categories},key=lambda name:(-categories.count(name),(*CATEGORIES,'other').index(name)))]},
        'daily_limit_minutes':limit,'days':days,
        'trackers':{'longest_session_minutes':pair(this,last,lambda stats:stats['longest_session']),'days_over_limit':pair(this,last,lambda stats:stats['days_over_limit']),
            'new_tasks':pair(this,last,lambda stats:stats['new_tasks'])},'history':history}

def projected_work(plan,capacity,start):
    """Unfinished tasks whose remaining sessions all fall between now and `start`: work the user is expected to finish before the planned window, not work left undone."""
    result=[]
    for task in (ensure_tasks(copy.deepcopy(plan)) if plan else []):
        if task.get('removed') or task['status']=='completed':continue
        schedule=task.get('schedule') or []
        if schedule:
            ahead=[slot for slot in schedule if not slot_passed(slot,capacity)]
            if not ahead or any(day_of(slot['date'])>=start for slot in ahead):continue
            minutes=sum(slot['duration_minutes'] for slot in ahead);first=min(str(slot['date']) for slot in ahead)
        elif task.get('anytime_date') and capacity.today<=day_of(task['anytime_date'])<start:
            minutes=task['estimated_minutes'];first=str(task['anytime_date'])
        else:continue
        result.append({'task_id':task['id'],'title':task['title'],'milestone_key':task.get('milestone_key'),'status':task['status'],'minutes_left':minutes,'next_date':first})
    return result

def milestone_progress(plan,outline,pending,upcoming):
    """Per outline milestone: its estimate, the minutes completed, projected to be done before the planned window and left in the backlog, and its checkpoints reached."""
    tasks=[task for task in (ensure_tasks(copy.deepcopy(plan)) if plan else []) if not task.get('removed')]
    saved={m['key']:m for m in (plan or {}).get('milestones') or []}
    total=lambda rows,key,read:sum(read(row) for row in rows if row.get('milestone_key')==key)
    result=[]
    for milestone in outline['milestones']:
        key=milestone['key'];reached={c['key']:c.get('reached_at') for c in (saved.get(key) or {}).get('checkpoints') or []}
        result.append({'key':key,'title':milestone['title'],'projected_start':str(milestone['projected_start']),'projected_end':str(milestone['projected_end']),
            'estimated_minutes':milestone['estimated_minutes'],
            'completed_minutes':total([t for t in tasks if t['status']=='completed'],key,lambda t:t['estimated_minutes']),
            'projected_minutes':total(upcoming,key,lambda t:t['minutes_left']),
            'backlog_minutes':total(pending,key,lambda t:t['estimated_minutes']),
            'checkpoints':[{'key':c['key'],'title':c['title'],'date':str(c['date']),'reached':bool(reached.get(c['key']))} for c in milestone.get('checkpoints') or []]})
    return result


def previous_window(state, start, tasks, pending, progress, capacity):
    """Review the last accepted window, whose dates may differ from a calendar week."""
    blocks = [block for block in state.get('week_blocks',[]) if block['status']=='accepted'
              and day_of(block['end_exclusive'])<=start]
    if not blocks:
        return None
    block = max(blocks,key=lambda b:b['end_exclusive'])
    low, high = day_of(block['start_date']), day_of(block['end_exclusive'])
    overdue = {task['id'] for task in pending}
    members = set(block.get('task_ids',[]))
    members.update(entry['task_id'] for entry in block.get('carryover',[]) if entry.get('schedule'))
    counts = {'completed':0,'backlog':0,'upcoming':0,'rescheduled':0}
    review = []
    for task in tasks:
        days = [day_of(slot['date']) for slot in task.get('schedule') or []]
        if task.get('anytime_date'):
            days.append(day_of(task['anytime_date']))
        if not inside(days,low,high):
            if task['id'] in members:
                counts['rescheduled'] += 1
            continue
        if task['status']=='completed':
            counts['completed'] += 1
        elif task['id'] not in overdue:
            counts['upcoming'] += 1
        else:
            counts['backlog'] += 1
        rating = task.get('self_rating') or {}
        if rating.get('feel')=='too_hard' or (rating.get('confidence') or 10)<=4 or task.get('definition_review_required'):
            review.append(task['title'])
    goals = [{k: brief[k] for k in ('objective','expected_outcome')} for brief in state['outline_active'].get('weeks',[])
             if brief['week_start']==block.get('week_start') or low<=brief_day(day_of(brief['week_start']),capacity)<high]
    checks = [{'key':c['key'],'milestone_key':m['key'],'status':'reached' if c['reached'] else
               'unconfirmed' if day_of(c['date'])<capacity.today else 'upcoming'}
              for m in progress for c in m['checkpoints'] if low<=day_of(c['date'])<high]
    return {'start':str(low),'end_exclusive':str(high),'goals':goals,'tasks':counts,
            'review':review[:10],'checkpoints':checks}
