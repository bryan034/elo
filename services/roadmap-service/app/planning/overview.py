"""Deterministic roadmap overview: milestones, what each skill gap can realistically close by the target date, the time that would close the rest, and a week-by-week outline. Reads saved data only."""
from datetime import date
from math import ceil
from app.planning.weeks import day_of
from app.planning.briefs import IMPORTANCE_BY_POINTS, outline_ranks, sub_skills_by_ref

ROUNDING=15
DAILY_ROUNDING=5
AT_RISK_COVERAGE=0.6
TOPIC_LENGTH=32
MAX_COVERS=6

def names_text(names):
    if len(names)<=1:return ''.join(names)
    return ', '.join(names[:-1])+' and '+names[-1]
def duration_text(minutes):
    """Minutes as hours and minutes: 45 minutes, 2 hours, 1 hour 15 minutes."""
    hours,rest=divmod(minutes,60)
    parts=[f"{hours} {'hour' if hours==1 else 'hours'}"] if hours else []
    if rest or not hours:parts.append(f"{rest} {'minute' if rest==1 else 'minutes'}")
    return ' '.join(parts)
def level_curve(plan):
    """Cumulative step minutes with the skill level reached after each, ending at the target level; None when either level is unknown."""
    baseline,target=plan['baseline'].get('level'),plan['target'].get('level')
    if baseline is None or target is None:return None
    knots=[(0,float(baseline))];total=0
    for step in plan['steps']:
        total+=sum(task['est_minutes'] for task in step['tasks'])
        after=step.get('level_after')
        knots.append((total,None if after is None else float(after)))
    knots[-1]=(total,float(target))
    known=[i for i,(_,level) in enumerate(knots) if level is not None]
    for low,high in zip(known,known[1:]):
        for index in range(low+1,high):
            share=(knots[index][0]-knots[low][0])/(knots[high][0]-knots[low][0])
            knots[index]=(knots[index][0],knots[low][1]+share*(knots[high][1]-knots[low][1]))
    ceiling=float(target);result=[];floor=float(baseline)
    for minutes,level in knots:
        floor=min(ceiling,max(floor,level));result.append((minutes,floor))
    return result
def level_at(curve,minutes):
    """The level the curve reaches after this much work, never above the target."""
    for (start,low),(end,high) in zip(curve,curve[1:]):
        if minutes<=end:
            return low if end==start else low+(high-low)*(minutes-start)/(end-start)
    return curve[-1][1]
def plan_minutes(plan):
    return sum(task['est_minutes'] for step in plan['steps'] for task in step['tasks'])
def done_minutes(tasks):
    """Finished generated work by closing plan. Removed and user-added tasks are not plan work."""
    result={}
    for task in tasks:
        if task.get('removed') or task.get('origin')=='user' or task['status']!='completed' or not task.get('plan_ref'):continue
        result[task['plan_ref']]=result.get(task['plan_ref'],0)+task['estimated_minutes']
    return result
def beyond_minutes(source,gap_ref):
    """Plan work per requirement that the outline says cannot fit before the target, split evenly across the gaps one entry names."""
    result={}
    for entry in source.get('beyond_deadline') or []:
        ids=[gap_id for gap_id in entry.get('gap_ids') or [] if gap_id in gap_ref]
        for gap_id in ids:result[gap_ref[gap_id]]=result.get(gap_ref[gap_id],0)+entry['estimated_minutes']//len(ids)
    return result

def fill_steps(sizes,amount):
    """How many of `amount` minutes land in each step when work fills the steps in order."""
    result=[]
    for size in sizes:
        taken=min(size,amount);result.append(taken);amount-=taken
    return result
def sub_skill_rows(plan,sub_skills,reached,finished,outside,whole):
    """Each sub-skill's share of the plan: the reached and finished minutes fill the steps in stored order, and a sub-skill is judged on the steps tagged with it. One with no tagged steps takes the whole skill's coverage and status."""
    sizes=[sum(task['est_minutes'] for task in step['tasks']) for step in plan['steps']]
    covered_by=fill_steps(sizes,reached);done_by=fill_steps(sizes,finished);rows=[]
    for skill in sub_skills:
        baseline,target=skill.get('demonstrated_score'),skill.get('required_score')
        steps=[i for i,step in enumerate(plan['steps']) if step.get('sub_skill')==skill['name']]
        total=sum(sizes[i] for i in steps)
        if skill['gap_priority']<=0:coverage,needed,status,projected=1.0,0,'on_track',baseline
        else:
            if total:
                covered=sum(covered_by[i] for i in steps)
                coverage=round(covered/total,3);needed=total-sum(done_by[i] for i in steps)
                status='on_track' if covered>=total and not outside else 'at_risk' if coverage>=AT_RISK_COVERAGE else 'behind'
            else:coverage,needed,status=whole['coverage'],0,whole['status']
            projected=None if baseline is None or target is None else round(baseline+coverage*(target-baseline),1)
        rows.append({'name':skill['name'],'canonical_skill_id':skill.get('canonical_skill_id'),'importance':skill['importance'],'weight':skill['weight'],
            'baseline':baseline,'target':target,'projected':projected,'coverage':coverage,'needed_minutes':needed,'status':status})
    return sorted(rows,key=lambda r:(-r['weight'],r['name'].casefold()))

