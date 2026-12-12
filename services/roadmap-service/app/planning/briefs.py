"""Gaps derived from Assessment's closing plans, and the checks that keep weekly briefs tied to those plans. No model calls happen here."""
import copy
import re
from datetime import date, timedelta
from uuid import NAMESPACE_URL, uuid5
from elo_shared.skills import normalize, resolve
from app.planning.tasks import ensure_tasks
from app.planning.validator import issue

IMPORTANCE_BY_POINTS={3:'essential',2:'important',1:'supporting'}
IMPORTANCE_ORDER=('essential','important','supporting')

WEEK_MINUTES=7*24*60
MILESTONE_MINUTES=60000

VAGUE_START=re.compile(r'(?:study|learn|review|revise|practi[sc]e|work(?:ing)? on|continue|understand|improve|go through|get familiar|explore|focus on|keep)\b',re.I)

def deliverable_of(item):
    """The deliverable of a brief item; an item saved before deliverables reads as its title."""
    value=item.get('deliverable') if isinstance(item,dict) else item.deliverable
    return value or (item['title'] if isinstance(item,dict) else item.title)

def deliverable_errors(label,item):
    """A brief item must name something countable the user will produce, not a topic to study."""
    text=(item.deliverable or '').strip()
    if not text:return [issue('brief_deliverable_missing',f"{label} item '{item.id}' needs a deliverable: a short imperative with its amount, such as 'Solve 12 LeetCode easy array problems'.")]
    errors=[]
    if len(text.split())<3 or (VAGUE_START.match(text) and item.quantity is None and not re.search(r'\d',text)):
        errors.append(issue('brief_deliverable_vague',f"{label} item '{item.id}' deliverable '{text}' is vague. Name something countable or checkable the user produces, such as 'Solve 12 LeetCode easy array problems' or 'Build a command-line calculator in Python with tests'."))
    return errors

def settle_quantity(item):
    """Clear a quantity the deliverable text does not state, so the count never contradicts what the user reads."""
    if item.quantity is not None and not re.search(rf'(?<!\d){item.quantity}(?!\d)',item.deliverable or ''):item.quantity=None

def part(value,name,default=None):
    return value.get(name,default) if isinstance(value,dict) else getattr(value,name,default)

def as_date(value):
    return value if isinstance(value,date) else date.fromisoformat(str(value))

def brief_minutes(week):
    """A weekly brief's effort: the total of its items' minutes, or its estimate when it has no items."""
    items=part(week,'items') or []
    return min(WEEK_MINUTES,sum(part(item,'minutes') for item in items)) if items else part(week,'estimated_minutes',0)

def saved_work(plan):
    """A plan's saved tasks by milestone: the minutes they hold in sessions or on an anytime date, their estimates, and every saved task id."""
    tasks=ensure_tasks(copy.deepcopy(plan)) if plan else []
    allocated={};estimated={}
    for task in tasks:
        key=task.get('milestone_key')
        if task.get('removed') or not key:continue
        estimated[key]=estimated.get(key,0)+task.get('estimated_minutes',0)
        allocated[key]=allocated.get(key,0)+(task['estimated_minutes'] if not task.get('schedule') and task.get('anytime_date') else sum(slot['duration_minutes'] for slot in task.get('schedule',[])))
    return allocated,estimated,{task['id'] for task in tasks}

def routine_task_id(rule_id,day):
    return str(uuid5(NAMESPACE_URL,'roadmap:routine:'+rule_id+':'+day.isoformat()))

def routine_dates(rule,start,known_ids=()):
    """Dates from `start` on which a routine creates a task that is not saved yet."""
    day=as_date(part(rule,'start_date'));end=as_date(part(rule,'end_date'));weekdays=part(rule,'weekdays')
    while day<=end:
        if day.weekday() in weekdays and day>=start and routine_task_id(part(rule,'id'),day) not in known_ids:yield day
        day+=timedelta(days=1)

def routine_minutes(rules,start,known_ids=()):
    """Minutes of the routine occurrences still to be created from `start`, by milestone key. A routine longer than a year counts nothing."""
    minutes={}
    for rule in rules:
        if (as_date(part(rule,'end_date'))-as_date(part(rule,'start_date'))).days>366:continue
        key=part(rule,'milestone_key')
        minutes[key]=minutes.get(key,0)+part(rule,'duration_minutes')*sum(1 for _ in routine_dates(rule,start,known_ids))
    return minutes

