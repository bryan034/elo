"""Outline-only generation, validation and owner-scoped revision lifecycle."""
import asyncio
import copy
import json
import logging
import re
from datetime import date, timedelta
from uuid import NAMESPACE_URL, uuid5
from fastapi import Depends, Request
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool as thread
from elo_shared.plans import PREMIUM_REQUIRED, account_type
from elo_shared.dev_sample import SAMPLE
from elo_shared.runtime import ErrorView, Problem, authenticated, begin, digest, launch, stamp
from elo_shared.salvage import left_out
from app.planning.capacity import Capacity, interview_focus
from app.planning.briefs import (WEEK_MINUTES, check_briefs, derived_gaps, milestone_minutes, outside_briefs, planning_ranks, prioritize_steps, rank_plans, routine_dates,
    routine_minutes, saved_minutes, saved_work, settle_capstones, sub_skill_focus, sub_skills_by_ref, unrated_as_zero)
from app.planning.generator import set_stage
from app.planning.milestone_membership import mark_plan_membership_changes
from app.planning.outline_repair import drop_idle_milestones, drop_routines, parse_omissions, repair_outline, settle_quantities
from app.planning.placement import reservations
from app.planning.preferences import learner_preferences
from app.planning.goal_alignment import assessment_matches, goal_alignment, skill_ids
from app.planning.state import (progress_for_target, roadmap_operation_view, ASSESSMENT_FIELDS, completed_sessions, config_digest, evaluation_current, outline_generated, planner_state, saved_config,
    shape_digest, schedule_digest, with_periods, planning_source_changed)
from app.planning.validator import check_gaps, check_milestones, issue
from app.planning.weeks import publish_outline, queue_first_week, released_weeks, routine_occurrences, scrap_weeks
from app.schemas.base import Mutation
from app.schemas.outlines import EditOutline
from app.schemas.roadmap import ClosingPlan, GeneratePlan, OperationAccepted, Outline, OutlineDraft, PlannerConfig
from app.schemas.planner import Workspace