def expectations_for(source,tasks,available,topics=()):
    """Skills in planning order, each given the study time left after the higher-ranked ones."""
    gaps={g['id']:g for g in source.get('gaps') or []}
    gap_ref={g['id']:g['requirement_ref'] for g in gaps.values() if g.get('requirement_ref')}
    gap_of={g['requirement_ref']:g for g in gaps.values() if g.get('requirement_ref')}
    excluded={e['requirement_ref'] for e in source.get('exclusions') or []}
    done=done_minutes(tasks);beyond=beyond_minutes(source,gap_ref)
    assessment=source.get('assessment') or {};sub_skills=sub_skills_by_ref(assessment)
    points={g['ref']:g.get('importance_points') for g in assessment.get('job_skill_gaps') or []}
    left=available;rows=[]
    plans=[p for p in source.get('closing_plans') or [] if p['ref'] not in excluded]
    ranks=outline_ranks(source,topics)
    for plan in sorted(plans,key=lambda p:ranks[p['ref']]):
        total=plan_minutes(plan);finished=min(total,done.get(plan['ref'],0))
        outside=min(total-finished,beyond.get(plan['ref'],0))
        allotted=min(total-finished-outside,left);left-=allotted
        reached=finished+allotted;curve=level_curve(plan)
        gap=gap_of.get(plan['ref']);closes=reached>=total and not outside
        coverage=round(reached/total,3);status='on_track' if closes else 'at_risk' if reached/total>=AT_RISK_COVERAGE else 'behind'
        rows.append({'gap_id':gap['id'] if gap else plan['ref'],'name':plan['name'],'priority':plan['priority'],
            'baseline':plan['baseline'].get('level'),'projected':None if curve is None else round(level_at(curve,reached),1),'target':plan['target'].get('level'),
            'baseline_summary':plan['baseline'].get('summary'),'target_summary':plan['target'].get('summary'),
            'coverage':coverage,'closes':closes,'status':status,'importance':IMPORTANCE_BY_POINTS.get(points.get(plan['ref'])),
            'kind':plan.get('kind'),'plan_minutes':total,'planned_minutes':reached,'needed_minutes':total-finished,'beyond_minutes':outside,
            'sub_skills':sub_skill_rows(plan,sub_skills.get(plan['ref'],()),reached,finished,outside,{'coverage':coverage,'status':status})})
    return rows

def time_for(rows,budget,available,blocked,study_days,weeks):
    """Remaining plan time against the study time the current settings leave, and the daily time that would reach the whole target.

    The weekly time the remaining plan needs is spread over the remaining weeks, then over the `study_days` a week the user has study blocks on.
    `blocked` is the part of the user's daily hours that their study blocks cannot hold. It is reported only: daily hours are a limit, not a target.
    """
    needed=sum(r['needed_minutes'] for r in rows);outside=sum(r['beyond_minutes'] for r in rows)
    shortfall=min(needed,max(needed-available,outside))
    extra=recommended=per_day=None;short=[r['name'] for r in rows if not r['closes']]
    daily=round((budget or 0)/7)
    if shortfall and weeks and study_days:
        weekly=ceil(needed/weeks/ROUNDING)*ROUNDING
        per_day=ceil(weekly/study_days/DAILY_ROUNDING)*DAILY_ROUNDING
        if daily<per_day<=24*60:
            recommended=per_day*study_days;extra=recommended-daily*study_days
        else:per_day=None
    text=None
    if extra:
        text=f"About {duration_text(extra)} more a week, {duration_text(recommended)} in all, would let you reach the target in {names_text(short)}."
    return {'budget_minutes_per_week':budget or 0,'budget_minutes_per_day':daily,'recommended_minutes_per_day':per_day,'needed_minutes':needed,'available_minutes':available,'blocked_minutes':blocked,'shortfall_minutes':shortfall,
        'extra_minutes_per_week':extra,'recommended_minutes_per_week':recommended,'short_gap_names':short,'recommendation':text}

