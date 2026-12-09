"""Gaps derived from Assessment's closing plans, and the checks that keep weekly briefs tied to those plans. No model calls happen here."""
import re
from datetime import date
from app.planning.validator import issue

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

def prioritize_plans(plans):
    return sorted(plans,key=lambda plan:-max((skill['gap_priority'] for skill in plan.get('sub_skills',())),default=0))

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
            available=usable[week.week_start];total=sum(item.minutes for item in week.items)
            if not available and week.items:errors.append(issue('brief_without_capacity',f'{label} has no usable study time, so it takes no brief items.'))
            elif total>available:errors.append(issue('brief_minutes',f'{label} deliverables total {total} minutes, above its {available} usable minutes; reduce the amounts so the week fits the hours the user can study.'))
            elif available and abs(total-available)>available//10:
                errors.append(issue('brief_minutes',f'{label} items total {total} minutes; size them to its {available} usable minutes, within 10%.'))
    beyond={g for item in draft.beyond_deadline for g in item.gap_ids}
    for plan in plans:
        if plan['ref'] in excluded or gap_of[plan['ref']] in beyond:continue
        missing=[task['id'] for step in plan['steps'] for task in step['tasks'] if (plan['ref'],task['id']) not in covered]
        if missing:errors.append(issue('brief_task_uncovered',f"Plan '{plan['ref']}' tasks {', '.join(missing[:6])} are in no week item and not beyond the deadline."))
        started=[first_week[(plan['ref'],step['id'])] for step in plan['steps'] if (plan['ref'],step['id']) in first_week]
        if any(later<earlier for earlier,later in zip(started,started[1:])):
            errors.append(issue('brief_step_order',f"Plan '{plan['ref']}' starts a later step before an earlier one; begin its steps in order."))
    return errors