OUTLINE_MODEL_ATTEMPTS=2
OUTLINE_PROMPT_VERSION='roadmap-outline-v11'
PRE_CADENCE_PROMPT_VERSIONS={None,*(f'roadmap-outline-v{version}' for version in range(1,8))}
ROADMAP_ASSESSMENT='/internal/v1/assessments/roadmap'
ASSESSMENT_POLL_SECONDS=2
OUTLINE_INSTRUCTIONS='''Create a milestone outline and weekly briefs for the user's career goal from the supplied closing plans and capacity.

Closing plans. closing_plans holds Assessment's plan for each gap: the baseline level (0 for a skill the user has not rated, which elo treats as no understanding yet), the target level, and ordered steps, each with a done_when check and specific tasks. gaps lists the gap id elo derived for each plan, matched by requirement_ref; use only these gap ids. Do not invent, merge or relabel gaps.

Planning order. closing_plans and gaps are listed in planning order, and each carries planning_rank (1 comes first), selected (the user chose this skill to prioritise) and importance (essential, important or supporting; null for interview preparation or when Assessment gave none). The order is: selected skills first, essential before important before supporting; then the skills the user did not select, again essential before important before supporting. Give time in that order. Plan each selected skill to reach 100% of its target level by the target date before giving time to any lower-ranked skill, and schedule higher-ranked work no later than lower-ranked work where prerequisites allow. When the runway cannot hold everything, the lowest-ranked work is what goes to beyond_deadline: never list a higher-ranked gap there while a lower-ranked one gets time. Interview-preparation plans keep the interview rules below whatever their rank, and diagnostic steps and step order still come first.

Sub-skills. A layered plan lists its open sub_skills with their baseline_level, target_level, weight and gap_priority (weight × missing levels), in descending gap_priority. Within a plan, prefer higher gap_priority work earlier while respecting prerequisites, diagnostics and the interview date. For any step with a sub_skill, name that sub-skill in the brief item and make its deliverable demonstrate that sub-skill. Use the parent gap id for the item's week and milestone.

Milestones. Return milestones with prerequisite order, demonstrable outcomes and gap_ids. Plan one milestone every 2–4 weeks: never more than one per two weeks of runway, at most 28 days per window including both dates, and at least three milestones for a runway of six weeks or more (one per full two weeks on shorter runways, with a minimum of one when work fits). Milestones never overlap: give each milestone one run of consecutive weeks, in prerequisite order, so one milestone ends before the next begins. elo sets each milestone's projected_start and projected_end from its weeks, from the first one's week_start (no earlier than planning_start) to the last one's final day (no later than the target date), and its estimated_minutes from those weeks' items plus its saved work and routines; fill projected_start, projected_end and estimated_minutes with the window and effort your weeks give it. Split large gaps across milestones with distinct demonstrable outcomes. Every gap belongs to a milestone or to beyond_deadline. List in beyond_deadline only plan work that cannot fit before the target date, with the gap_ids it covers; elo marks the roadmap as not fitting the runway exactly when beyond_deadline lists work. No milestone, checkpoint or routine may start before planning_start, even when its first week_start is earlier. Keep checkpoints and routines inside their milestone's weeks.

Capstone checkpoints. You design each milestone's checkpoints, and its last checkpoint is a capstone: a larger project the user carries out on their own to prove they can apply everything learned so far without step-by-step help. Date it on the last day of the milestone's final week. Give it a title naming what the user produces, a project that you write in full (what to build or produce, the skills it combines and how each is used, the scope, constraints, the data or tools to use and how to present the result, all tied to the career goal), done_when (the observable result that shows it is complete), gap_ids (every gap of its milestone and of the earlier milestones it builds on) and estimated_minutes (a realistic time for the whole project at the user's pace, normally 3 to 8 hours and never more than the usable_minutes of the week holding its date less a quarter of that week for final preparation). Make each capstone integrate all of its gap_ids in one piece of work, never a quiz or a list of separate exercises, and make later capstones build on earlier ones. The capstone's estimated_minutes are part of the study time of the week holding its date, so that week's items total its usable_minutes less the capstone's estimated_minutes. The weeks leading up to a capstone prepare for it: their items, planner_notes and focus build every skill and piece of groundwork the capstone needs, so the user can do it independently; say in planner_notes which part of the capstone each week prepares for. Earlier checkpoints of a milestone are optional, smaller dated checks with estimated_minutes 0 and no project.

Weekly briefs. Return weeks: one brief for every entry in weekly_capacity through the target date, using its week_start. Plan every week that has usable_minutes as a full study week; never add rest or contingency weeks, because the user chooses rest through their study times. Each brief has objective (the week's focus), an expected_outcome (one short sentence the user could observe), estimated_minutes (elo replaces it with the total of the week's item minutes), the milestone_key it advances, gap_ids (every gap its items work on, all within that milestone's gap_ids), planner_notes and items.
- items: the work of the week, each part of one closing-plan step: id (unique within the week), title, plan_ref (the plan's ref), step_id (a step of that plan), task_ids (tasks of that step done this week; a task may continue over several weeks), minutes, done_when (what finishing this item shows), and a deliverable with its quantity. The items of a week total at most its usable_minutes and at least 90% of it, after taking out the estimated_minutes of any capstone dated in that week. A week without usable_minutes has no items.
- deliverable: what the user produces with the item's minutes, a short imperative with a concrete, countable target tied to the career goal and the item's step, such as 'Solve 12 LeetCode easy array and hash-map problems', 'Build a command-line calculator in Python with tests' or 'Read chapters 3-4 of Designing Data-Intensive Applications and write a one-page summary'. Set quantity (for example 12) whenever the work is countable, and write that same number in digits in the deliverable text. Leave quantity empty for a diagnostic or any single piece of work that has nothing to count. Never write a topic to study such as 'Study arrays' or 'Review SQL'. Size every deliverable to the hours the user can study: derive the amount from the item's minutes at a realistic pace, so a week with 4 usable hours holds roughly four hours of deliverables, never a week of work squeezed into fewer hours, and give a lighter week fewer or smaller deliverables.
- Cover every task of every closing plan in at least one item, unless the plan's gap is in beyond_deadline or excluded.
- Begin each plan's steps in order: a step may start in the same week as the step before it or later, never earlier. Put diagnostic steps first.
- topic: a short syllabus label for the week, at most 32 characters, naming what it covers such as 'Java + data structures' or 'Mock interviews'. Give every week a topic.
- focus: at most three short points (a few words each) on what the user should concentrate on that week; no sentences, no repeats of the objective. A week without items may have none.
- planner_notes tell the planner who writes the week's tasks what it must know: dependencies, what should already be done, and what to stress.
The interview. interview_date is when the user's interview is, or the target date when they are unsure or have not chosen one. Build interview-preparation gaps (closing plans of kind interview_preparation) up to the interview and let them peak in the weeks just before it. Cover the core job skills the interview tests before it. When interview_date is earlier than the target date, work after it is lower priority: place it only once the pre-interview work is covered.
interview_focus, when present, is the window the user keeps mainly for interview preparation, from start_date to interview_date, both inclusive. In weeks with dates inside it, give most item minutes for those dates to interview preparation and practice of what the interview tests, and keep other new work light. Plan heavier learning and project work before start_date. This changes what those weeks hold, never their usable_minutes.
Revision. current_outline, when present, is the roadmap the user has now, and this request revises it. Treat it as the baseline: keep what still fits, improve it for the changed settings, instruction, user_message and closing plans, and return one complete replacement outline for the whole runway. Never return a current milestone beside the milestone that replaces it, and never add a new plan to the current one. Reuse a current milestone's key only for a milestone that continues in the new plan; give every new milestone a new key. A milestone named in completed_work keeps its key and appears once: continue it in the new weeks when its work goes on, or give it no new weeks when it is finished, and elo closes it before planning_start.
Repair. When validation_errors and previous_output are present, your previous outline failed elo's checks. Repair it: return previous_output with only the changes each listed error needs, and keep everything the errors do not name as it was.
Do not write tasks, dates or times inside a week; the week's tasks are written when the week is planned. Later weeks are projections that are refined as the user progresses.

Other rules. Include routine rules only where the user requested recurring practice; show weekdays, duration, topic progression and difficulty. Keep each combined activity, difficulty and topic title under 12 whitespace-separated words (at most 11), summarising the action. elo adds routine effort to its milestone's estimate. Keep work within the runway and capacity. An exclusion's requirement_ref must be one of permitted_requirement_refs, and an exclusion requires an exact quote from the user's instruction. Correct all validation errors when supplied.'''

def outline_generation_locked(account,state,operation_id):
    """A free account generates one outline; only the operation that generated it may run again."""
    return account_type(account)!='premium' and outline_generated(state) and state.get('first_outline_operation')!=operation_id

def premium_outline():
    return Problem('Generating another roadmap is part of elo Premium.',402,PREMIUM_REQUIRED)

def clamp_to_start(draft,capacity,completed=()):
    """Move unfinished milestones, checkpoints and routines that begin before the planning start up to it.

    Milestones with completed work keep their dates. Returns the draft and the keys of the moved milestones.
    """
    start=capacity.start;finished={s['milestone_key'] for s in completed};moved=set()
    for milestone in draft.milestones:
        if milestone.key in finished or milestone.projected_start>=start or milestone.projected_end<start:continue
        milestone.projected_start=start;moved.add(milestone.key)
        for checkpoint in milestone.checkpoints:
            if checkpoint.date<start:checkpoint.date=start
    for rule in draft.routine_rules:
        if rule.milestone_key in moved and rule.start_date<start<=rule.end_date:rule.start_date=start
    return draft,sorted(moved)