def remaining_weeks(resolved):
    """Weeks from the later of today and the start date to the target date, inclusive; None without a target."""
    target=resolved.get('target_date')
    if not target:return None
    first=max(d for d in (resolved.get('today'),resolved.get('start_date')) if d)
    days=(date.fromisoformat(target)-date.fromisoformat(first)).days+1
    return days/7 if days>0 else None

def milestone_status(milestone,tasks,today):
    members=[t for t in tasks if t.get('milestone_key')==milestone['key'] and not t.get('removed')]
    finished=sum(t['estimated_minutes'] for t in members if t['status']=='completed')
    outcome=milestone.get('outcome') or {}
    if outcome.get('demonstrated') or (milestone['estimated_minutes'] and finished>=milestone['estimated_minutes']):status='completed'
    elif str(milestone['projected_end'])<today:status='overdue'
    elif any(t['status'] in ('in_progress','completed') for t in members):status='in_progress'
    else:status='upcoming'
    return status,len(members),sum(t['status']=='completed' for t in members)

def milestones_for(source,tasks,today):
    names={g['id']:g['name'] for g in source.get('gaps') or []}
    rows=[]
    for milestone in sorted(source.get('milestones') or [],key=lambda m:(str(m['projected_end']),str(m['projected_start']))):
        status,total,completed=milestone_status(milestone,tasks,today)
        rows.append({'key':milestone['key'],'name':milestone['title'],'start_date':str(milestone['projected_start']),'target_date':str(milestone['projected_end']),
            'outcome':milestone['demonstrable_outcome'],'gap_names':[names[i] for i in milestone.get('gap_ids') or [] if i in names],
            'estimated_minutes':milestone['estimated_minutes'],'status':status,'locked':False,'tasks_total':total,'tasks_completed':completed})
    return rows

def covers_for(plans,items):
    """The distinct names a week's brief items work on, in item order: the step's sub-skill, else its closing plan's name."""
    names=[]
    for item in items:
        plan=plans.get(item['plan_ref'])
        step=next((s for s in plan['steps'] if s['id']==item['step_id']),None) if plan else None
        name=step and (step.get('sub_skill') or plan['name'])
        if name and name not in names:names.append(name)
    return names[:MAX_COVERS]

def weeks_for(source,weeks,outline=None,*,visibility=None):
    names={g['id']:g['name'] for g in source.get('gaps') or []}
    titles={m['key']:m['title'] for m in source.get('milestones') or []}
    plans={p['ref']:p for p in source.get('closing_plans') or []}
    briefs={str(w['week_start']):w for w in (outline or source).get('weeks') or []}
    rows=[]
    for week in weeks:
        locked=bool(visibility and not visibility.week_visible(week['week_start']))
        planned=(visibility.week_accepted(day_of(week['week_start'])) if visibility and visibility.free
            else week['status']=='planned' or week['tasks_total']>0)
        if locked:
            week=visibility.week(week)
        topic=week.get('topic') or next((names[i] for i in week.get('gap_ids') or [] if i in names),None) or week['objective'][:TOPIC_LENGTH].strip()
        rows.append({'week_start':week['week_start'],'topic':topic,'start_date':week['start_date'],'end_date':week['end_date'],'objective':week['objective'],
            'expected_outcome':week['expected_outcome'],'minutes':week['planned_minutes'] if planned and week['planned_minutes'] else week['estimated_minutes'],
            'planned':planned,'status':week['status'],'milestone_key':week['milestone_key'],'milestone_name':None if locked else titles.get(week['milestone_key']),
            'gap_names':[names[i] for i in week.get('gap_ids') or [] if i in names],'covers':[] if locked else covers_for(plans,(briefs.get(str(week['week_start'])) or week).get('items') or []),
            'locked':locked,'tasks_total':week['tasks_total'],'tasks_completed':week['tasks_completed']})
    return rows