def saved_minutes(plan):
    """Each milestone's saved tasks, by the larger of their estimates and the time they hold."""
    allocated,estimated,_=saved_work(plan)
    return {key:max(allocated.get(key,0),estimated.get(key,0)) for key in allocated.keys()|estimated.keys()}

def outside_briefs(milestones,weeks):
    """Each milestone's effort outside its weekly briefs, as an outline records it: its estimate less its briefs' minutes, never below zero."""
    briefs=milestone_minutes(milestones,weeks)
    return {part(m,'key'):max(0,part(m,'estimated_minutes')-briefs[part(m,'key')]) for m in milestones}

def capstone_minutes(milestones,start,end):
    """The minutes of the capstone checkpoints dated from `start` up to, not including, `end`."""
    return sum(part(c,'estimated_minutes',0) or 0 for m in milestones for c in part(m,'checkpoints') or [] if start<=as_date(part(c,'date'))<end)

def milestone_minutes(milestones,weeks,carried=None):
    """Each milestone's estimated minutes by key: the minutes of the weekly briefs assigned to it and of its capstones, plus `carried`, its effort outside the briefs."""
    totals={part(m,'key'):(carried or {}).get(part(m,'key'),0)+sum(part(c,'estimated_minutes',0) or 0 for c in part(m,'checkpoints') or []) for m in milestones}
    for week in weeks:
        key=part(week,'milestone_key')
        if key in totals:totals[key]+=brief_minutes(week)
    return {key:min(MILESTONE_MINUTES,minutes) for key,minutes in totals.items()}

def slug(text):
    return re.sub(r'[^a-z0-9]+','-',text.lower()).strip('-')[:80].rstrip('-')

def gap_ids(plans):
    """A stable, unique gap id for each closing plan ref: the ref without its kind prefix when that is free, else the whole ref."""
    taken={};used=set()
    for plan in plans:
        ref=plan['ref'];tail=ref.split(':',1)[-1]
        choice=next((value for value in (slug(tail),slug(ref)) if value and value not in used),None)
        if not choice:
            base=(slug(ref) or 'gap')[:74];number=2
            while f'{base}-{number}' in used:number+=1
            choice=f'{base}-{number}'
        taken[ref]=choice;used.add(choice)
    return taken

def derived_gaps(plans):
    """One gap per closing plan. A plan without a baseline level opens with a diagnostic."""
    identifiers=gap_ids(plans)
    return [{'id':identifiers[plan['ref']],'name':plan['name'],'requirement_ref':plan['ref'],'source':'stated','inference_reason':None,
        'status':'unknown' if plan['baseline'].get('level') is None else 'confirmed_gap','priority':plan['priority'],'plan_impact':'material',
        'resolution':'diagnostic' if plan['baseline'].get('level') is None else None,'confirmation_question':None,'rationale':plan['target']['summary']}
        for plan in plans]

def sub_skills_by_ref(assessment):
    return {gap['ref']:sorted(gap['sub_skills'],key=lambda skill:-skill['gap_priority'])
        for gap in (assessment or {}).get('job_skill_gaps') or [] if gap.get('sub_skills')}

def unrated_as_zero(plan):
    baseline=plan.get('baseline')
    return {**plan,'baseline':{**baseline,'level':baseline.get('level') or 0}} if baseline else plan

def sub_skill_focus(sub_skills):
    return [{'name':skill['name'],'importance':skill['importance'],'weight':skill['weight'],
        'baseline_level':skill['demonstrated_score'] or 0,'target_level':skill['required_score'],'gap_priority':skill['gap_priority']}
        for skill in sub_skills if skill['gap_priority']>0]

def prioritize_steps(plans,sub_skills):
    result=[]
    for plan in plans:
        priorities={skill['name']:skill['gap_priority'] for skill in sub_skills.get(plan['ref'],())}
        steps=plan['steps']
        if any(step.get('sub_skill') in priorities for step in steps):
            steps=sorted(steps,key=lambda step:(not step.get('diagnostic'),-priorities.get(step.get('sub_skill'),0)))
        result.append({**plan,'steps':steps})
    return result