def settle_outline(draft,capacity,existing=None,completed=(),*,briefed=True,outside=None):
    """Set what elo derives from the weekly briefs instead of taking it from the model.

    A week's minutes are its items' total when the outline has briefs. A milestone runs from its first week with work to the end of its last,
    within the planning start and target date; with saved work it keeps an earlier saved start, and with saved work but no week of work it closes
    the day before the planning start. Checkpoints and routines move inside their milestone. A milestone's effort is its weeks' minutes, its capstones' minutes, its routine
    occurrences still to come, and `outside`, its other effort by key: by default its saved work, which suits briefs sized to the time left after it.
    An outline without weeks keeps the model's values.
    """
    if not draft.weeks:return draft
    if briefed:
        for week in draft.weeks:week.estimated_minutes=min(WEEK_MINUTES,sum(item.minutes for item in week.items))
    allocated,_,known=saved_work(existing);saved={s['milestone_key'] for s in completed}|set(allocated)
    starts={m['key']:date.fromisoformat(str(m['projected_start'])) for m in (existing or {}).get('milestones',[])}
    runs={}
    for week in draft.weeks:
        if week.estimated_minutes:
            first,last=runs.get(week.milestone_key,(week.week_start,week.week_start))
            runs[week.milestone_key]=(min(first,week.week_start),max(last,week.week_start))
    closing=capacity.start-timedelta(days=1)
    for milestone in draft.milestones:
        earlier=starts.get(milestone.key,milestone.projected_start)
        if milestone.key in runs:
            first,last=runs[milestone.key];end=last+timedelta(days=6)
            start=max(first,capacity.start)
            milestone.projected_start=min(start,earlier) if milestone.key in saved else start
            milestone.projected_end=min(end,capacity.target) if capacity.target else end
        elif milestone.key in saved:
            milestone.projected_start=min(earlier,closing);milestone.projected_end=closing
        else:continue
        for checkpoint in milestone.checkpoints:checkpoint.date=min(max(checkpoint.date,milestone.projected_start),milestone.projected_end)
    windows={m.key:m for m in draft.milestones}
    for rule in draft.routine_rules:
        milestone=windows.get(rule.milestone_key)
        if not milestone:continue
        start=max(rule.start_date,milestone.projected_start);end=min(rule.end_date,milestone.projected_end)
        if start<=end:rule.start_date,rule.end_date=start,end
    other=dict(saved_minutes(existing) if outside is None else outside)
    for key,minutes in routine_minutes(draft.routine_rules,capacity.start,known).items():other[key]=other.get(key,0)+minutes
    settle_capstones(draft.milestones)
    totals=milestone_minutes(draft.milestones,draft.weeks,other)
    for milestone in draft.milestones:milestone.estimated_minutes=totals[milestone.key]
    return draft

def check_objectives(draft,capacity,omitted_weeks=()):
    """Weekly objectives: one for each week through the target date, naming a known milestone and within that week's hours."""
    errors=[];lookup={m.key:m for m in draft.milestones};gaps={g.id for g in draft.gaps}
    rows={date.fromisoformat(w['week_start']):w for w in capacity.weeks()};seen={}
    for item in draft.weeks:
        label=f'Week {item.week_start}'
        if item.week_start in seen:errors.append(issue('week_repeated',f'{label} has more than one objective.'));continue
        seen[item.week_start]=item
        if item.week_start not in rows:
            errors.append(issue('week_unknown',f'{label} is not a week of this roadmap. Use the week_start values from weekly_capacity.'));continue
        if item.milestone_key not in lookup:errors.append(issue('unknown_milestone',f"{label} names unknown milestone '{item.milestone_key}'."))
        if item.estimated_minutes>rows[item.week_start]['usable_minutes']:
            errors.append(issue('week_effort_exceeds_hours',f"{label} estimates {item.estimated_minutes} minutes, above that week's {rows[item.week_start]['usable_minutes']} usable minutes."))
        for gap in sorted(set(item.gap_ids)-gaps):errors.append(issue('unknown_gap',f"{label} names unknown gap '{gap}'."))
    missing=[week.isoformat() for week in rows if week not in seen and week.isoformat() not in omitted_weeks]
    if missing:errors.append(issue('week_missing','Give every week through the target date an objective, including weeks without additional study work. Missing: '+', '.join(missing[:8])+'.'))
    return errors

def permitted_refs(outline,plans):
    """Requirements an exclusion may name: the closing plans' refs, or the assessed requirements of an outline saved before closing plans."""
    if plans:return {plan['ref'] for plan in plans}
    return {r['ref'] for section in ('job_skill_gaps','interview_prep_gaps') for r in (outline.get('assessment') or {}).get(section,[])}

