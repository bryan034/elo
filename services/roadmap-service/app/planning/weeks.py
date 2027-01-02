"""One week of tasks at a time, for an accepted outline.

The week agent (see week_agent.py) writes the week's tasks and proposes what happens to
unfinished work. The service places every session (see placement.py), checks the week
against the agreed hours, and applies nothing until the week is accepted. Published work
stays as canonical editable tasks, so progress, notes, edits and history are never rewritten.
"""
import copy
import json
import logging
import re
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo
from uuid import NAMESPACE_URL, uuid5
from fastapi import Depends, Request
from starlette.concurrency import run_in_threadpool as thread
from elo_shared.plans import FREE_ROADMAP_DETAIL_WEEKS, account_type, singapore_month, singapore_month_start
from elo_shared.dev_sample import SAMPLE
from elo_shared.runtime import ErrorView, Problem, authenticated, begin, digest, launch, stamp
from app.planning.briefs import milestone_minutes, outline_ranks, outside_briefs
from app.planning.goal_alignment import assessment_matches, require_goal_alignment
from app.planning.capacity import OVERRUN_MINUTES, Capacity, Placer, interview_focus, session_break, shortest_session, to_minute
from app.planning.milestone_membership import mark_plan_membership_changes
from app.planning.placement import reservations, week_target
from app.planning.practice import gain_errors, save_completed_legacy_gains, known_skills, saved_gains, split_gains
from app.planning.state import config_digest, evaluation_current, planner_state, roadmap_operation_view, saved_config, schedule_digest, shape_digest
from app.planning.tasks import ensure_tasks, project_assignments
from app.schemas.base import Mutation
from app.schemas.planner import Workspace
from app.schemas.roadmap import OperationAccepted, PlannerConfig
from app.schemas.weeks import CarryDecision, GenerateWeek, ReviewCarryover, TaskBrief

MAX_WEEK_BYTES=256*1024
MAX_ACTIVE_BYTES=3*1024*1024
MAX_UNFINISHED=40
FOCUS_CATEGORIES=('interview_prep','practice')
TIME_PERCENT={'busier':75,'freer':125}

def bounded_size(value,limit,message):
    if len(json.dumps(value,ensure_ascii=False,separators=(',',':'),default=str).encode('utf-8'))>limit:
        raise Problem(message,413,'week_capacity')

def day_of(value):
    return date.fromisoformat(str(value))

def starter_weeks(outline):
    return sorted(item['week_start'] for item in outline.get('weeks', []))[:FREE_ROADMAP_DETAIL_WEEKS]


def access_end(account) -> date | None:
    value = account.get('premium_acc_access')
    return day_of(value) if value else None


def singapore_day(now):
    return now.astimezone(ZoneInfo('Asia/Singapore')).date()


def week_allowance(account, state, now, config=None):
    outline = state.get('outline_active')
    if account_type(account) == 'premium' or not (outline or state.get('outline_candidate')):
        return None
    month = singapore_month(now)
    year, number = map(int, month.split('-'))
    following = f'{year + number // 12}-{number % 12 + 1:02d}'
    needs_token = False
    if outline and state.get('active') and not state.get('week_candidate'):
        chain = planning_windows(state, config or saved_config(state), now, premium=False)
        current = next(chain, None)
        opened = next(chain, None) if current and current['block'] else current
        if opened and not opened['block']:
            needs_token = window_access(opened, outline, account, now)['needs_token']
    return {'week_tokens': week_tokens(account), 'premium_acc_access': access_end(account),
            'next_token_at': singapore_month_start(following), 'needs_token': needs_token}


WEEK_ALLOWANCE_USED = 'Your Free week access has ended. You get a week token each Singapore month, or buy an extra week.'
WEEK_ALLOWANCE_DESCRIPTION = 'The Free account has insufficient week access for this planning window.'


def week_tokens(account):
    return max(0, int(account.get('week_tokens') or 0))


def limited_week(account, outline, key):
    return account_type(account) == 'free' and key not in starter_weeks(outline)


def window_access(window, outline, account, now, *, exempt=False):
    if exempt or not limited_week(account, outline, window['key']):
        return {**window, 'needs_token': False}
    end = access_end(account)
    needs_token = end is None or window['start'] >= end
    if needs_token:
        end = token_access_end(window['start'], now)
    return {**window, 'end': min(window['end'], end), 'needs_token': needs_token}


def token_access_end(start, now):
    """The exclusive end of the seven days one week token buys for a window opening on start, counted from today when start has passed."""
    return max(start, singapore_day(now)) + timedelta(days=7)


WEEK_TOKEN_CONSENT = 'Planning this week uses one week token. Confirm to spend it.'


def check_token_consent(window, consented):
    if window['needs_token'] and not consented:
        raise Problem(WEEK_TOKEN_CONSENT, 409, 'week_token_confirmation_required')


def check_week_allowance(account, window):
    if window['needs_token'] and (not week_tokens(account) or window['start'] >= window['end']):
        raise Problem(WEEK_ALLOWANCE_USED, 429, 'roadmap_monthly_allowance')

def checked_window(state,config,week,account,now,*,revision,consented,confirmed_start,planned_end=None):
    outline=state['outline_active']
    raw=find_window(state,config,now,week,premium=account_type(account)=='premium',accepted=bool(week_block(state,day_of(week))))
    window=window_access(raw,outline,account,now,exempt=revision)
    check_week_allowance(account,window)
    check_token_consent(window,consented)
    first=state.get('first_week') or {}
    deferred=first.get('status')=='awaiting_confirmation' and first.get('outline_id')==outline['id']
    if window['needs_token'] and (deferred or confirmed_start is not None) and str(confirmed_start)!=window['start'].isoformat():
        raise Problem('The week dates changed. Review the dates before spending a token.',409,'week_token_confirmation_required')
    if planned_end and window['end']<planned_end:
        raise Problem('Your week access changed during planning. Refresh and retry.',409,'inputs_changed')
    return window


def reset_day(config):
    return config.plan_day if config.plan_day is not None else (config.week_start_day+6)%7

def window_end(start,config,premium):
    """The exclusive end of a planning window opening on start: seven days on Free; on Premium, through the first reset day at least seven days out."""
    last=start+timedelta(days=6)
    return last+timedelta(days=1+((reset_day(config)-last.weekday())%7 if premium else 0))

def accepted_spans(state):
    return sorted(((day_of(b['start_date']),day_of(b['end_exclusive']),b) for b in [*state.get('week_blocks',[]),*state.get('month_blocks',[])] if b.get('status')=='accepted'),key=lambda span:span[:2])

