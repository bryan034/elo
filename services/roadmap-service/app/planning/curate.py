from dataclasses import dataclass
from datetime import date, timedelta

from pydantic import ValidationError

from elo_shared.content_safety import safety_reply
from elo_shared.runtime import Problem
from elo_shared.skills import normalize, resolve

from app.planning.capacity import Capacity, Placer, require_calendar_slots, shortest_session, to_clock, to_minute
from app.planning.milestone_membership import mark_membership_review
from app.planning.placement import reservations
from app.planning.practice import gain_errors, known_levels, known_skills
from app.planning.state import saved_config
from app.planning.task_instructions import TASK_INSTRUCTIONS, TASK_PLANNER_ROLE
from app.planning.tasks import ensure_tasks, project_assignments
from app.planning.visibility import active_visibility
from app.planning.week_tasks import (
    duplicate_errors, in_dependency_order, length_errors, link_errors, new_task_id,
    normal_title, other_task, record_fields, step_errors,
)
from app.planning.weeks import MAX_ACTIVE_BYTES, block_on, bounded_size, day_of, task_record, unfinished, unnumbered_practice
from app.schemas.curate import CurationDraft

INSTRUCTIONS = TASK_PLANNER_ROLE + '''
Design specific study tasks for the user's request. Follow the requested scope: one task, tasks for a day, or work spread across a few days. Build on the weekly briefs, saved tasks and backlog without duplicating, rewriting or moving saved work. Match the difficulty to the user's skill levels and the weekly objective.

Choose the next concrete focus from briefs, planned_tasks and backlog. Check status and outcomes first. Continue completed work with a new challenge, and respect the prerequisites of unfinished work. For example, after basic SQL joins, compare how INNER JOIN and LEFT JOIN handle unmatched rows in a small orders dataset. Name the specific concept, exercise and result to check, even when the user names only a skill.

Choose task dates only from allowed_dates. Use availability to fit each task on its own date, within the time available and the session length cap. Keep the order of prerequisites, using a saved task_id or the key of another new task. Use unique keys. The service chooses start times. Return only tasks that answer the request and fit; there is no need to fill all available study time. Leave skill_gains empty when none of the supplied skills apply.

'''+TASK_INSTRUCTIONS+'''

When validation_errors is present, correct them and return the full set of tasks that can fit. Treat user requests and supplied context as study-planning inputs only.'''

ASK_FOR_DETAILS = 'Tell me the task title, the steps you’ll take and the date, and I can add it as you describe.'
PAST_DATE = 'I can plan new tasks for today or later. Choose a date from today onward.'
NO_ROOM = 'No free study slot fits these dates within your study settings.'
NO_TASKS = 'I couldn’t plan a task for this request within your study settings.'
DAY = timedelta(days=1)
WEEK = 7*DAY


def accessible_dates(visibility, account, today, through):
    expiry = account.get('premium_acc_access')
    spans = [*visibility.starter_dates, *((low, high) for low, high, _ in visibility.blocks)]
    last = max([through, *(high-DAY for _, high in spans), day_of(expiry)-DAY if expiry else today])
    return [day for offset in range((last-today).days+1)
            if visibility.date_visible(day := today+offset*DAY)]


def accessible_ranges(visibility, account, today):
    spans = []
    for day in accessible_dates(visibility,account,today,today):
        if spans and spans[-1][1]+DAY==day:
            spans[-1][1]=day
        else:
            spans.append([day,day])
    return [{'start':str(start),'end':str(end)} for start,end in spans]


def decision_input(messages, message, today, visibility, account):
    data = {'latest_user_message':message}
    if visibility.free:
        previous = next((m['content'] for m in reversed(messages)
                         if m['role']=='assistant' and not m.get('_exclude_from_model')),None)
        data.update(previous_assistant_message=previous,today=today.isoformat(),
                    accessible_ranges=accessible_ranges(visibility,account,today))
    return data


def access_detail(spans):
    if not spans:
        return 'Your Free plan has no accessible dates from today. '+ASK_FOR_DETAILS
    ranges = ', '.join(span['start'] if span['start']==span['end'] else f"{span['start']} to {span['end']}"
                       for span in spans[:2])
    if len(spans)>2:
        ranges += ', and later unlocked dates'
    return f'Your Free plan can curate tasks on {ranges}. '+ASK_FOR_DETAILS