def validate_outline(draft, capacity, plans, permitted, completed=(), instruction=None, existing=None, authorized_exclusions=(), require_weeks=False, partial_review=None, brief_minutes=False, check_cadence=True):
    """Every problem with an outline.

    Brief minutes, and the milestone effort derived from them, are checked against capacity only when the outline is written, since usable time shrinks as weeks pass and are planned.
    """
    plan=draft.model_copy(deep=True)
    allocated,saved_effort,known_ids=saved_work(existing)
    for milestone in plan.milestones:
        milestone.estimated_minutes=max(0,milestone.estimated_minutes-allocated.get(milestone.key,0))
    retained={s['milestone_key'] for s in completed}
    busy={w.milestone_key for w in draft.weeks if w.estimated_minutes} if draft.weeks and check_cadence else None
    errors=check_milestones(plan,capacity,completed,retained,allocated=allocated,busy=busy,check_cadence=check_cadence,check_capacity=brief_minutes or not draft.weeks)
    for milestone in draft.milestones:
        if saved_effort.get(milestone.key,0)>milestone.estimated_minutes:
            errors.append(issue('milestone_effort_below_saved_work',f"Milestone '{milestone.key}' estimates less effort than its saved tasks."))
    partial_review=partial_review or {}
    errors.extend(check_gaps(plan,permitted,instruction,authorized_exclusions,partial_review.get('uncovered_requirements',[]),place_all=bool(plans)))
    if draft.gaps and not draft.milestones and not draft.beyond_deadline:
        errors.append(issue('no_milestones','Define milestones for the gaps you identified.'))
    if require_weeks or draft.weeks:errors.extend(check_objectives(draft,Capacity(capacity.config,capacity.now),{item['id'] for item in partial_review.get('omitted_items',[]) if item['kind']=='week'}))
    errors.extend(check_briefs(draft,plans,capacity.weeks(),{e.requirement_ref for e in draft.exclusions},brief_minutes))
    lookup={m.key:m for m in draft.milestones}
    for old in (existing or {}).get('milestones',[]):
        current=lookup.get(old['key'])
        for checkpoint in old.get('checkpoints',[]):
            if checkpoint.get('reached_at'):
                match=next((c for c in current.checkpoints if c.key==checkpoint['key']),None) if current else None
                if not match or match.title!=checkpoint['title'] or str(match.date)!=str(checkpoint['date']):
                    errors.append(issue('checkpoint_progress_conflict',f"Keep reached checkpoint '{checkpoint['key']}' unchanged; it is part of saved progress."))
    for m in draft.milestones:
        outcome=m.demonstrable_outcome.strip().rstrip('.!').lower()
        if re.fullmatch(r'(?:learn|understand|know|study|master) [\w +#.-]+',outcome):
            errors.append(issue('milestone_outcome_generic',f"Milestone '{m.key}' needs a demonstrable outcome, such as a project, explanation or working example."))
        for key in m.prerequisite_keys:
            if key in lookup and lookup[key].projected_end>m.projected_start:
                errors.append(issue('prerequisite_order',f"Milestone '{m.key}' begins before prerequisite '{key}' ends."))
    ids=set(); daily={}; weekly={}; effort={}; month_counts={}
    for rule in draft.routine_rules:
        if rule.id in ids:errors.append(issue('duplicate_routine',f"Routine '{rule.id}' is duplicated."))
        ids.add(rule.id); milestone=lookup.get(rule.milestone_key)
        for topic in rule.topic_progression or ['']:
            title=' '.join(part.strip() for part in (rule.activity,rule.difficulty,topic) if part.strip())
            if len(title)>160 or len(title.split())>11:
                errors.append(issue('routine_title',f"Shorten routine '{rule.id}' activity, difficulty or topic to fit a task title."));break
        if not milestone:
            errors.append(issue('unknown_milestone',f"Routine '{rule.id}' must reference an outline milestone."));continue
        if rule.start_date<milestone.projected_start or rule.end_date>milestone.projected_end:
            errors.append(issue('routine_outside_milestone',f"Routine '{rule.id}' must fit within its milestone dates."))
        if (rule.end_date-rule.start_date).days>366:
            errors.append(issue('routine_too_long',f"Routine '{rule.id}' exceeds one year."));continue
        for day in routine_dates(rule,capacity.start,known_ids):
            month=(day.year,day.month);month_counts[month]=month_counts.get(month,0)+1
            effort[rule.milestone_key]=effort.get(rule.milestone_key,0)+rule.duration_minutes
            daily[day]=daily.get(day,0)+rule.duration_minutes
            week=capacity.week(day);weekly[week]=weekly.get(week,0)+rule.duration_minutes
    if draft.routine_rules and capacity.target:
        preview={**draft.model_dump(mode='json'),'assessment_id':'validation','assessment_hash':'validation'}
        try:routine_occurrences(preview,capacity.config,capacity.start,capacity.target+timedelta(days=1),capacity.now,existing)
        except Problem as error:errors.append(issue('routine_conflict',error.detail))
    for (year,month),count in month_counts.items():
        if count>100:errors.append(issue('routine_month_capacity',f'Routines create {count} tasks in {year:04d}-{month:02d}; reduce their frequency below the monthly limit.'))
    for day,minutes in daily.items():
        if minutes>capacity.between(day,day):errors.append(issue('routine_conflict',f'Routines need {minutes} minutes on {day}, exceeding available capacity. Adjust the routines or availability.'))
    for week,minutes in weekly.items():
        if minutes>capacity.week_left(week):errors.append(issue('routine_conflict',f'Routines need {minutes} minutes in the week of {week}, exceeding the weekly budget.'))
    for key,minutes in effort.items():
        if minutes>max(0,lookup[key].estimated_minutes-allocated.get(key,0)):errors.append(issue('routine_effort_exceeds_milestone',f"Routine effort for '{key}' exceeds the milestone estimate. Increase the estimate or adjust the routine."))
    return errors[:100]

def outline_reservations(plan):
    return reservations(plan)

def authorized_exclusions(outline):
    return {(e['requirement_ref'],e['quote']) for e in (outline or {}).get('exclusions',[])}

def draft_from_outline(outline):
    fields=('summary','gaps','milestones','routine_rules','deadline_outcome','beyond_deadline','exclusions')
    data={k:copy.deepcopy(outline[k]) for k in fields}
    data['weeks']=[{k:v for k,v in week.items() if k!='revised_reason'} for week in outline.get('weeks',[])]
    for m in data['milestones']:
        m.pop('id',None);m.pop('outcome',None)
        for checkpoint in m.get('checkpoints',[]):checkpoint.pop('reached_at',None)
    return Outline.model_validate(data)