def syllabus_for(source,weeks,rows):
    """Each gap the weeks work on, with the first and last week (indexes into `weeks`) that cover it, ordered by first week then priority."""
    gaps={g['id']:g for g in source.get('gaps') or []}
    kinds={p['ref']:p.get('kind') for p in source.get('closing_plans') or []}
    status={r['gap_id']:r['status'] for r in rows}
    span={}
    for index,week in enumerate(weeks):
        for gap_id in week.get('gap_ids') or []:
            if gap_id in gaps:span.setdefault(gap_id,[index,index])[1]=index
    ordered=sorted(span,key=lambda i:(span[i][0],gaps[i].get('priority',100),gaps[i]['name'].casefold()))
    return [{'gap_id':i,'name':gaps[i]['name'],'kind':kinds.get(gaps[i].get('requirement_ref')),'first_week':span[i][0],'last_week':span[i][1],'status':status.get(i,'on_track')} for i in ordered]

def readiness_for(rows):
    """Share of the remaining plan the study time up to the target date covers; 1 when there is no plan work."""
    total=sum(r['plan_minutes'] for r in rows)
    return round(sum(r['planned_minutes'] for r in rows)/total,3) if total else 1.0

def summary_for(rows,time,target,deadline):
    if not rows:return (deadline or {}).get('summary') or ''
    closing=[r['name'] for r in rows if r['closes']];by=f' by {target}' if target else ''
    budget=f" on about {duration_text(time['budget_minutes_per_week'])} a week" if time['budget_minutes_per_week'] else ''
    if len(closing)==len(rows):
        return f"You are on track to reach the target level in all {len(rows)} skills{by}{budget}, if you keep to the plan."
    short=[r['name'] for r in rows if not r['closes']]
    lead=f"Likely to reach the target level in {names_text(closing)}" if closing else 'Not likely to reach the target level in any skill'
    return f"{lead}{by}{budget}. {names_text(short)} {'is' if len(short)==1 else 'are'} likely to fall short."

def overview_view(plan,outline,config,runway,weeks,*,visibility=None,full_source=None):
    """The overview of the active roadmap, or None before one exists. `weeks` are the outline's week rows with their status."""
    source=plan or outline
    if not source:return None
    tasks=[t for t in (plan or {}).get('editable_tasks') or [] if not t.get('removed')]
    study=runway.get('study') or {};available=study.get('usable_minutes',0)
    rows=expectations_for(full_source or source,tasks,available,config.learning_topics)
    resolved=runway.get('resolved') or {}
    time=time_for(rows,config.weekly_minutes,available,study.get('shortfall_minutes',0),len({b.day for b in config.blocks}),remaining_weeks(resolved))
    target=resolved.get('target_date');today=resolved.get('today') or ''
    names={g['id']:g['name'] for g in source.get('gaps') or []}
    deadline=source.get('deadline_outcome') or {}
    milestone_rows=milestones_for(source,tasks,today)
    if visibility and visibility.free:
        for milestone in milestone_rows:
            if not visibility.date_visible(milestone['start_date']):
                milestone.update(locked=True,name='',outcome='',gap_names=[])
            elif not visibility.range_visible(milestone['start_date'],milestone['target_date']):
                milestone['outcome']=''
    week_rows=weeks_for(full_source or source,weeks,outline,visibility=visibility)
    restricted=bool(visibility and visibility.has_locked_detail(full_source or source))
    summary=summary_for(rows,time,target,deadline)
    readiness=readiness_for(rows)
    if restricted:
        visible_plans={item['ref']:item for item in source.get('closing_plans') or []}
        visible_gaps={item['id']:visible_plans.get(item.get('requirement_ref')) for item in source['gaps']}
        rows=[{**row,'sub_skills':[sub for sub in row['sub_skills'] if sub['name'] in {
            step.get('sub_skill') for step in visible_gaps[row['gap_id']]['steps']
        }]} for row in rows if visible_gaps.get(row['gap_id'])]
        time.update(short_gap_names=[],recommendation=None)
        summary=''
    syllabus_weeks=[{**week,'gap_ids':[]} if row['locked'] else week for week,row in zip(weeks,week_rows)]
    return {'target_date':target,'interview_date':resolved.get('interview_date'),'readiness':readiness,'summary':summary,'achievable_by_target':list(deadline.get('achievable_by_target') or []),
        'beyond_deadline':[{'title':e['title'],'reason':e['reason'],'gap_names':[names[i] for i in e.get('gap_ids') or [] if i in names],'estimated_minutes':e['estimated_minutes']}
            for e in source.get('beyond_deadline') or []],
        'milestones':milestone_rows,'expectations':rows,'time':time,
        'weeks':week_rows,'syllabus':syllabus_for(source,syllabus_weeks,rows)}
