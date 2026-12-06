"""Deterministic roadmap overview: milestones, what each skill gap can realistically close by the target date, the time that would close the rest, and a week-by-week outline. Reads saved data only."""
from math import ceil

ROUNDING=15
DAILY_ROUNDING=5
AT_RISK_COVERAGE=0.6
TOPIC_LENGTH=32
MAX_WEEKLY_MINUTES=7*24*60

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

def expectations_for(source,tasks,available):
    """Skills in priority order, each given the study time left after the more important ones."""
    gaps={g['id']:g for g in source.get('gaps') or []}
    gap_ref={g['id']:g['requirement_ref'] for g in gaps.values() if g.get('requirement_ref')}
    gap_of={g['requirement_ref']:g for g in gaps.values() if g.get('requirement_ref')}
    excluded={e['requirement_ref'] for e in source.get('exclusions') or []}
    done=done_minutes(tasks);beyond=beyond_minutes(source,gap_ref)
    left=available;rows=[]
    plans=[p for p in source.get('closing_plans') or [] if p['ref'] not in excluded]
    for plan in sorted(plans,key=lambda p:(p['priority'],p['name'].casefold())):
        total=plan_minutes(plan);finished=min(total,done.get(plan['ref'],0))
        outside=min(total-finished,beyond.get(plan['ref'],0))
        allotted=min(total-finished-outside,left);left-=allotted
        reached=finished+allotted;curve=level_curve(plan)
        gap=gap_of.get(plan['ref']);closes=reached>=total and not outside
        rows.append({'gap_id':gap['id'] if gap else plan['ref'],'name':plan['name'],'priority':plan['priority'],
            'baseline':plan['baseline'].get('level'),'projected':None if curve is None else round(level_at(curve,reached),1),'target':plan['target'].get('level'),
            'baseline_summary':plan['baseline'].get('summary'),'target_summary':plan['target'].get('summary'),
            'coverage':round(reached/total,3),'closes':closes,'status':'on_track' if closes else 'at_risk' if reached/total>=AT_RISK_COVERAGE else 'behind',
            'kind':plan.get('kind'),'plan_minutes':total,'planned_minutes':reached,'needed_minutes':total-finished,'beyond_minutes':outside})
    return rows

def time_for(rows,budget,available,blocked=0):
    """Remaining plan time against the study time the current settings leave, and the extra weekly time that would close the difference.

    `blocked` is the part of the user's daily hours that blocked-out times, session length and breaks leave no room for.
    """
    needed=sum(r['needed_minutes'] for r in rows);outside=sum(r['beyond_minutes'] for r in rows)
    shortfall=min(needed,max(needed-available,outside))
    extra=recommended=None;short=[r['name'] for r in rows if not r['closes']]
    if shortfall and budget and available>0:
        extra=ceil(shortfall/(available/budget)/ROUNDING)*ROUNDING
        if budget+extra<=MAX_WEEKLY_MINUTES:recommended=budget+extra
        else:extra=None
    text=None
    if extra:
        text=f"About {duration_text(extra)} more a week, {duration_text(recommended)} in all, would let you reach the target in {names_text(short)}."
    per_day=None if recommended is None else ceil(recommended/7/DAILY_ROUNDING)*DAILY_ROUNDING
    return {'budget_minutes_per_week':budget or 0,'budget_minutes_per_day':round((budget or 0)/7),'recommended_minutes_per_day':per_day,'needed_minutes':needed,'available_minutes':available,'blocked_minutes':blocked,'shortfall_minutes':shortfall,
        'extra_minutes_per_week':extra,'recommended_minutes_per_week':recommended,'short_gap_names':short,'recommendation':text}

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
            'estimated_minutes':milestone['estimated_minutes'],'status':status,'tasks_total':total,'tasks_completed':completed})
    return rows

def weeks_for(source,weeks):
    names={g['id']:g['name'] for g in source.get('gaps') or []}
    titles={m['key']:m['title'] for m in source.get('milestones') or []}
    rows=[]
    for week in weeks:
        planned=week['status']=='planned' or week['tasks_total']>0
        topic=week.get('topic') or next((names[i] for i in week.get('gap_ids') or [] if i in names),None) or week['objective'][:TOPIC_LENGTH].strip()
        rows.append({'week_start':week['week_start'],'topic':topic,'start_date':week['start_date'],'end_date':week['end_date'],'objective':week['objective'],
            'expected_outcome':week['expected_outcome'],'minutes':week['planned_minutes'] if planned and week['planned_minutes'] else week['estimated_minutes'],
            'planned':planned,'status':week['status'],'milestone_key':week['milestone_key'],'milestone_name':titles.get(week['milestone_key']),
            'gap_names':[names[i] for i in week.get('gap_ids') or [] if i in names],'tasks_total':week['tasks_total'],'tasks_completed':week['tasks_completed']})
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

def overview_view(plan,outline,config,runway,weeks):
    """The overview of the active roadmap, or None before one exists. `weeks` are the outline's week rows with their status."""
    source=plan or outline
    if not source:return None
    tasks=[t for t in (plan or {}).get('editable_tasks') or [] if not t.get('removed')]
    study=runway.get('study') or {};available=study.get('usable_minutes',0)
    rows=expectations_for(source,tasks,available)
    time=time_for(rows,config.weekly_minutes,available,study.get('shortfall_minutes',0))
    resolved=runway.get('resolved') or {};target=resolved.get('target_date');today=resolved.get('today') or ''
    names={g['id']:g['name'] for g in source.get('gaps') or []}
    deadline=source.get('deadline_outcome') or {}
    return {'target_date':target,'interview_date':resolved.get('interview_date'),'readiness':readiness_for(rows),'summary':summary_for(rows,time,target,deadline),'achievable_by_target':list(deadline.get('achievable_by_target') or []),
        'beyond_deadline':[{'title':e['title'],'reason':e['reason'],'gap_names':[names[i] for i in e.get('gap_ids') or [] if i in names],'estimated_minutes':e['estimated_minutes']}
            for e in source.get('beyond_deadline') or []],
        'milestones':milestones_for(source,tasks,today),'expectations':rows,'time':time,'weeks':weeks_for(source,weeks),'syllabus':syllabus_for(source,weeks,rows)}