def build_outline(draft,result,config,first_week,operation_id,attempts,active,progress_plan=None,clamped=(),*,plans=(),roadmap_assessment_id=None,prompt_version=OUTLINE_PROMPT_VERSION):
    data=draft.model_dump(mode='json')
    previous={m['key']:m for m in (active or {}).get('milestones',[])}
    previous.update({m['key']:m for m in (progress_plan or {}).get('milestones',[])})
    old_rules={r['id']:r for r in (active or {}).get('routine_rules',[])}
    for rule in data['routine_rules']:
        old=old_rules.get(rule['id'])
        if old:
            before={k:v for k,v in old.items() if k!='revision'}
            after={k:v for k,v in rule.items() if k!='revision'}
            rule['revision']=old.get('revision',1)+(before!=after)
        else:rule['revision']=1
    for m in data['milestones']:
        old=previous.get(m['key'],{});outcome=copy.deepcopy(old.get('outcome') or {'demonstrated':False})
        if outcome.get('demonstrated') and old.get('demonstrable_outcome')!=m['demonstrable_outcome']:
            outcome['definition_review_required']=True;outcome.setdefault('previous_definition',old.get('demonstrable_outcome'))
        old_checkpoints={c['key']:c for c in old.get('checkpoints',[])}
        for checkpoint in m.get('checkpoints',[]):
            previous_checkpoint=old_checkpoints.get(checkpoint['key']) or {}
            if previous_checkpoint.get('reached_at') and previous_checkpoint.get('title')==checkpoint['title'] and str(previous_checkpoint.get('date'))==str(checkpoint['date']):
                checkpoint['reached_at']=previous_checkpoint['reached_at']
        m['checkpoints']=sorted(m.get('checkpoints',[]),key=lambda c:str(c['date']))
        m.update(id=m['key'],outcome=outcome)
    return {**data,'id':str(uuid5(NAMESPACE_URL,operation_id+':outline')),'revision':(active or {}).get('revision',0)+1,
        'status':'preview','assessment_id':result['id'],'assessment_hash':result['input_hash'],
        'assessment':{**{k:result.get(k) for k in ASSESSMENT_FIELDS},'skill_ids':skill_ids(result.get('evidence'))},'config':config.model_dump(mode='json'),
        'config_hash':config_digest(config),'confirmations_hash':digest({}),'base_active_id':(active or {}).get('id'),
        'base_progress_hash':digest(progress_plan),'closing_plans':copy.deepcopy(list(plans)),'roadmap_assessment_id':roadmap_assessment_id,
        'created_at':stamp(),'first_planning_week':first_week,'generation':{'prompt_version':prompt_version,'attempts':attempts,
            **({'clamped_milestones':list(clamped)} if clamped else {})}}

async def closing_plans(app,account,result):
    """Assessment's closing plans for this Evaluation. Waits while Assessment writes them."""
    token=account['token'];request={'evaluation_id':result['id'],'evaluation_input_hash':result['input_hash'],**({'sample':True} if SAMPLE.get() else {})}
    reply=await app.state.upstream.write('assessment',ROADMAP_ASSESSMENT,token,request)
    while True:
        value=reply.get('assessment') or {}
        if reply.get('status')=='failed':
            error=reply.get('error') or {}
            raise Problem(error.get('detail') or 'Your skill assessment could not be prepared. Generate your roadmap again.',502,error.get('code') or 'assessment_failed')
        if reply.get('status')=='ready' and value.get('evaluation_id')==result['id'] and value.get('evaluation_input_hash')==result['input_hash']:break
        await asyncio.sleep(ASSESSMENT_POLL_SECONDS)
        reply=await app.state.upstream.read('assessment',ROADMAP_ASSESSMENT,token)
        if reply.get('status')=='missing':reply=await app.state.upstream.write('assessment',ROADMAP_ASSESSMENT,token,request)
    try:plans=[ClosingPlan.model_validate(plan).model_dump(mode='json') for plan in value.get('plans') or []]
    except ValidationError:raise Problem('Your skill assessment returned plans elo could not use. Generate your roadmap again.',502,'assessment_invalid') from None
    if not isinstance(value.get('id'),str) or len({plan['ref'] for plan in plans})!=len(plans):
        raise Problem('Your skill assessment returned plans elo could not use. Generate your roadmap again.',502,'assessment_invalid')
    return value['id'],plans

def model_plans(plans,ranks,sub_skills=None):
    """Closing plans as the outline model reads them, in planning order: task details and input hashes stay with the saved plans for the week planner."""
    context=[]
    for plan in plans:
        focus=sub_skill_focus((sub_skills or {}).get(plan['ref'],()))
        context.append({**unrated_as_zero({k:v for k,v in plan.items() if k!='input_hash'}),
            **({'sub_skills':focus} if focus else {}),
            'steps':[{**step,'tasks':[{k:v for k,v in task.items() if k!='detail'} for task in step['tasks']]} for step in plan['steps']]})
    return rank_plans(context,ranks)

def model_gaps(gaps,ranks):
    return sorted(({**{k:gap[k] for k in ('id','name','requirement_ref','status','priority')},**ranks[gap['requirement_ref']]} for gap in gaps),key=lambda gap:gap['planning_rank'])

def model_outline(outline):
    return {k:v for k,v in outline.items() if k not in ('assessment','closing_plans')} if outline else None

def log_rejection(operation_id,attempt,draft,errors):
    """Log a rejected outline draft's error codes and the brief items the errors name, with their deliverables."""
    named={(e['week'],e['item']) for e in errors if 'item' in e}
    items=[{'week':week.week_start.isoformat(),'id':item.id,'title':item.title,'deliverable':item.deliverable,'quantity':item.quantity,'minutes':item.minutes}
        for week in draft.weeks for item in week.items if (week.week_start.isoformat(),item.id) in named]
    logging.getLogger('uvicorn.error').warning('Outline draft rejected %s',json.dumps({'operation_id':operation_id,'attempt':attempt,
        'codes':sorted({e['code'] for e in errors}),'items':items[:20]}))

def salvage_outline(draft,capacity,plans,permitted,check,settle,retained=(),instruction=None,authorized=()):
    """Repair an outline after its last attempt failed, so generation still returns a roadmap.

    Broken references are dropped and listed as omissions, each milestone gets one run of weeks and milestones without work are left out,
    so the repaired milestones never overlap. The checks still failing are recorded as unresolved and not enforced again.
    """
    draft,omitted=repair_outline(draft,capacity,plans,permitted,instruction,authorized)
    settle(draft);omitted.extend(drop_idle_milestones(draft,retained))
    def checked(review):
        settle(draft);return check(draft,review)
    review=lambda:{'omitted_items':omitted,'uncovered_requirements':[],'unresolved':[]}
    errors=checked(review())
    if draft.routine_rules and any(e['code'].startswith('routine_') for e in errors):
        drop_routines(draft,omitted);errors=checked(review())
    placed={g for holder in [*draft.milestones,*draft.beyond_deadline] for g in holder.gap_ids}
    excluded={e.requirement_ref for e in draft.exclusions}
    uncovered=sorted({gap.requirement_ref for gap in draft.gaps if gap.id not in placed and gap.requirement_ref not in excluded})
    final={'omitted_items':omitted,'uncovered_requirements':uncovered,'unresolved':[]}
    final['unresolved']=[{'code':e['code'],'message':e['message']} for e in checked(final)]
    return draft,final