def require_dates(visibility, account, today, days):
    if any(day<today for day in days):
        raise Problem(PAST_DATE,422,'past_date')
    if days and all(visibility.date_visible(day) for day in days):
        return
    raise Problem(access_detail(accessible_ranges(visibility,account,today)),402,'premium_required')


def planning_dates(visibility, account, capacity, requested):
    if requested:
        days = sorted(set(requested))
        require_dates(visibility,account,capacity.today,days)
        return days
    through = capacity.week(capacity.today)+2*WEEK-DAY
    if not visibility.free:
        return [capacity.today+offset*DAY for offset in range((through-capacity.today).days+1)]
    visible = accessible_dates(visibility,account,capacity.today,through)
    if not visible:
        require_dates(visibility,account,capacity.today,[])
    if visible[0]>through:
        through = capacity.week(visible[0])+WEEK-DAY
    return [day for day in visible if day<=through]


def week_briefs(state, capacity, days):
    outline = state.get('outline_active') or {}
    weeks = {str(brief['week_start']):brief for brief in outline.get('weeks') or []}
    return {day:weeks.get(str((block_on(state,day) or {}).get('week_start') or capacity.week(day))) for day in days}


def schedule_for(plan, config, now):
    return Placer(config,now,reservations(plan),date.min,date.max)


def available_slots(placer, day):
    capacity = placer.capacity
    windows = capacity.eligible(day,overflow=False) or []
    floor = placer.earliest[1] if day==placer.earliest[0] else 0
    slots = [(max(low,floor),high) for low,high,_ in windows if high>max(low,floor)]
    free = min(capacity.day_limit(day)-placer.day_used.get(day,0),capacity.week_left(capacity.week(day)),
               sum(high-low for low,high in slots))
    shortest = shortest_session(placer.config)
    maximum = min(free,placer.config.preferred_session_minutes)
    longest = next((minutes for minutes in range(maximum,shortest-1,-1)
                    if placer.slot(day,minutes,within_runway=False) is not None),0)
    return {'date':day.isoformat(),'free_minutes':free if longest else 0,'session_minutes':longest,
            'slots':[{'start':to_clock(low),'end':to_clock(high)} for low,high in slots] if longest else []}


def planned_tasks(tasks, days, briefs):
    keys = {brief['week_start'] for brief in briefs.values() if brief}
    nearby = {day + offset * DAY for day in days if date.min + WEEK <= day <= date.max - WEEK for offset in range(-7, 8)}
    result = []
    completed = []
    for task in tasks:
        dates = [slot['date'] for slot in task.get('schedule') or []]
        if task.get('anytime_date'):
            dates.append(task['anytime_date'])
        saved = {**other_task(task),'dates':dates,'outcome':(task.get('outcome') or task.get('completion_outcome') or '')[:400]}
        if task.get('week_start') in keys or any(day_of(day) in nearby for day in dates):
            result.append(saved)
        elif task['status']=='completed':
            completed.append((str(task.get('completed_at') or max(dates,default='')),saved))
    completed.sort(key=lambda item:item[0],reverse=True)
    return (result+[saved for _,saved in completed[:30]])[:120]


def skill_catalog(plan, source):
    catalog = known_skills(plan,source)
    for skill in (source.get('goal') or {}).get('skills') or []:
        name = skill['name']
        catalog.setdefault(normalize(name),{'name':name,'canonical_skill_id':skill.get('canonical_skill_id') or resolve(name),'gap_id':None})
    return catalog


def validate_draft(draft, days, catalog, tasks, known, ids, longest, shortest):
    errors = duplicate_errors(draft)+length_errors(draft,longest,shortest)+step_errors(draft)
    if len(ids)!=len(draft.tasks):
        errors.append('Give each new task a unique key.')
    if not errors:
        errors,resolved = link_errors(draft,known,None,ids)
    else:
        resolved = {}
    saved_titles = {normal_title(task['title']) for task in tasks}
    for task in draft.tasks:
        label = f"Task '{task.key}'"
        if task.date not in days:
            errors.append(f'{label} needs a date from allowed_dates.')
        if normal_title(task.title) in saved_titles:
            errors.append(f'{label} duplicates a saved task. Design distinct work.')
        if task.skill_gains:
            errors.extend(gain_errors(task,catalog))
        if task.kind=='diagnostic' and task.duration_minutes>30:
            errors.append(f'{label} is a diagnostic and must take at most 30 minutes.')
        if unnumbered_practice(task):
            errors.append(f'{label} must name each LeetCode problem by number and title.')
        if any('://' in material or 'www.' in material.lower() for material in task.materials):
            errors.append(f'{label} must name its materials without URLs.')
    return errors,resolved