def selected_refs(plans,topics):
    """Closing plans the user chose to prioritise: a learning topic names the plan's skill, or resolves to its canonical skill id."""
    names={normalize(topic) for topic in topics or ()}
    ids={resolve(topic) for topic in topics or ()}-{None}
    return {plan['ref'] for plan in plans if normalize(plan['name']) in names or plan.get('canonical_skill_id') in ids}

def importance_by_ref(assessment):
    return {gap['ref']:IMPORTANCE_BY_POINTS.get(gap.get('importance_points')) for gap in (assessment or {}).get('job_skill_gaps') or []}

def planning_ranks(plans,assessment,topics):
    """Each closing plan's place in planning order, from 1, with whether the user selected it and its importance.

    Selected skills come first, then the rest; within each, essential, important, then supporting skills, then plans without an importance.
    Assessment's priority and the name break ties.
    """
    chosen=selected_refs(plans,topics);importance=importance_by_ref(assessment)
    def tier(ref):return IMPORTANCE_ORDER.index(importance[ref]) if importance.get(ref) in IMPORTANCE_ORDER else len(IMPORTANCE_ORDER)
    ordered=sorted(plans,key=lambda plan:(plan['ref'] not in chosen,tier(plan['ref']),plan['priority'],plan['name'].casefold(),plan['ref']))
    return {plan['ref']:{'planning_rank':rank,'selected':plan['ref'] in chosen,'importance':importance.get(plan['ref'])} for rank,plan in enumerate(ordered,1)}

def outline_ranks(outline,topics):
    """Planning rank by closing plan ref for a saved outline or active plan."""
    outline=outline or {}
    ranks=planning_ranks(outline.get('closing_plans') or [],outline.get('assessment'),topics)
    return {ref:entry['planning_rank'] for ref,entry in ranks.items()}

def rank_plans(plans,ranks):
    """Plans in planning order, each carrying its planning_rank, selected flag and importance."""
    return sorted(({**plan,**ranks[plan['ref']]} for plan in plans),key=lambda plan:plan['planning_rank'])

def item_errors(label,item,plans,gap_of,week_gaps,milestone_gaps):
    """Every way one brief item fails to point at its closing plan, or at the gaps of its week and milestone."""
    plan=plans.get(item.plan_ref)
    if not plan:return [issue('brief_unknown_plan',f"{label} item '{item.id}' names unknown closing plan '{item.plan_ref}'.")]
    step=next((s for s in plan['steps'] if s['id']==item.step_id),None)
    if not step:return [issue('brief_unknown_step',f"{label} item '{item.id}' names step '{item.step_id}', which is not in plan '{item.plan_ref}'.")]
    errors=[]
    known={task['id'] for task in step['tasks']}
    for task_id in item.task_ids:
        if task_id not in known:errors.append(issue('brief_unknown_task',f"{label} item '{item.id}' names task '{task_id}', which is not in step '{item.step_id}'."))
    gap=gap_of[item.plan_ref]
    if gap not in week_gaps:errors.append(issue('brief_gap_missing',f"{label} item '{item.id}' works on gap '{gap}', so list it in the week's gap_ids."))
    if milestone_gaps is not None and gap not in milestone_gaps:errors.append(issue('brief_gap_outside_milestone',f"{label} item '{item.id}' works on gap '{gap}', which is not in its milestone's gap_ids."))
    return errors