def enforced(errors,partial_review):
    waived={e['code'] for e in (partial_review or {}).get('unresolved',[])}
    return [e for e in errors if e['code'] not in waived]

async def prepare_outline(app,row,account,evaluate,read_context,*,config=None,instruction=None,user_message=None,into=None):
    """Write and validate an outline preview into `into`, or into the planner state.

    A checkpoint replaces the row's planner state, so it is read again after each stage.
    """
    def destination():return planner_state(row) if into is None else into
    state=destination();owner=account['id'];operation_id=row['pending']['id']
    if outline_generation_locked(account,state,operation_id):raise premium_outline()
    periods=account['profile'].get('availability_periods',[])
    config=with_periods(config or saved_config(state),periods)
    await set_stage(app,row,owner,'checking')
    result=await evaluate(account)
    source=await read_context(account,plan=destination()['active'])
    if not source['ready'] or not assessment_matches({'assessment':result,'assessment_hash':result['input_hash']},source):raise Problem('Your selected inputs changed. Refresh before planning.',409,'inputs_changed')
    if not result.get('planning_hash') and source.get('planning_hash'):
        result={**result,'input_hash':source['input_hash'],'planning_hash':source['planning_hash'],'inputs':source['inputs']}
    await set_stage(app,row,owner,'assessing')
    roadmap_assessment_id,plans=await closing_plans(app,account,result)
    sub_skills=sub_skills_by_ref(result)
    plans=prioritize_steps(plans,sub_skills)
    gaps=derived_gaps(plans)
    if row['pending']['kind']=='outline_generate':
        row['pending']['closing_plan_tasks']=[{'id':plan['ref'],'label':plan['name'],'status':'done'} for plan in plans]
    await set_stage(app,row,owner,'writing')
    state=destination();saved_plan=state['active'];active=progress_for_target(saved_plan,source);accepted=state['outline_active'];now=app.state.clock()
    completed=completed_sessions(active);capacity=Capacity(config,now,outline_reservations(released_weeks(state,active,config,now) if accepted and active else active))
    report=capacity.report(allow_past_start=bool(active or accepted))
    if not report['can_generate']:raise Problem(' '.join(i['message'] for i in report['issues']),409,'generation_blocked')
    permitted=sorted(permitted_refs({'assessment':result},plans));exclusions=authorized_exclusions(state['outline_candidate'] or accepted)
    focus=interview_focus(config,capacity.target)
    ranks=planning_ranks(plans,result,config.learning_topics)
    context={'current_date':capacity.today.isoformat(),'time_zone':config.time_zone,'goal':source['goal'],'role':result.get('role'),
        'closing_plans':model_plans(plans,ranks,sub_skills),'gaps':model_gaps(gaps,ranks),
        'settings':config.model_dump(mode='json',exclude={'reduced_periods','time_format','goal_unit'}),
        'planning_start':capacity.start.isoformat(),'interview_date':report['resolved']['interview_date'],
        'interview_focus':{'start_date':focus[0].isoformat(),'interview_date':focus[1].isoformat()} if focus else None,'runway':{k:report[k] for k in ('calendar','study')},'weekly_capacity':report['weeks'],
        'completed_work':completed,'current_outline':model_outline(state['outline_candidate'] or accepted),
        'instruction':instruction,'user_message':user_message,'permitted_requirement_refs':permitted}
    errors=[];previous=None;clamped=[];partial_review=None;best=None;valid=None
    check=lambda draft,review=None:validate_outline(draft,capacity,plans,set(permitted),completed,user_message,active,exclusions,require_weeks=True,brief_minutes=True,partial_review=review)
    settle=lambda draft:settle_outline(draft,capacity,active,completed,briefed=bool(plans))
    log=logging.getLogger('uvicorn.error')
    for attempt in range(1,OUTLINE_MODEL_ATTEMPTS+1):
        request={**context,'attempt':attempt}
        if errors:
            await set_stage(app,row,owner,'correcting');request.update(validation_errors=errors,previous_output=previous)
        try:written=await app.state.model.generate(OutlineDraft,OUTLINE_INSTRUCTIONS+learner_preferences(config),request)
        except Problem as error:
            if not left_out(error):raise
            log.warning('Outline draft failed %s',json.dumps({'operation_id':operation_id,'attempt':attempt,'code':error.code}))
            if best:break
            continue
        dropped=parse_omissions(written.left_out)
        draft,clamped=clamp_to_start(Outline.model_validate({**written.model_dump(mode='json'),'gaps':gaps}),capacity,completed)
        settle_quantities(draft);settle(draft)
        errors=check(draft)
        if not errors:
            valid=(draft,clamped,dropped);break
        log_rejection(operation_id,attempt,draft,errors)
        if not best or len(errors)<=len(best[2]):best=(draft,clamped,errors,dropped)
        previous=written.model_dump(mode='json')
    if valid:
        draft,clamped,dropped=valid
        if dropped:partial_review={'omitted_items':dropped,'uncovered_requirements':[],'unresolved':[]}
    elif best:
        draft,clamped,_,dropped=best
        draft,partial_review=salvage_outline(draft,capacity,plans,set(permitted),check,settle,{s['milestone_key'] for s in completed},user_message,exclusions)
        partial_review['omitted_items']=dropped+partial_review['omitted_items']
    else:
        raise Problem('Pip couldn’t write your roadmap outline. Your saved work is unchanged; generate it again from your plan settings.',502,'model_output')
    if partial_review:
        log.warning('Outline saved with parts left out %s',json.dumps({'operation_id':operation_id,
            'omitted':[f"{item['kind']}:{item['id']}" for item in partial_review['omitted_items']],'unresolved':sorted({e['code'] for e in partial_review['unresolved']})}))
    latest=await app.state.upstream.account(account['token']);fresh=await read_context(latest)
    if latest['id']!=owner:raise Problem('Your account changed while preparing this outline.',401,'session')
    if planning_source_changed(source,fresh):raise Problem('Your goal, CV or availability changed. Retry with the latest inputs.',409,'inputs_changed')
    state=destination()
    if outline_generation_locked(latest,state,operation_id):raise premium_outline()
    state['first_outline_operation']=state.get('first_outline_operation') or operation_id
    state['config']=config.model_dump(mode='json')
    retained={m.key for m in draft.milestones}
    state['outline_candidate']=build_outline(draft,result,config,report['first_planning_week'],operation_id,attempt,accepted,active,
        [key for key in clamped if key in retained],plans=plans,roadmap_assessment_id=roadmap_assessment_id)
    state['outline_candidate']['base_progress_hash']=digest(saved_plan)
    if partial_review:state['outline_candidate']['partial_review']=partial_review
    state['week_candidate']=None
    row['assessment']={k:result.get(k) for k in ASSESSMENT_FIELDS}