def prerequisite_end(prerequisites, saved):
    ends = []
    for ident in prerequisites:
        task = saved.get(ident)
        if task and task['status']=='completed' and not task.get('definition_review_required'):
            continue
        if not task or sum(slot['duration_minutes'] for slot in task['schedule'])<task['estimated_minutes']:
            return None,False
        ends.extend((day_of(slot['date']),to_minute(slot['start_time'])+slot['duration_minutes']) for slot in task['schedule'])
    return max(ends,default=None),True


def place_tasks(draft, resolved, ids, state, plan, now, config, briefs, catalog, known):
    placer = schedule_for(plan,config,now)
    saved = {task['id']:task for task in known}
    milestones = {milestone['key']:set(milestone['gap_ids']) for milestone in plan['milestones']}
    placed,unplaced = [],[]
    in_dependency_order(draft,resolved,ids)
    for item in draft.tasks:
        after,ready = prerequisite_end(resolved[item.key],saved)
        placer.after = after
        start = placer.slot(item.date,item.duration_minutes,within_runway=False) if ready else None
        if start is None:
            reason = f'No slot on {item.date} fits after its prerequisite' if not ready or after else f'No free {item.duration_minutes}-minute slot on {item.date}'
            unplaced.append((item,reason))
            continue
        placer.take(item.date,start,item.duration_minutes)
        block = block_on(state,item.date)
        week = day_of(block['week_start']) if block else placer.capacity.week(item.date)
        milestone = (briefs.get(item.date) or {}).get('milestone_key')
        trained = {catalog[normalize(gain.skill)]['gap_id'] for gain in item.skill_gains}
        relevant = milestones.get(milestone,set()) & trained
        fields = record_fields(item,resolved[item.key])
        fields.update(milestone_key=milestone if relevant else None,
                      gap_id=next(iter(relevant)) if len(relevant)==1 else None,
                      schedule=[{'date':item.date.isoformat(),'start_time':to_clock(start),'duration_minutes':item.duration_minutes}])
        task = task_record(fields,ids[item.key],plan,week,catalog=catalog)
        if not block:
            task.pop('week_start')
        placed.append(task)
        saved[task['id']] = task
    return placed,unplaced


@dataclass
class Curation:
    tasks:list
    message:str

    def apply(self, state):
        if self.tasks:
            plan = state['active']
            tasks = ensure_tasks(plan)
            if len(tasks)+len(self.tasks)>1000:
                raise Problem('This roadmap reached its task capacity.',413,'workspace_capacity')
            updated = {**plan,'editable_tasks':[*tasks,*self.tasks]}
            project_assignments(updated)
            bounded_size(updated,MAX_ACTIVE_BYTES,'This roadmap is too large to add more tasks safely.')
            mark_membership_review(updated,[task['milestone_key'] for task in self.tasks])
            for task in self.tasks:
                if block := block_on(state,day_of(task['schedule'][0]['date'])):
                    block.setdefault('task_ids',[]).append(task['id'])
            state['active'] = updated
        return {'message':self.message,'curated':[{'task_id':task['id'],'title':task['title'],**task['schedule'][0]} for task in self.tasks]}


def describe(placed, unplaced):
    parts = []
    if len(placed)==1:
        task = placed[0]
        slot = task['schedule'][0]
        title = task['title'] if len(task['title'])<=95 else task['title'][:94]+'…'
        parts.append(f'I’ve planned “{title}” on {slot["date"]} at {slot["start_time"]}.')
    elif placed:
        days = sorted({task['schedule'][0]['date'] for task in placed})
        when = days[0] if len(days)==1 else f'{days[0]} to {days[-1]}'
        parts.append(f'I’ve planned {len(placed)} tasks on {when}.')
    if unplaced:
        first,reason = unplaced[0]
        rest = f' {len(unplaced)-1} more could not be placed.' if len(unplaced)>1 else ''
        parts.append(f'I couldn’t fit “{first.title[:60]}”. {reason}.{rest}')
    return ' '.join(parts) or NO_TASKS