def check_briefs(draft,plans,rows,excluded=(),check_minutes=True):
    """Weekly briefs: concrete deliverables, valid references, every week's capacity used within 10%, every plan task scheduled or beyond the deadline, and steps begun in order."""
    if not plans:return []
    lookup={plan['ref']:plan for plan in plans};gap_of=gap_ids(plans)
    milestones={m.key:m for m in draft.milestones};usable={date.fromisoformat(row['week_start']):row['usable_minutes'] for row in rows}
    errors=[];covered=set();first_week={}
    for week in sorted(draft.weeks,key=lambda w:w.week_start):
        label=f'Week {week.week_start}';ids=[item.id for item in week.items]
        for key in sorted({k for k in ids if ids.count(k)>1}):errors.append(issue('brief_item_repeated',f"{label} uses item id '{key}' more than once."))
        milestone=milestones.get(week.milestone_key)
        for item in week.items:
            found=item_errors(label,item,lookup,gap_of,set(week.gap_ids),set(milestone.gap_ids) if milestone else None)
            errors.extend({**error,'week':week.week_start.isoformat(),'item':item.id} for error in (deliverable_errors(label,item) if check_minutes else [])+found)
            if found:continue
            covered.update((item.plan_ref,task_id) for task_id in item.task_ids)
            first_week.setdefault((item.plan_ref,item.step_id),week.week_start)
        if check_minutes and week.week_start in usable and any(plan['ref'] not in excluded for plan in plans):
            capstone=capstone_minutes(draft.milestones,week.week_start,week.week_start+timedelta(days=7))
            available=max(0,usable[week.week_start]-capstone);total=sum(item.minutes for item in week.items)
            if capstone and usable[week.week_start]<capstone:errors.append(issue('capstone_minutes',f'{label} holds a capstone of {capstone} minutes, above its {usable[week.week_start]} usable minutes; size the capstone to fit the week.'))
            elif not available and week.items and capstone:errors.append(issue('brief_minutes',f'{label} capstone uses all its usable time, so the week takes no brief items; shrink the capstone or move the items to earlier weeks.'))
            elif not available and week.items:errors.append(issue('brief_without_capacity',f'{label} has no usable study time, so it takes no brief items.'))
            elif total>available:errors.append(issue('brief_minutes',f'{label} deliverables total {total} minutes, above its {available} usable minutes'+(f' left after its {capstone}-minute capstone' if capstone else '')+'; reduce the amounts so the week fits the hours the user can study.'))
            elif available and abs(total-available)>available//10:
                errors.append(issue('brief_minutes',f'{label} items total {total} minutes; size them to its {available} usable minutes'+(f' left after its {capstone}-minute capstone' if capstone else '')+', within 10%.'))
    errors.extend(capstone_checks(draft,set(gap_of.values())))
    beyond={g for item in draft.beyond_deadline for g in item.gap_ids}
    for plan in plans:
        if plan['ref'] in excluded or gap_of[plan['ref']] in beyond:continue
        missing=[task['id'] for step in plan['steps'] for task in step['tasks'] if (plan['ref'],task['id']) not in covered]
        if missing:errors.append(issue('brief_task_uncovered',f"Plan '{plan['ref']}' tasks {', '.join(missing[:6])} are in no week item and not beyond the deadline."))
        started=[first_week[(plan['ref'],step['id'])] for step in plan['steps'] if (plan['ref'],step['id']) in first_week]
        if any(later<earlier for earlier,later in zip(started,started[1:])):
            errors.append(issue('brief_step_order',f"Plan '{plan['ref']}' starts a later step before an earlier one; begin its steps in order."))
    return errors

def capstone_checks(draft,known):
    """A capstone checkpoint has a project and tests only known gaps that its milestone or an earlier one teaches."""
    errors=[];earlier=set()
    for milestone in sorted(draft.milestones,key=lambda m:m.projected_start):
        label=f"Milestone '{milestone.key}'"
        for checkpoint in milestone.checkpoints:
            if not checkpoint.estimated_minutes:continue
            if not checkpoint.project:errors.append(issue('capstone_project_missing',f"{label} capstone '{checkpoint.key}' needs a project: what the user builds or produces on their own with the skills learned so far."))
            unknown=[g for g in checkpoint.gap_ids if g not in known]
            if unknown:errors.append(issue('capstone_gap_unknown',f"{label} capstone '{checkpoint.key}' names unknown gaps {', '.join(unknown[:6])}; use gap ids from gaps."))
            outside=[g for g in checkpoint.gap_ids if g in known and g not in milestone.gap_ids and g not in earlier]
            if outside:errors.append(issue('capstone_gap_outside',f"{label} capstone '{checkpoint.key}' tests {', '.join(outside[:6])}, which no earlier milestone or this one teaches."))
        earlier.update(milestone.gap_ids)
    return errors

def settle_capstones(milestones):
    """A milestone's last capstone tests every gap of its milestone, whatever gaps the model listed."""
    for milestone in milestones:
        capstones=sorted((c for c in milestone.checkpoints if c.estimated_minutes),key=lambda c:c.date)
        if capstones:capstones[-1].gap_ids=list(dict.fromkeys([*capstones[-1].gap_ids,*milestone.gap_ids]))[:20]