def accept_outline(state,source,identifier,now,*,premium):
    """Publish the outline and queue its first week for the week agent."""
    candidate=state['outline_candidate'];active=state['outline_active']
    if not candidate or candidate['id']!=identifier:raise Problem('This outline preview was not found.',404,'not_found')
    if not source.get('ready') or not assessment_matches(candidate,source) or shape_digest(saved_config(state))!=shape_digest(PlannerConfig.model_validate(candidate['config'])) \
            or (active or {}).get('id')!=candidate['base_active_id']:
        raise Problem('The outline inputs changed. Generate a fresh preview.',409,'inputs_changed')
    if not evaluation_current(source):
        raise Problem('Update your skill evaluation before accepting this roadmap.',409,'assessment_required')
    if candidate['base_progress_hash']!=digest(state['active']):
        raise Problem('Your saved progress changed. Review a fresh outline preview.',409,'progress_changed')
    current_config=saved_config(state,periods=(source.get('planning_defaults') or {}).get('availability_periods'))
    if schedule_digest(current_config)!=schedule_digest(PlannerConfig.model_validate(candidate['config'])):raise Problem('Your scheduling settings or availability changed. Generate a fresh outline preview.',409,'inputs_changed')
    progress=progress_for_target(state['active'],source)
    capacity=Capacity(current_config,now,outline_reservations(progress))
    plans=candidate.get('closing_plans') or []
    prompt_version=(candidate.get('generation') or {}).get('prompt_version')
    errors=validate_outline(draft_from_outline(candidate),capacity,plans,permitted_refs(candidate,plans),completed_sessions(progress),existing=progress,authorized_exclusions=authorized_exclusions(candidate),require_weeks=bool(candidate.get('weeks')),partial_review=candidate.get('partial_review'),check_cadence=prompt_version not in PRE_CADENCE_PROMPT_VERSIONS)
    errors=enforced(errors,candidate.get('partial_review'))
    if errors:raise Problem(' '.join(e['message'] for e in errors[:3]),409,errors[0]['code'])
    if active:
        history=state.setdefault('outline_history',[])
        if len(history)>=100:raise Problem('You’ve reached the limit of changes for this roadmap.',413,'workspace_capacity')
        history.append(copy.deepcopy(active))
        def indexed(items,key):return {item[key]:item for item in items}
        def clean(item):return {k:v for k,v in item.items() if k not in ('id','revision','outcome','revised_reason')}
        changed=[]
        for field,key in (('milestones','key'),('routine_rules','id'),('weeks','week_start')):
            before=indexed(active.get(field,[]),key);after=indexed(candidate.get(field,[]),key)
            for ident in before.keys()|after.keys():
                old=before.get(ident);new=after.get(ident)
                if old is None or new is None or clean(old)!=clean(new):
                    for item in (old,new):
                        if not item:continue
                        if field=='weeks':changed.append((item['week_start'],(date.fromisoformat(item['week_start'])+timedelta(days=6)).isoformat()))
                        else:changed.append((item.get('projected_start',item.get('start_date')),item.get('projected_end',item.get('end_date'))))
        today=Capacity(PlannerConfig.model_validate(candidate['config']),now).today.isoformat()
        for block in state.get('week_blocks',[]):
            if block.get('end_exclusive','')>today and any(first and last and str(first)<block.get('end_exclusive','') and str(last)>=block.get('start_date','') for first,last in changed):
                block['needs_review']=True
    candidate['status']='accepted';candidate['accepted_at']=stamp()
    state['outline_active']=candidate;state['outline_candidate']=None;state['week_candidate']=None
    previous=state['active']
    if goal_alignment(previous,source)['status']=='misaligned':
        state['week_blocks']=[];state['month_blocks']=[]
    kept=scrap_weeks(state,progress,{m['key'] for m in candidate['milestones']},current_config,now) if active and progress else progress
    state['active']=publish_outline(candidate,kept)
    mark_plan_membership_changes(progress,state['active'])
    queue_first_week(state,current_config,now,premium=premium,replan=bool(active))

async def activate_outline(app,row,account,evaluate,read_context,**revision):
    """Write an outline, activate it and save the active plan. The row's planner state changes only when every step succeeds."""
    state={**planner_state(row)}
    await prepare_outline(app,row,account,evaluate,read_context,into=state,**revision)
    state=copy.deepcopy(state)
    latest=await app.state.upstream.account(account['token'])
    if latest['id']!=account['id']:raise Problem('Your account changed during creation.',401,'session')
    source=await read_context(latest,plan=state['active'])
    accept_outline(state,source,state['outline_candidate']['id'],app.state.clock(),premium=account_type(latest)=='premium')
    latest=await app.state.upstream.account(account['token'])
    if latest['id']!=account['id']:raise Problem('Your account changed during creation.',401,'session')
    if planning_source_changed(source,await read_context(latest)):
        raise Problem('Your inputs changed during creation. Retry creating your roadmap.',409,'inputs_changed')
    pending=row['pending'];active=state['active']
    current=await evaluate(latest)
    if current['id']!=active['assessment_id']:
        raise Problem('Your evaluation changed. Retry creating your roadmap.',409,'inputs_changed')
    active['id']=str(uuid5(NAMESPACE_URL,account['id']+':roadmap:'+pending['id']+':'+pending['token']))
    active.update(pace_baseline_id=active['id'],updated_at=stamp(),request_hash=pending['hash'])
    state['active']=await thread(app.state.store.save_result,account['id'],active)
    row['planner']=state