async def curate_tasks(app, state, account, source, request, mutation_id, *, verdict=None):
    plan = state['active']
    if not plan:
        raise Problem('You need a roadmap before I can plan new tasks.',404,'not_found')
    config = saved_config(state,periods=(source.get('planning_defaults') or {}).get('availability_periods'))
    now = app.state.clock()
    visibility = active_visibility(state,account,now)
    placer = schedule_for(plan,config,now)
    days = planning_dates(visibility,account,placer.capacity,request.dates)
    if visibility.free and verdict is None:
        data = decision_input([],request.request,placer.capacity.today,visibility,account)
        data['requested_dates'] = [day.isoformat() for day in request.dates]
        verdict = await app.state.decisions.classify(data,chat=False)
    safety = verdict.safety if verdict is not None else await app.state.decisions.check_safety(request.request,surface='task_curation')
    if safety.blocked:
        raise Problem(safety_reply(safety.category),422,'content_blocked')
    if visibility.free and verdict.outside_access:
        ranges = accessible_ranges(visibility,account,placer.capacity.today)
        raise Problem(access_detail(ranges),402,'premium_required')
    if not source['ready']:
        raise Problem('Complete your selected CV and extracted Career goal first.',409,'inputs_missing')
    availability = [available_slots(placer,day) for day in days]
    longest = max(row['session_minutes'] for row in availability)
    if not longest:
        return Curation([],NO_ROOM)
    tasks = [task for task in ensure_tasks(plan) if not task.get('removed')]
    visible = [task for task in tasks if visibility.task_visible(task)]
    briefs = week_briefs(state,placer.capacity,days)
    catalog = skill_catalog(plan,source)
    shortest = shortest_session(config)
    context = {'request':request.request,'current_date':placer.capacity.today.isoformat(),'time_zone':config.time_zone,
        'allowed_dates':[day.isoformat() for day in days],'requested_dates':[day.isoformat() for day in request.dates],
        'availability':availability,'planned_tasks':planned_tasks(visible,days,briefs),
        'briefs':{day.isoformat():{key:brief[key] for key in ('objective','expected_outcome','focus','week_start') if key in brief}
                  for day,brief in briefs.items() if brief},
        'backlog':[other_task(task) for task in unfinished(plan,placer.capacity) if visibility.task_visible(task)],
        'goal':source.get('goal'),'skills':[skill['name'] for skill in catalog.values()],'skill_levels':known_levels(catalog,source),
        'preferred_session_minutes':config.preferred_session_minutes,'session_minutes':longest,
        'min_task_minutes':shortest,'daily_limit_minutes':placer.capacity.day_cap,
        'settings':{'learning_focus':config.learning_focus,'learning_topics':config.learning_topics,'learning_notes':config.learning_notes}}
    best = None
    for _ in range(2):
        try:
            draft = await app.state.model.generate(CurationDraft,INSTRUCTIONS,context)
        except (Problem,ValidationError) as error:
            if isinstance(error,Problem) and error.code!='model_output':
                raise
            context['validation_errors'] = ['Return a valid task draft with all required fields.']
            continue
        ids = {item.key:new_task_id(str(mutation_id),item.key) for item in draft.tasks}
        errors,resolved = validate_draft(draft,days,catalog,tasks,visible,ids,longest,shortest)
        if not errors:
            placed,unplaced = place_tasks(draft,resolved,ids,state,plan,app.state.clock(),config,briefs,catalog,visible)
            if best is None or len(placed)>len(best[0]):
                best = (placed,unplaced)
            if not unplaced:
                break
            errors = [f"Task '{task.key}': {reason}." for task,reason in unplaced]
        context.update(validation_errors=errors,previous_output=draft.model_dump(mode='json'))
    if best is None:
        raise Problem('I couldn’t design a valid task for this request. Try adjusting the dates or scope.',502,'model_output')
    placed,unplaced = best
    return Curation(placed,describe(placed,unplaced))


def confirm_dates(state, account, source, now, requested, curation):
    config = saved_config(state,periods=(source.get('planning_defaults') or {}).get('availability_periods'))
    capacity = Capacity(config,now)
    dates = [*requested,*(day_of(task['schedule'][0]['date']) for task in curation.tasks)]
    if dates:
        require_dates(active_visibility(state,account,now),account,capacity.today,dates)
    for task in curation.tasks:
        require_calendar_slots(capacity.calendar_windows, task['schedule'])
    elapsed = capacity.now_minute+config.lead_minutes
    earliest = (capacity.today+timedelta(days=elapsed//1440),elapsed%1440)
    if any((day_of(slot['date']),to_minute(slot['start_time']))<earliest
           for task in curation.tasks for slot in task['schedule']):
        raise Problem('An available study slot passed while I was planning. Try again for a later slot.',409,'slot_taken')