def brief_day(week,capacity):
    """The date that decides which window plans a weekly brief: the middle of the part of its week inside the roadmap."""
    first=max(week,capacity.start_date);last=min(week+timedelta(days=6),capacity.target or week+timedelta(days=6))
    return first+timedelta(days=max(0,(last-first).days)//2)

def windows(state,config,now,*,premium):
    """The planning windows from the roadmap's first remaining date to its target date.

    Accepted weeks and months keep their dates. Each open window begins where the one before
    ends and runs for `window_end`, stopping short of the next accepted week. A window plans
    the weekly briefs whose week overlaps it and whose middle date falls before its end, unless
    an earlier window took them; it is named by the first of them, or by its first date.
    """
    capacity=Capacity(config,now)
    if not capacity.target:return
    spans=accepted_spans(state);keys={block.get('week_start') for _,_,block in spans}
    briefs=sorted(((state.get('outline_active') or {}).get('weeks') or []),key=lambda w:w['week_start'])
    middle={w['week_start']:brief_day(day_of(w['week_start']),capacity) for w in briefs}
    taken={key for key,day in middle.items() if key in keys or any(low<=day<high for low,high,_ in spans)}
    day=capacity.start
    while day<=capacity.target:
        span=next((span for span in spans if span[0]<=day<span[1]),None)
        if span:
            low,high,block=span
            yield {'key':block.get('week_start') or low.isoformat(),'start':low,'end':high,'block':block,
                'briefs':[w for w in briefs if w['week_start']==block.get('week_start') or low<=middle[w['week_start']]<high]}
            day=high;continue
        end=min([window_end(day,config,premium),capacity.target+timedelta(days=1),*(low for low,_,_ in spans if low>day)])
        chosen=[w for w in briefs if w['week_start'] not in taken and middle[w['week_start']]<end and day_of(w['week_start'])+timedelta(days=7)>day]
        taken.update(w['week_start'] for w in chosen)
        yield {'key':chosen[0]['week_start'] if chosen else day.isoformat(),'start':day,'end':end,'block':None,'briefs':chosen}
        day=end

def planning_windows(state,config,now,*,premium):
    """Skip empty opening windows already passed over by the first-week planner."""
    first=state.get('first_week') or {}
    opening=first.get('week_start') if first.get('outline_id')==state['outline_active']['id'] else None
    for window in windows(state,config,now,premium=premium):
        if opening and window['key']<opening and not window['block']:continue
        opening=None
        yield window

def find_window(state,config,now,key,*,premium,accepted=False):
    """The open window, or with `accepted` the accepted window, named by key; dates before today are left out."""
    capacity=Capacity(config,now)
    if not capacity.target:raise Problem('Choose a target date before planning a week.',409,'generation_blocked')
    for window in windows(state,config,now,premium=premium):
        if window['key']==key and bool(window['block'])==accepted:
            return {**window,'start':max(window['start'],capacity.start)}
    if capacity.start<=day_of(key)+timedelta(days=6) and day_of(key)<=capacity.target:raise Problem('Choose a planning window from your roadmap.',422,'invalid_week')
    raise Problem('This week has no remaining dates within the roadmap.',409,'week_outside_roadmap')

def block_on(state,day):
    """The accepted week whose dates include day."""
    return next((block for low,high,block in accepted_spans(state) if low<=day<high and block in state.get('week_blocks',[])),None)

def week_block(state,week):
    return next((b for b in state.get('week_blocks',[]) if b['week_start']==week.isoformat() and b.get('status')=='accepted'),None)

def week_is_planned(state,week,config,now):
    """Every remaining roadmap date of this week lies in an accepted week or month. A week outside the roadmap needs no plan."""
    capacity=Capacity(config,now)
    if not capacity.target:return True
    spans=accepted_spans(state);day=max(week,capacity.start);last=min(week+timedelta(days=6),capacity.target)
    while day<=last:
        if not any(low<=day<high for low,high,_ in spans):return False
        day+=timedelta(days=1)
    return True

def slot_passed(slot,capacity):
    day=day_of(slot['date'])
    return day<capacity.today or (day==capacity.today and to_minute(slot['start_time'])<capacity.now_minute)

def unfinished(plan,capacity,*,capped=True):
    """Work that needs a decision: not done, with all its planned time already passed, or deferred earlier."""
    if not plan:return []
    result=[]
    for task in ensure_tasks(copy.deepcopy(plan)):
        if task.get('removed') or task['status']=='completed':continue
        schedule=task.get('schedule') or []
        if (schedule and all(slot_passed(slot,capacity) for slot in schedule)) or (not schedule and (task.get('deferred_week') or task.get('anytime_date') and day_of(task['anytime_date'])<capacity.today)):
            result.append(task)
    if capped and len(result)>MAX_UNFINISHED:raise Problem('More than 40 unfinished tasks need review. Review the backlog before planning another week; no work was omitted.',413,'week_capacity')
    return result

def planning(state,now,config=None,ignore_candidate=False,*,account):
    """Which window can be planned now, and why. Next week can be planned at any time; `plan_day` is when it is planned by default: the reset day on Premium, the window's last day on Free."""
    outline=state.get('outline_active');active=state.get('active')
    if not outline or not active:return None
    config=config or saved_config(state);capacity=Capacity(config,now)
    if not capacity.target or capacity.target<capacity.today:return None
    free=account_type(account)=='free'
    chain=planning_windows(state,config,now,premium=not free)
    current=next(chain,None);following=next(chain,None)
    if not current:return None
    today=capacity.today;base,end=current['start'],current['end']
    inside=lambda value:base<=day_of(value)<end
    tasks=[t for t in ensure_tasks(copy.deepcopy(active)) if not t.get('removed')]
    this_week=[t for t in tasks if any(inside(s['date']) for s in t.get('schedule',[])) or t.get('anytime_date') and inside(t['anytime_date'])]
    done=bool(this_week) and all(t['status']=='completed' for t in this_week)
    plan_date=end-timedelta(days=1)
    if not free:
        while plan_date>base and plan_date.weekday()!=reset_day(config):plan_date-=timedelta(days=1)
        if plan_date.weekday()!=reset_day(config):plan_date=end-timedelta(days=1)
    pending=unfinished(active,capacity,capped=False)
    result={'current_week_start':base.isoformat(),'plan_day':plan_date.isoformat(),'week_done':done,'action':None,'week_start':None,'start_date':None,'end_date':None,
        'available':False,'reason':None,'unfinished_count':len(pending),'notice':state.get('week_notice'),'focus':None,
        'unfinished':[{'task_id':task['id'],'title':task['title'],'minutes':task['estimated_minutes']} for task in pending]}
    def dates(window):
        allowed=window_access(window,outline,account,now)
        end=allowed['end'] if allowed['end']>allowed['start'] else window['end']
        return {'week_start':window['key'],'start_date':window['start'].isoformat(),'end_date':(end-timedelta(days=1)).isoformat()}
    candidate=state.get('week_candidate')
    if candidate and not ignore_candidate:
        result.update(action='review',week_start=candidate['week_start'],start_date=candidate['start_date'],end_date=(day_of(candidate['end_exclusive'])-timedelta(days=1)).isoformat(),available=True,reason='preview_ready')
    elif not current['block']:
        result.update(action='plan_this',**dates(current),available=True,reason='week_unplanned')
    elif following and not following['block']:
        starter=free and following['key'] in starter_weeks(outline)[1:]
        result.update(action='plan_next',**dates(following),available=True,reason='starter_week' if starter else 'week_done' if done else 'plan_day' if today>=plan_date else 'early')
    result['focus']=next((week['objective'] for week in outline.get('weeks',[]) if week['week_start']==result['week_start']),None)
    return result

def check_basis(state,source,outline,accepted=True):
    if not outline or (accepted and outline.get('status')!='accepted'):raise Problem('Accept a roadmap outline before planning a week.',409,'outline_required')
    require_goal_alignment(outline,source)
    if not source.get('ready') or not assessment_matches(outline,source):
        raise Problem('Your goal or CV changed. Review the outline first.',409,'inputs_changed')
    if not evaluation_current(source):
        raise Problem('Update your skill evaluation before planning or accepting work.',409,'assessment_required')
    if shape_digest(saved_config(state))!=shape_digest(PlannerConfig.model_validate(outline['config'])):
        raise Problem('Your timeline or weekly hours changed. Review the outline first.',409,'settings_changed')

def revision_basis(active,block,now,config,*,end=None):
    """Release only untouched future generated work belonging to this week.

    Tombstones, notes and history stay intact, and so does any task another kept task needs first.
    Returns an isolated scheduling basis and the IDs explicitly replaced.
    """
    if not active or not block:raise Problem('There is no accepted week to revise.',409,'week_not_found')
    plan=copy.deepcopy(active);tasks=ensure_tasks(plan);belong=set(block.get('task_ids',[]))
    capacity=Capacity(config,now);replaced=[]
    for task in tasks:
        if task['id'] not in belong or task.get('origin')!='generated' or task.get('removed'):continue
        if task.get('status')!='not_started' or task.get('overrides') or any(event.get('event')!='replan_requested' for event in task.get('history') or []) or task.get('evidence_note') or task.get('notes') or task.get('self_rating'):continue
        if not task.get('schedule') or any(slot_passed(slot,capacity) for slot in task['schedule']):continue
        if end and end<day_of(block['end_exclusive']) and any(day_of(slot['date'])>=end for slot in task['schedule']):continue
        replaced.append(task['id'])
    while True:
        released=set(replaced)
        kept={task['id'] for task in tasks if task['id'] in released and any(task['id'] in other.get('prerequisites',[]) for other in tasks if other['id'] not in released and not other.get('removed'))}
        if not kept:break
        replaced=[ident for ident in replaced if ident not in kept]
    plan['editable_tasks']=[task for task in tasks if task['id'] not in set(replaced)]
    project_assignments(plan)
    return plan,replaced

def open_blocks(state,config,now):
    """Accepted weeks that have not ended."""
    today=Capacity(config,now).today.isoformat()
    return [block for block in state.get('week_blocks',[]) if block.get('end_exclusive','')>today]

def released_weeks(state,plan,config,now):
    """The plan with the untouched future work of every accepted week that has not ended released, so a new outline can plan that time."""
    for block in open_blocks(state,config,now):plan,_=revision_basis(plan,block,now,config)
    return plan

def scrap_weeks(state,plan,keys,config,now):
    """Scrap each accepted week that has not ended and holds work of a milestone outside `keys`: its untouched future work is removed and the week is left open to plan again. Returns the plan without that work."""
    tasks={task['id']:task for task in ensure_tasks(copy.deepcopy(plan))} if plan else {}
    for block in open_blocks(state,config,now):
        held=[tasks[ident] for ident in block.get('task_ids',[]) if ident in tasks and not tasks[ident].get('removed')]
        if not any(task.get('milestone_key') and task['milestone_key'] not in keys for task in held):continue
        if len(state.get('week_history',[]))>=100:raise Problem('You’ve reached the limit of changes for this roadmap. Your saved work remains available.',413,'workspace_capacity')
        plan,_=revision_basis(plan,block,now,config)
        state.setdefault('week_history',[]).append(copy.deepcopy(block));state['week_blocks'].remove(block)
    return plan

def task_record(item,identifier,outline,week,*,catalog=None,routine_id=None):
    gap=next((g for g in outline['gaps'] if g['id']==item.get('gap_id')),None)
    result={'id':identifier,'title':item['title'],'label':item.get('label'),'materials':list(item.get('materials') or []),'instructions':item['instructions'],'description':item['description'],
        'completion_outcome':item['completion_outcome'],'estimated_minutes':item['duration_minutes'],
        'requirement_refs':[gap['requirement_ref']] if gap and gap.get('requirement_ref') else [],'requirement_source_hash':outline['assessment_hash'],
        'requirement_source_id':outline['assessment_id'],'prerequisites':list(item.get('prerequisites') or []),
        'milestone_key':item['milestone_key'],'schedule':copy.deepcopy(item.get('schedule',[])),
        'status':'not_started','completed_at':None,'evidence_note':None,'history':[],
        'removed':False,'removal':None,'definition_review_required':False,'skill_gains':saved_gains(item.get('skill_gains') or [],catalog),
        'generated_key':item['key'],'origin':'generated','overrides':[],'week_start':week.isoformat(),
        'source_assignment':{'kind':item.get('kind','study'),'gap_id':item.get('gap_id'),'calendar_uses_title':True}}
    if routine_id:result['routine_rule_id']=routine_id
    result.update({key:copy.deepcopy(item.get(key)) for key in ('category','outcome','steps','repeat_of','repeat_reason')},check_questions=list(item.get('check_questions') or []))
    if item.get('brief_item_id'):result.update({key:item[key] for key in ('brief_item_id','plan_ref','step_id')})
    if item.get('checkpoint_key'):result['checkpoint_key']=item['checkpoint_key']
    return result

def routine_occurrences(outline,config,start,end,now,existing):
    """Place every eligible routine occurrence on its own day, or return an explicit conflict."""
    known={t['id'] for t in ensure_tasks(copy.deepcopy(existing))} if existing else set()
    milestones={m['key'] for m in outline['milestones']}
    placer=Placer(config,now,reservations(existing),start,end);output=[]
    for rule in outline.get('routine_rules',[]):
        if rule['milestone_key'] not in milestones:raise Problem('A routine refers to a missing milestone.',409,'routine_milestone_missing')
        first=day_of(rule['start_date']);last=day_of(rule['end_date']) if rule.get('end_date') else end-timedelta(days=1)
        weekdays=set(rule['weekdays']);day=max(start,first)
        while day<end and day<=last:
            ident=str(uuid5(NAMESPACE_URL,'roadmap:routine:'+rule['id']+':'+day.isoformat()))
            if day.weekday() in weekdays and ident not in known:
                schedule=placer.place(rule['duration_minutes'],only=day)
                if not schedule:
                    raise Problem(f"Routine '{rule['activity']}' cannot fit on {day}. Adjust the routine or your study times before planning this week.",409,'routine_conflict')
                topics=rule.get('topic_progression') or []
                index=sum(1 for n in range((day-first).days+1) if (first+timedelta(days=n)).weekday() in weekdays)-1
                title=' '.join(str(v).strip() for v in (rule['activity'],rule.get('difficulty'),topics[index%len(topics)] if topics else None) if v and str(v).strip())
                if len(title)>160 or len(title.split())>11:raise Problem('Shorten the routine activity, topic or difficulty to fit a task title.',422,'routine_title')
                item={'key':ident,'milestone_key':rule['milestone_key'],'title':title,'label':rule['activity'] if len(rule['activity'])<=160 else title,'instructions':f"{rule['activity']}. Review your work and record one lesson.",
                    'description':f"1. Prepare your practice material for {title}. Choose an exercise suited to this topic and difficulty.\n2. Work through the exercise, checking your approach as you go and noting questions or mistakes.\n3. Review the result, correct mistakes, and save your work with a brief reflection on one lesson.",
                    'completion_outcome':'Save your work and a brief reflection.','duration_minutes':rule['duration_minutes'],'schedule':schedule}
                output.append(task_record(item,ident,outline,placer.capacity.week(day),routine_id=rule['id']))
                output[-1]['source_assignment']['routine_user_wording']=rule.get('user_wording','')
                known.add(ident)
            day+=timedelta(days=1)
    return output

def remaining_scope(outline,existing,routines,end):
    """Per milestone that has begun, the estimated effort not yet given to a task."""
    used={}
    for task in (ensure_tasks(copy.deepcopy(existing)) if existing else [])+routines:
        if task.get('removed'):continue
        used[task.get('milestone_key')]=used.get(task.get('milestone_key'),0)+task.get('estimated_minutes',0)
    return {m['key']:max(0,m['estimated_minutes']-used.get(m['key'],0)) for m in outline['milestones'] if day_of(m['projected_start'])<end}

def carry_limit(config):
    return config.max_carry_minutes if config.max_carry_minutes is not None else (config.weekly_minutes or 0)//2

def slot_end(slot,config):
    """The date and minute from which work that depends on this session may start: its end plus the break it leaves."""
    end=to_minute(slot['start_time'])+slot['duration_minutes']
    return date.fromisoformat(str(slot['date'])),end+session_break(slot['duration_minutes'],config)

def saved_ends(plan,config):
    """When each saved timed task's last session ends, keyed by task id."""
    tasks=ensure_tasks(copy.deepcopy(plan)) if plan else []
    return {task['id']:max(slot_end(slot,config) for slot in task['schedule']) for task in tasks
        if not task.get('removed') and task.get('schedule') and all(slot.get('start_time') for slot in task['schedule'])}

def over_hours(placer,place):
    """Place within the user's hours, or else up to OVERRUN_MINUTES past them."""
    schedule=place()
    if schedule:return schedule
    placer.overrun=OVERRUN_MINUTES
    try:return place()
    finally:placer.overrun=0

def arrange(config,now,existing,start,end,routines,carryover,tasks,feedback=None,ranks=None,reasons=None):
    """Place carried work, then new tasks, spread across the week's study days. Work goes past the user's hours, by at most OVERRUN_MINUTES, only when it fits no other way; what still cannot fit is deferred or listed, never dropped.

    New tasks are placed in the planning order of their closing plans (`ranks`, by plan ref), so the lowest-ranked work is what is left unplaced when the week runs out.

    When the interview focus starts or ends inside the week, interview preparation and practice take its dates first and other work the dates outside it.

    `reasons`, when given, is filled by unplaced task id with ('no_slot', None) or ('prerequisite_unplaced', that prerequisite's id).
    """
    placer=Placer(config,now,reservations(existing)+[slot for task in routines for slot in task['schedule']],start,end,feedback)
    focus=interview_focus(config,placer.capacity.target)
    inside={day for day in placer.days() if focus and focus[0]<=day<=focus[1]}
    outside=set(placer.days())-inside;mixed=bool(inside and outside)
    focused=lambda task:task.get('category') in FOCUS_CATEGORIES
    ranks=ranks or {}
    def rank(task):return ranks.get(task.get('plan_ref'),len(ranks)+1)
    limit=carry_limit(config);carried=0
    placer.spread(sum(entry['minutes'] if entry['action']=='split' else entry['estimated_minutes'] for entry in carryover if entry['action'] in ('carry','split'))+sum(task['estimated_minutes'] for task in tasks))
    for entry in carryover:
        entry['schedule']=[]
        if entry['action'] not in ('carry','split'):continue
        minutes=entry['minutes'] if entry['action']=='split' else entry['estimated_minutes']
        if carried+minutes>limit:
            entry.update(action='defer',adjusted=True,reason=f'Kept in your backlog: carrying it would put more than {limit} minutes of unfinished work into one week.');continue
        schedule=over_hours(placer,lambda:placer.place_spread(minutes))
        if not schedule:
            entry.update(action='defer',adjusted=True,reason='Kept in your backlog: no free study time this week can hold it.');continue
        entry['schedule']=schedule;carried+=minutes
    ends=saved_ends(existing,config)
    results={entry['task_id']:entry['schedule'] if entry['action']=='carry' else [] for entry in carryover}
    for ident,schedule in results.items():
        if schedule:ends[ident]=max(slot_end(slot,config) for slot in schedule)
    needed={ident for task in tasks for ident in task['prerequisites']}
    drafted={task['id'] for task in tasks}|set(results);reasons={} if reasons is None else reasons
    for task in [*(task for task in tasks if task['id'] in needed),*sorted((task for task in tasks if task['id'] not in needed),key=lambda task:(mixed and not focused(task),rank(task),-task['estimated_minutes']))]:
        blocked=next((ident for ident in task['prerequisites'] if ident in drafted and not results.get(ident)),None)
        after=max((ends[ident] for ident in task['prerequisites'] if ident in ends),default=None)
        prefer=(inside if focused(task) else outside) if mixed and task['id'] not in needed else None
        schedule=None if blocked else over_hours(placer,lambda:placer.place_whole(task['estimated_minutes'],after,compact=task['id'] in needed or bool(task['prerequisites']),prefer=prefer))
        results[task['id']]=schedule
        if schedule:ends[task['id']]=slot_end(schedule[-1],config)
        else:reasons[task['id']]=('prerequisite_unplaced',blocked) if blocked else ('no_slot',None)
    placed=[{**task,'schedule':results[task['id']]} for task in tasks if results[task['id']]]
    unplaced=[{**task,'schedule':[]} for task in tasks if not results[task['id']]]
    return placed,unplaced

def focus_errors(tasks,focus):
    """At least half of the new study placed inside the interview focus is interview preparation or practice."""
    if not focus:return []
    first,last=focus
    inside=[(task.get('category') in FOCUS_CATEGORIES,slot['duration_minutes']) for task in tasks for slot in task['schedule'] if first<=day_of(slot['date'])<=last]
    total=sum(minutes for _,minutes in inside);focused=sum(minutes for matches,minutes in inside if matches)
    if focused*2>=total:return []
    return [f'From {first} to {last}, before the interview, only {focused} of {total} new-task minutes are interview_prep or practice. At least half must be: write more of this week as interview_prep or practice tasks and keep other work light.']

def planned_dates(candidate,config,now):
    """A preview's dates from today: its own window, never moved to a new one."""
    capacity=Capacity(config,now);start=max(day_of(candidate['start_date']),capacity.start);end=day_of(candidate['end_exclusive'])
    if start>=end:raise Problem('This week has no remaining dates within the roadmap. Generate a fresh preview.',409,'week_stale')
    return start,end

def week_opening(week,config):
    """Start of the planned week, for validating later projected capacity."""
    return datetime.combine(day_of(week),datetime.min.time(),tzinfo=ZoneInfo(config.time_zone))

def settle_objective_minutes(draft,outline):
    """A replacement brief's minutes are the sum of its items. Outlines saved before closing plans have no items, so their week keeps its saved minutes."""
    saved={row['week_start']:row['estimated_minutes'] for row in outline.get('weeks',[])}
    for change in draft.objective_changes:
        itemised=change.items or outline.get('closing_plans')
        change.estimated_minutes=sum(item.minutes for item in change.items) if itemised else saved.get(change.week_start.isoformat(),0)

def check_week(draft,outline,config,existing,routines,pending,target,scope,*,feedback=None,diagnostics=(),source=None):
    """Every reason the proposed week cannot be used, before any session is placed."""
    errors=[];keys=set();milestones={m['key']:m for m in outline['milestones']};catalog=known_skills(outline,source)
    saved=ensure_tasks(copy.deepcopy(existing)) if existing else []
    normal=lambda text:' '.join(text.casefold().split())
    blocked={(t.get('milestone_key'),normal(t.get('title',''))) for t in [*saved,*routines]}
    new_minutes=0
    for item in draft.tasks:
        label=f"Task '{item.key}'"
        if item.key in keys:errors.append(f'{label} repeats a key.')
        keys.add(item.key)
        signature=(item.milestone_key,normal(item.title))
        if signature in blocked and not item.repeat_of:errors.append(f'{label} repeats saved, unfinished or removed work. Use carryover for unfinished work instead of writing it again.')
        blocked.add(signature)
        errors.extend(gain_errors(item,catalog))
        milestone=milestones.get(item.milestone_key)
        if not milestone:errors.append(f'{label} has an unknown milestone.');continue
        if item.milestone_key not in scope:errors.append(f'{label} belongs to a milestone that has not started yet.')
        if item.gap_id and (item.gap_id not in milestone.get('gap_ids',[]) or not any(g['id']==item.gap_id for g in outline['gaps'])):
            errors.append(f'{label} links a gap outside its milestone.')
        if item.kind=='diagnostic' and not item.gap_id:errors.append(f'{label} needs a specific gap for its diagnostic.')
        if item.kind=='diagnostic' and item.duration_minutes>30:errors.append(f'{label} is a diagnostic and must take at most 30 minutes.')
        if unnumbered_practice(item):errors.append(f"{label} mentions LeetCode without naming problems. List each problem in materials by number and title, such as 'LeetCode 1. Two Sum'.")
        new_minutes+=item.duration_minutes
    known={task['id']:task for task in pending};seen=set()
    for entry in draft.carryover:
        task=known.get(entry.task_id)
        if not task:errors.append(f"Carryover '{entry.task_id}' is not one of the unfinished tasks.");continue
        if entry.task_id in seen:errors.append(f"Carryover '{entry.task_id}' is listed twice.")
        seen.add(entry.task_id)
        if entry.action=='split' and not (entry.minutes and shortest_session(config)<=entry.minutes<task['estimated_minutes']):
            errors.append(f"Carryover '{entry.task_id}' is split, so minutes must be less than its {task['estimated_minutes']} minutes and at least {shortest_session(config)}.")
    room,wanted=new_task_room(draft,pending,config,target,routines,scope,feedback)
    if new_minutes>room+OVERRUN_MINUTES:errors.append(f'New tasks total {new_minutes} minutes but this week has room for {room} after routines and carried work, and at most {OVERRUN_MINUTES} minutes more.')
    slack=max(shortest_session(config),target['target_minutes']//10)
    if not errors and new_minutes<wanted-slack:
        errors.append(f'This week is {wanted-new_minutes} minutes under the user\'s weekly hours. Add specific tasks that advance the goal until new work totals close to {room} minutes.')
    for gap_id in diagnostics:
        if not any(t.kind=='diagnostic' and t.gap_id==gap_id for t in draft.tasks):
            errors.append(f"Gap '{gap_id}' needs a diagnostic of at most 30 minutes in the first planned week.")
    weeks={w['week_start'] for w in outline.get('weeks',[])};changed=set()
    for change in draft.objective_changes:
        label=f"Objective change for {change.week_start}"
        if change.week_start.isoformat() not in weeks or change.week_start.isoformat()<=target['week_start']:errors.append(f'{label} must name a later week of this roadmap.')
        if change.week_start in changed:errors.append(f'{label} is repeated.')
        changed.add(change.week_start)
        if change.milestone_key not in milestones:errors.append(f'{label} has an unknown milestone.')
        if change.estimated_minutes>(config.weekly_minutes or 0):errors.append(f'{label} estimates more than the weekly hours.')
        if any(gap not in {g['id'] for g in outline['gaps']} for gap in change.gap_ids):errors.append(f'{label} names an unknown gap.')
    available=Capacity(config,week_opening(target['week_start'],config)).weeks() if draft.objective_changes else []
    available={row['week_start']:row['usable_minutes'] for row in available}
    for change in draft.objective_changes:
        milestone=milestones.get(change.milestone_key)
        if milestone:
            if change.estimated_minutes and (day_of(milestone['projected_start'])>change.week_start+timedelta(days=6) or day_of(milestone['projected_end'])<change.week_start):errors.append('A revised objective falls outside its milestone dates.')
            if not set(change.gap_ids)<=set(milestone.get('gap_ids',[])):errors.append('A revised objective names skills outside its milestone.')
        if change.estimated_minutes>available.get(change.week_start.isoformat(),0):errors.append('A revised objective exceeds that week’s available study capacity.')
    return errors[:60]

def carried_minutes(entries,config):
    """The unfinished work these decisions put into the week, within the carry-over limit."""
    carried=0
    for entry in entries:
        minutes=entry.get('minutes') if entry['action']=='split' else entry['estimated_minutes']
        if entry['action'] in ('carry','split') and minutes and carried+minutes<=carry_limit(config):carried+=minutes
    return carried

def new_task_room(draft,pending,config,target,routines,scope,feedback):
    """Minutes left for new tasks after routines and carried work, and how many of them the week should use."""
    used=sum(t['estimated_minutes'] for t in routines)+carried_minutes(build_carryover(draft,pending,config),config)
    room=max(0,target['target_minutes']-used)
    percent=TIME_PERCENT.get((feedback or {}).get('time_available'))
    if percent:room=min(room*percent//100,max(0,target['adjusted_minutes']-used))
    wanted=room if scope else 0
    if feedback and feedback.get('workload')=='too_much':wanted=wanted*7//10
    return room,wanted

def unnumbered_practice(item):
    """A task that mentions LeetCode but names no problem number."""
    parts=[item.title,item.label,item.instructions]
    if not isinstance(item,TaskBrief):parts.extend([item.description,*(step.text for step in item.steps),*item.materials])
    text=' '.join(parts)
    return bool(re.search(r'leet\s*code',text,re.I)) and not re.search(r'leet\s*code\s*(?:#|no\.?\s*|problem\s*)?\d{1,4}\b',text,re.I)

def snapshot(task):
    return {key:copy.deepcopy(task.get(key)) for key in ('id','status','removed','schedule','anytime_date','estimated_minutes','title','instructions','description','completion_outcome','milestone_key','prerequisites','requirement_refs','overrides','history','notes','self_rating','definition_review_required')}

def week_basis(outline,existing,start,end,pending):
    """What a preview depends on: the outline, the window's saved tasks and the unfinished work it moves."""
    tasks=ensure_tasks(copy.deepcopy(existing)) if existing else []
    inside=[snapshot(t) for t in tasks if any(start<=day_of(s['date'])<end for s in t.get('schedule',[])) or t.get('anytime_date') and start<=day_of(t['anytime_date'])<end]
    return digest({'outline':[outline['id'],outline['revision']],'week':sorted(inside,key=lambda t:t['id']),'pending':sorted([snapshot(t) for t in pending],key=lambda t:t['id'])})

def last_week_summary(existing,week,capacity=None):
    """The seven days before `week`: tasks and minutes planned and completed, mean self-ratings and, given `capacity`, the unfinished tasks there that still have sessions to come."""
    tasks=[t for t in (ensure_tasks(copy.deepcopy(existing)) if existing else []) if not t.get('removed')]
    previous=week-timedelta(days=7)
    members=[t for t in tasks if any(previous<=day_of(s['date'])<week for s in t.get('schedule',[])) or t.get('anytime_date') and previous<=day_of(t['anytime_date'])<week]
    done=[t for t in members if t['status']=='completed']
    ratings=[t['self_rating'] for t in done if t.get('self_rating')]
    mean=lambda name:round(sum(r[name] for r in ratings if r.get(name))/max(1,sum(1 for r in ratings if r.get(name))),1) if any(r.get(name) for r in ratings) else None
    minutes=lambda t:t['estimated_minutes'] if t.get('anytime_date') else sum(s['duration_minutes'] for s in t.get('schedule',[]) if previous<=day_of(s['date'])<week)
    result={'tasks_planned':len(members),'tasks_completed':len(done),'minutes_planned':sum(minutes(t) for t in members),
        'minutes_completed':sum(minutes(t) for t in done),'average_difficulty':mean('difficulty'),'average_confidence':mean('confidence')}
    if capacity:
        ahead=lambda t:[s for s in t.get('schedule',[]) if previous<=day_of(s['date'])<week and not slot_passed(s,capacity)]
        upcoming=[t for t in members if t['status']!='completed' and (ahead(t) or not t.get('schedule') and t.get('anytime_date') and day_of(t['anytime_date'])>=capacity.today)]
        result.update(tasks_upcoming=len(upcoming),minutes_upcoming=sum(sum(s['duration_minutes'] for s in ahead(t)) or t['estimated_minutes'] for t in upcoming))
    return result

def first_open_week(state,outline,config,now,*,premium=False,replan=False):
    """The window a new outline should open with: the first window from today that can hold study, named as `windows` names it.

    Without `replan` accepted windows are passed over. With it, an accepted week counts too, measured with its untouched future work released, so a replaced outline plans its current week again.
    """
    omitted={item['id'] for item in (outline.get('partial_review') or {}).get('omitted_items',[]) if item['kind']=='week'}
    capacity=Capacity(config,now)
    for window in windows({**state,'outline_active':outline},config,now,premium=premium):
        block=window['block']
        if block and not (replan and block in state.get('week_blocks',[])) or window['briefs'] and all(w['week_start'] in omitted for w in window['briefs']):continue
        basis=revision_basis(state['active'],block,now,config)[0] if block else state.get('active')
        if week_target(config,now,reservations(basis),max(window['start'],capacity.start),window['end'])['target_minutes']:return day_of(window['key'])
    return None

def log_rejection(operation_id,attempt,draft,target,errors):
    logging.getLogger('uvicorn.error').warning('Week draft rejected %s',json.dumps({'operation_id':operation_id,'attempt':attempt,
        'target_minutes':target['target_minutes'],'task_minutes':[t.duration_minutes for t in draft.tasks],'errors':errors[:5]}))

def apply_carry_choices(draft,pending,feedback):
    """With week feedback the user has chosen: every unfinished task is carried, whole or split, except the ones they left out."""
    if feedback is None:return
    skipped=set(feedback.get('skip_task_ids') or ())
    chosen={entry.task_id:entry for entry in draft.carryover}
    for task in pending:
        entry=chosen.get(task['id'])
        action='defer' if task['id'] in skipped else 'split' if entry and entry.action=='split' else 'carry'
        if entry and entry.action==action:continue
        decision=CarryDecision(task_id=task['id'],action=action,
            reason='You chose not to carry this over.' if action=='defer' else 'Carried over from your unfinished work.')
        if entry:draft.carryover[draft.carryover.index(entry)]=decision
        else:draft.carryover.append(decision)

def build_carryover(draft,pending,config):
    """One reviewed decision per unfinished task. A task the model skipped gets the user's default, never silence."""
    chosen={entry.task_id:entry for entry in draft.carryover}
    fallback='defer' if config.unfinished_default=='defer' else 'carry'
    result=[]
    for task in pending:
        entry=chosen.get(task['id'])
        action=entry.action if entry else fallback
        result.append({'task_id':task['id'],'title':task['title'],'milestone_key':task.get('milestone_key'),'status':task['status'],
            'estimated_minutes':task['estimated_minutes'],'action':action,'proposed_action':action,
            'minutes':entry.minutes if entry and entry.action=='split' else None,
            'reason':entry.reason if entry else 'Not finished last week, so it follows your setting for unfinished work.',
            'previous_schedule':copy.deepcopy(task.get('schedule',[])),'schedule':[],'adjusted':False})
    return result

def review_carryover(state,identifier,decisions,now,source=None):
    """Apply the user's own choices to the preview and place the week again. No model call."""
    candidate=state.get('week_candidate')
    if not candidate or candidate['id']!=identifier:raise Problem('The week preview changed. Reload and review it.',409,'week_changed')
    entries={entry['task_id']:entry for entry in candidate['carryover']}
    for decision in decisions:
        entry=entries.get(decision.task_id)
        if not entry:raise Problem('That task is not part of this preview.',404,'not_found')
        if decision.action=='split' and not entry.get('minutes'):raise Problem('This task has no proposed split. Carry, defer or drop it.',422,'validation')
        entry.update(action=decision.action,adjusted=False)
        if decision.action!=entry['proposed_action']:entry['reason']='Your choice.'
    config=saved_config(state,periods=((source or {}).get('planning_defaults') or {}).get('availability_periods'));week=day_of(candidate['week_start'])
    if schedule_digest(config)!=candidate['schedule_hash']:raise Problem('Your settings changed. Generate a fresh preview.',409,'week_stale')
    block=week_block(state,week)
    start,end=planned_dates(candidate,config,now)
    existing,_=revision_basis(state['active'],block,now,config,end=end) if block else (state['active'],[])
    if candidate['basis']!=week_basis(state['outline_candidate'] or state['outline_active'],existing,day_of(candidate['start_date']),day_of(candidate['end_exclusive']),unfinished(existing,Capacity(config,now))):raise Problem('Your saved work changed. Generate a fresh preview.',409,'week_stale')
    routines=[t for t in candidate['tasks'] if t['id'] in candidate.get('routine_task_ids',[])]
    drafts=[{**t,'schedule':[]} for t in [*candidate['tasks'],*candidate.get('unplaced',[])] if t['id'] not in candidate.get('routine_task_ids',[])]
    placed,unplaced=arrange(config,now,existing,start,end,routines,candidate['carryover'],drafts,candidate.get('feedback'),
        ranks=outline_ranks(state['outline_candidate'] or state['outline_active'],config.learning_topics))
    candidate['tasks']=routines+placed;candidate['unplaced']=unplaced

def rehome(plan,milestones):
    """Move each kept task whose milestone the outline no longer has to the outline milestone whose window holds its date, or the nearest one; an undated task goes to the earliest."""
    keys={m['key'] for m in milestones}
    if not milestones:return
    def distance(milestone,day):
        first,last=day_of(milestone['projected_start']),day_of(milestone['projected_end'])
        return 0 if first<=day<=last else min(abs((first-day).days),abs((day-last).days))
    earliest=min(milestones,key=lambda m:str(m['projected_start']))
    for task in ensure_tasks(plan):
        if task.get('removed') or not task.get('milestone_key') or task['milestone_key'] in keys:continue
        slots=task.get('schedule') or []
        day=day_of(slots[0]['date']) if slots else day_of(task['anytime_date']) if task.get('anytime_date') else None
        task['milestone_key']=(min(milestones,key=lambda m:(distance(m,day),str(m['projected_start']))) if day else earliest)['key']

def publish_outline(outline,active):
    """The active plan carrying this outline's milestones, keeping recorded outcomes, reached checkpoints and every task."""
    active=copy.deepcopy(active)
    if active:
        ensure_tasks(active);save_completed_legacy_gains(active)
        previous={m['key']:m for m in active['milestones']}
        milestones=copy.deepcopy(outline['milestones'])
        for m in milestones:
            old=previous.get(m['key'])
            if not old:continue
            outcome=copy.deepcopy(old.get('outcome') or m['outcome'])
            if outcome.get('demonstrated') and old.get('demonstrable_outcome')!=m.get('demonstrable_outcome'):
                outcome['definition_review_required']=True
                outcome.setdefault('previous_definition',old.get('demonstrable_outcome'))
            m['outcome']=outcome
            reached={c['key']:c for c in old.get('checkpoints',[])}
            for checkpoint in m.get('checkpoints',[]):
                prior=reached.get(checkpoint['key']) or {}
                if prior.get('reached_at') and prior.get('title')==checkpoint['title'] and str(prior.get('date'))==str(checkpoint['date']):
                    checkpoint['reached_at']=prior['reached_at']
        rehome(active,milestones)
    else:
        active={'schema_version':'roadmap-v2','id':outline['id'],'assignments':[],'editable_tasks':[],
            'created_at':stamp(),'base_active_id':None,'completed_at_generation':0,'revision_review':[],'changes':None}
        milestones=copy.deepcopy(outline['milestones'])
    for key in ('assessment_id','assessment_hash','assessment','config','config_hash','confirmations_hash','first_planning_week','summary','gaps','deadline_outcome','beyond_deadline','exclusions','generation'):
        active[key]=copy.deepcopy(outline[key])
    active['closing_plans']=copy.deepcopy(outline.get('closing_plans') or [])
    active['roadmap_assessment_id']=outline.get('roadmap_assessment_id')
    active['milestones']=milestones
    project_assignments(active)
    return active

def accept_week(state,source,identifier,now):
    outline=state.get('outline_active');check_basis(state,source,outline)
    candidate=state.get('week_candidate')
    if not candidate or candidate['id']!=identifier:raise Problem('The week preview changed. Reload and review it.',409,'week_changed')
    stale=lambda message:Problem(message+' Generate a fresh preview.',409,'week_stale')
    if candidate['outline_id']!=outline['id'] or candidate['outline_revision']!=outline['revision']:raise stale('Your outline changed.')
    config=saved_config(state,periods=(source.get('planning_defaults') or {}).get('availability_periods'));week=day_of(candidate['week_start'])
    if schedule_digest(config)!=candidate['schedule_hash']:raise stale('Your study settings changed.')
    block=week_block(state,week)
    if block and block['id']!=candidate.get('replaces_block_id'):raise Problem('This week is already accepted.',409,'week_already_accepted')
    if candidate.get('replaces_block_id') and not block:raise stale('The accepted week changed.')
    start,end=planned_dates(candidate,config,now)
    base,replaced=revision_basis(state['active'],block,now,config,end=end) if block else (state['active'],[])
    if replaced!=candidate.get('replaced_task_ids',[]):raise stale('A session in this week has passed or changed.')
    capacity=Capacity(config,now)
    pending=unfinished(base,capacity);moved={entry['task_id'] for entry in candidate['carryover']}
    if candidate['basis']!=week_basis(outline,base,day_of(candidate['start_date']),day_of(candidate['end_exclusive']),pending) or moved!={t['id'] for t in pending}:raise stale('Your progress on this week or on its unfinished work changed.')
    if candidate.get('unplaced'):raise Problem('Some tasks no longer fit this week. Change a carry-over choice or generate a fresh preview.',409,'week_unplaced')
    saved_rules=Placer(config,now,reservations(base),start,end)
    week_rules=Placer(config,now,reservations(base),start,end,candidate.get('feedback'),overrun=OVERRUN_MINUTES)
    routine_ids=set(candidate.get('routine_task_ids',[]))
    proposed=[(task['id'] not in routine_ids,slot) for task in candidate['tasks'] for slot in task['schedule']]+[(True,slot) for entry in candidate['carryover'] if entry['action'] in ('carry','split') for slot in entry['schedule']]
    for adjustable,slot in sorted(proposed,key=lambda item:(item[0],item[1]['date'],item[1]['start_time'])):
        day=day_of(slot['date']);low=to_minute(slot['start_time'])
        if not (week_rules if adjustable else saved_rules).accepts(day,low,slot['duration_minutes']):raise stale('A session has passed, its time was taken or it no longer fits your scheduling rules.')
        for placer in (saved_rules,week_rules):placer.take(day,low,slot['duration_minutes'])
    active=publish_outline(outline,base)
    active['config']=config.model_dump(mode='json');active['config_hash']=config_digest(config)
    at=stamp();tasks={task['id']:task for task in ensure_tasks(active)}
    for entry in candidate['carryover']:
        task=tasks[entry['task_id']];event={'at':at,'event':{'carry':'carried','split':'split','defer':'deferred','drop':'removed'}[entry['action']],
            'week_start':candidate['week_start'],'reason':entry['reason'],'previous_schedule':copy.deepcopy(task.get('schedule',[]))}
        if entry['action'] in ('carry','split'):
            task['schedule']=copy.deepcopy(entry['schedule']);task['anytime_date']=None;task.pop('deferred_week',None)
        elif entry['action']=='defer':
            task['schedule']=[];task['anytime_date']=None;task['deferred_week']=candidate['week_start']
        else:
            task['removed']=True;task['removal']={'at':at,'reason':entry['reason']}
        if entry['action']=='split':
            remaining=task['estimated_minutes']-entry['minutes']
            remainder=copy.deepcopy(task)
            remainder.update(id=str(uuid5(NAMESPACE_URL,task['id']+':remainder:'+candidate['id'])),
                title=task['title'],estimated_minutes=remaining,schedule=[],anytime_date=None,
                status='not_started',completed_at=None,evidence_note=None,notes=None,notes_updated_at=None,
                deferred_week=candidate['week_start'],history=[{'at':at,'event':'split_remainder','reason':entry['reason'],'previous_schedule':[]}])
            remainder['history'][0]['source_task_id']=task['id']
            if task.get('skill_gains'):task['skill_gains'],remainder['skill_gains']=split_gains(task,entry['minutes'])
            remainder['original']=None
            remainder['prerequisites']=[task['id']]
            for dependent in active['editable_tasks']:
                if task['id'] in dependent.get('prerequisites',[]):
                    prior=copy.deepcopy(dependent['prerequisites'])
                    dependent['prerequisites']=[remainder['id'] if ident==task['id'] else ident for ident in prior]
                    dependent.setdefault('history',[]).append({'at':at,'event':'split_dependency','previous':{'prerequisites':prior},'reason':entry['reason']})
            event['estimated_minutes_before_split']=task['estimated_minutes']
            task['estimated_minutes']=entry['minutes']
            active['editable_tasks'].append(remainder)
        task.setdefault('history',[]).append(event)
    active['editable_tasks'].extend(copy.deepcopy(candidate['tasks']));project_assignments(active)
    mark_plan_membership_changes(state['active'],active)
    bounded_size(active,MAX_ACTIVE_BYTES,'This roadmap is too large to add another week safely. Your saved work remains available.')
    if candidate['objective_changes']:
        history=state.setdefault('outline_history',[])
        if len(history)>=100:raise Problem('You’ve reached the limit of changes for this roadmap.',413,'workspace_capacity')
        history.append(copy.deepcopy(outline))
        changes={change['week_start']:change for change in candidate['objective_changes']}
        outside=outside_briefs(outline['milestones'],outline.get('weeks',[]))
        outline['weeks']=[{**w,**{k:v for k,v in changes[w['week_start']].items() if k not in ('previous','reason')},'revised_reason':changes[w['week_start']]['reason']} if w['week_start'] in changes else w for w in outline.get('weeks',[])]
        totals=milestone_minutes(outline['milestones'],outline['weeks'],outside)
        for milestone in outline['milestones']:milestone['estimated_minutes']=totals[milestone['key']]
        outline['revision']+=1
        for accepted in state.get('week_blocks',[]):
            if accepted['week_start'] in changes:accepted['needs_review']=True
    state['active']=active
    record={k:copy.deepcopy(v) for k,v in candidate.items() if k not in ('tasks','basis','replaced_task_ids','unplaced','schedule_hash','routine_task_ids')}
    retained=[i for i in (block or {}).get('task_ids',[]) if i not in replaced]
    record.update(status='accepted',outline_revision=outline['revision'],task_ids=retained+[t['id'] for t in candidate['tasks']],accepted_at=at)
    if block:
        if len(state.get('week_history',[]))>=100:raise Problem('You’ve reached the limit of changes for this roadmap. Your saved work remains available.',413,'workspace_capacity')
        state.setdefault('week_history',[]).append(copy.deepcopy(block))
        record.update(start_date=block['start_date'],end_exclusive=block['end_exclusive'])
        state['week_blocks'][state['week_blocks'].index(block)]=record
    else:state.setdefault('week_blocks',[]).append(record)
    state['week_candidate']=None;state['week_notice']=None
    first=state.get('first_week')
    if first and (first.get('week_start')==candidate['week_start'] or
                  first.get('status')=='awaiting_confirmation' and first.get('outline_id')==outline['id'] and not block):
        first.update(week_start=candidate['week_start'],status='planned',error=None)

def queue_first_week(state,config,now,*,premium,replan=False):
    """Hand the first open window of a newly accepted outline to the week agent, which plans it on the next roadmap read.

    With `replan` the outline replaced another one, so an accepted current week is queued as a revision against the new outline.
    """
    outline=state['outline_active'];week=first_open_week(state,outline,config,now,premium=premium,replan=replan)
    state['first_week']={'outline_id':outline['id'],'week_start':week.isoformat(),'status':'queued','attempts':0,'error':None,'sample':SAMPLE.get(),
        'revision':bool(week_block(state,week))} if week else None

def register_week_routes(app,context,mutate,worker):
    prefix='/api/v1/roadmaps/planner/weeks'
    @app.post(prefix+'/generate',status_code=202,response_model=OperationAccepted,
        responses={409:{'model':ErrorView,'description':'The week or workspace changed, or a required token spend was not confirmed (week_token_confirmation_required).'},
                   429:{'model':ErrorView,'description':WEEK_ALLOWANCE_DESCRIPTION}})
    async def generate(body:GenerateWeek,request:Request,account=Depends(authenticated)):
        row=await thread(app.state.store.load,account['id']);state=planner_state(row);now=app.state.clock()
        key=str(body.mutation_id)
        failed=row.get('last_operation') or {}
        retry=failed.get('id')==key and failed.get('kind')=='week_generate' and failed.get('status')=='failed'
        repeated=retry or any(r['id']==key for r in row['receipts']) or (row.get('pending') or {}).get('id')==key
        if not repeated:
            outline=state.get('outline_active');source=await context(account,plan=outline)
            check_basis(state,source,outline)
            first=state.get('first_week') or {}
            if body.retry_first_week and (body.revision!=bool(first.get('revision')) or body.feedback or first.get('status')!='failed'
                    or first.get('week_start')!=body.week_start.isoformat() or first.get('outline_id')!=outline['id']):
                raise Problem('There is no failed first week to retry for this outline.',409,'week_not_found')
            config=saved_config(state,periods=(source.get('planning_defaults') or {}).get('availability_periods'));block=week_block(state,body.week_start)
            window=checked_window(state,config,body.week_start.isoformat(),account,now,revision=body.revision,
                                  consented=body.confirm_token,confirmed_start=body.confirmed_start_date)
            if body.replan_request and not body.revision:raise Problem('A task can only be re-planned by revising its accepted week.',422,'validation')
            if body.revision:
                if not block:raise Problem('There is no accepted week to revise.',409,'week_not_found')
            else:
                if block:raise Problem('This week is already accepted. Request a revision to review changes.',409,'week_already_accepted')
                open_week=planning(state,now,config,ignore_candidate=True,account=account)
                if not open_week or open_week['week_start']!=body.week_start.isoformat():
                    raise Problem('This week cannot be planned yet. Plan the current week first.',409,'week_not_open')
            candidate_base,_=revision_basis(state['active'],block,now,config,end=window['end']) if body.revision else (state['active'],[])
            pending=unfinished(candidate_base,Capacity(config,now))
            candidate=state.get('week_candidate') or {}
            if candidate.get('week_start')==body.week_start.isoformat() and bool(candidate.get('replaces_block_id'))==body.revision and candidate.get('outline_id')==outline['id'] \
                    and candidate.get('basis')==week_basis(outline,candidate_base,window['start'],window['end'],pending) and candidate.get('schedule_hash')==schedule_digest(config) and candidate.get('feedback')==(body.feedback.model_dump(mode='json') if body.feedback else None):
                raise Problem('A preview for this week is already available to review.',409,'week_preview_exists')
        row=await thread(begin,app.state.store,account['id'],body,'week_generate',True)
        if row.get('pending'):launch(app,account['id'],account['token'],worker)
        return {'version':row['version'],'operation':roadmap_operation_view(row,account)}

    @app.post(prefix+'/{identifier}/carryover',response_model=Workspace)
    async def carryover(identifier:str,body:ReviewCarryover,request:Request,account=Depends(authenticated)):
        def apply(row,source):
            review_carryover(planner_state(row),identifier,body.decisions,app.state.clock(),source);return row
        return await mutate(body,account,apply,operation='week.carryover:'+identifier)

    @app.post(prefix+'/{identifier}/accept',response_model=Workspace)
    async def accept(identifier:str,body:Mutation,request:Request,account=Depends(authenticated)):
        def apply(row,source):
            accept_week(planner_state(row),source,identifier,app.state.clock());return row
        return await mutate(body,account,apply,operation='week.accept:'+identifier,mark_baseline=True)

    @app.post(prefix+'/{identifier}/discard',response_model=Workspace)
    async def discard(identifier:str,body:Mutation,request:Request,account=Depends(authenticated)):
        def apply(row,_source):
            state=planner_state(row);candidate=state.get('week_candidate')
            if not candidate or candidate['id']!=identifier:raise Problem('The week preview changed. Reload before discarding it.',409,'week_changed')
            state['week_candidate']=None
            return row
        return await mutate(body,account,apply,operation='week.discard:'+identifier)