def register_outline_routes(app,context,mutate,worker,evaluate):
    prefix='/api/v1/roadmaps/planner/outlines'
    @app.post(prefix+'/generate',status_code=202,response_model=OperationAccepted,
        responses={402:{'model':ErrorView,'description':'Generating another roadmap requires elo Premium.'},
                   409:{'model':ErrorView,'description':'The current Evaluation, planning inputs, or workspace version are required.'}})
    async def generate(body:GeneratePlan,request:Request,account=Depends(authenticated)):
        row=await thread(app.state.store.load,account['id']);state=planner_state(row)
        repeated=any(r['id']==str(body.mutation_id) for r in row['receipts']) or (row.get('pending') or {}).get('id')==str(body.mutation_id)
        if not repeated:
            if outline_generation_locked(account,state,str(body.mutation_id)):raise premium_outline()
            source=await context(account)
            if not source['ready']:raise Problem('Complete your selected CV and extracted Career goal first.',409,'inputs_missing')
            config=saved_config(state,periods=source['planning_defaults']['availability_periods'])
            report=Capacity(config,app.state.clock(),completed_sessions(state['active'])).report(allow_past_start=bool(state['active'] or state['outline_active']))
            if not report['can_generate']:raise Problem(' '.join(i['message'] for i in report['issues']),409,'generation_blocked')
            await evaluate(account)
        row=await thread(begin,app.state.store,account['id'],body,'outline_generate',True)
        if row.get('pending'):launch(app,account['id'],account['token'],worker)
        return {'version':row['version'],'operation':roadmap_operation_view(row,account)}
    @app.patch(prefix+'/{identifier}',response_model=Workspace)
    async def edit(identifier:str,body:EditOutline,request:Request,account=Depends(authenticated)):
        def apply(row,source):
            state=planner_state(row);candidate=state['outline_candidate'];active=state['outline_active']
            original=candidate if candidate and candidate['id']==identifier else active if active and active['id']==identifier else None
            if not original:raise Problem('This outline was not found.',404,'not_found')
            if not assessment_matches(original,source) or shape_digest(saved_config(state))!=shape_digest(PlannerConfig.model_validate(original['config'])):
                raise Problem('Planning inputs changed. Generate a fresh outline.',409,'inputs_changed')
            plans=original.get('closing_plans') or []
            outline=Outline.model_validate({**body.outline.model_dump(mode='json'),'gaps':derived_gaps(plans) if plans else original['gaps']})
            capacity=Capacity(PlannerConfig.model_validate(original['config']),app.state.clock(),outline_reservations(state['active']))
            known=saved_work(state['active'])[2];outside=outside_briefs(original['milestones'],original.get('weeks',[]))
            for key,minutes in routine_minutes(original.get('routine_rules',[]),capacity.start,known).items():outside[key]=max(0,outside.get(key,0)-minutes)
            settle_outline(outline,capacity,state['active'],completed_sessions(state['active']),briefed=bool(plans),outside=outside)
            partial_review=copy.deepcopy(original.get('partial_review'))
            if partial_review:
                placed={key for m in [*outline.milestones,*outline.beyond_deadline] for key in m.gap_ids}
                covered={g.requirement_ref for g in outline.gaps if g.id in placed}|{e.requirement_ref for e in outline.exclusions}
                partial_review['uncovered_requirements']=[ref for ref in partial_review['uncovered_requirements'] if ref not in covered]
            prompt_version=(original.get('generation') or {}).get('prompt_version')
            errors=validate_outline(outline,capacity,plans,permitted_refs(original,plans),completed_sessions(state['active']),existing=state['active'],authorized_exclusions=authorized_exclusions(original),require_weeks=bool(original.get('weeks')),partial_review=partial_review,check_cadence=prompt_version not in PRE_CADENCE_PROMPT_VERSIONS)
            errors=enforced(errors,partial_review)
            if errors:raise Problem(' '.join(e['message'] for e in errors[:3]),422,errors[0]['code'])
            state['outline_candidate']=build_outline(outline,original['assessment'],PlannerConfig.model_validate(original['config']),original['first_planning_week'],str(body.mutation_id),0,active,state['active'],
                plans=plans,roadmap_assessment_id=original.get('roadmap_assessment_id'),prompt_version=prompt_version)
            if partial_review:state['outline_candidate']['partial_review']=partial_review
            state['week_candidate']=None
            accept_outline(state,source,state['outline_candidate']['id'],app.state.clock(),premium=account_type(account)=='premium')
            return row
        return await mutate(body,account,apply,allow_goal_replacement=True,operation='outline.edit:'+identifier,mark_baseline=True)
    @app.post(prefix+'/{identifier}/accept',response_model=Workspace)
    async def accept(identifier:str,body:Mutation,request:Request,account=Depends(authenticated)):
        def apply(row,source):
            accept_outline(planner_state(row),source,identifier,app.state.clock(),premium=account_type(account)=='premium');return row
        return await mutate(body,account,apply,allow_goal_replacement=True,operation='outline.accept:'+identifier,mark_baseline=True)
    @app.post(prefix+'/{identifier}/discard',response_model=Workspace)
    async def discard(identifier:str,body:Mutation,request:Request,account=Depends(authenticated)):
        def apply(row,_source):
            state=planner_state(row);candidate=state['outline_candidate']
            if not candidate or candidate['id']!=identifier:raise Problem('This outline preview was not found.',404,'not_found')
            week=state.get('week_candidate')
            if week and week['outline_id']==identifier:state['week_candidate']=None
            state['outline_candidate']=None
            return row
        return await mutate(body,account,apply,allow_goal_replacement=True,operation='outline.discard:'+identifier)
