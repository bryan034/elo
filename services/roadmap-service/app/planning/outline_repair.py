"""Deterministic repair of an outline the model could not correct, so generation still returns a roadmap. No model calls happen here."""
from datetime import date
from app.planning.briefs import gap_ids, settle_quantity

LEFT_OUT_KINDS={'milestones':('milestone','key','title'),'weeks':('week','week_start','objective'),'routine_rules':('routine','id','activity'),
    'beyond_deadline':('beyond_deadline','title','title'),'exclusions':('exclusion','requirement_ref','requirement_ref')}

def parse_omissions(left_out):
    """Omission entries for outline items the model returned in a shape that failed validation."""
    omitted=[]
    for field,items in left_out.items():
        kind,ident,label=LEFT_OUT_KINDS[field]
        for index,item in enumerate(items):
            item=item if isinstance(item,dict) else {}
            title=str(item.get(label) or item.get('title') or f'Part {index+1} of the outline').strip()[:160] or f'Part {index+1} of the outline'
            omitted.append({'kind':kind,'id':str(item.get(ident) or f'{kind}-{index+1}')[:80],'title':title,
                'reason':'Pip could not write this part correctly, so it was left out.','requirement_ref':None})
    return omitted

def settle_quantities(draft):
    for week in draft.weeks:
        for item in week.items:settle_quantity(item)

def join_runs(draft):
    """Give each milestone one run of consecutive weeks with work: a week whose milestone already gave way to another joins the milestone before it."""
    current=None;ended=set();known={m.key for m in draft.milestones}
    for week in sorted((w for w in draft.weeks if w.estimated_minutes and w.milestone_key in known),key=lambda w:w.week_start):
        if week.milestone_key in ended:week.milestone_key=current
        elif week.milestone_key!=current:
            if current:ended.add(current)
            current=week.milestone_key

def drop_idle_milestones(draft,retained=()):
    """Leave out milestones with no week of work and no completed work, moving their empty weeks to the milestone of the week before. Returns the omissions."""
    busy={w.milestone_key for w in draft.weeks if w.estimated_minutes}
    idle={m.key:m for m in draft.milestones if m.key not in busy and m.key not in retained}
    if not busy or not idle:return []
    draft.milestones=[m for m in draft.milestones if m.key not in idle]
    for milestone in draft.milestones:milestone.prerequisite_keys=[k for k in milestone.prerequisite_keys if k not in idle]
    previous=next(w.milestone_key for w in sorted(draft.weeks,key=lambda w:w.week_start) if w.milestone_key in busy)
    for week in sorted(draft.weeks,key=lambda w:w.week_start):
        if week.milestone_key in idle:week.milestone_key=previous
        previous=week.milestone_key
    omitted=[{'kind':'routine','id':rule.id,'title':rule.activity,'reason':'This routine belonged to a milestone with no weeks of work.','requirement_ref':None}
        for rule in draft.routine_rules if rule.milestone_key in idle]
    draft.routine_rules=[rule for rule in draft.routine_rules if rule.milestone_key not in idle]
    return [{'kind':'milestone','id':key,'title':milestone.title,'reason':'This milestone had no weeks of work, so it was left out.','requirement_ref':None}
        for key,milestone in idle.items()]+omitted

def repair_outline(draft,capacity,plans,permitted,instruction=None,authorized_exclusions=()):
    """Drop or fix every part of the outline whose references do not resolve. Returns the repaired draft and the omissions it made."""
    draft=draft.model_copy(deep=True);omitted=[]
    def record(kind,identifier,title,reason):omitted.append({'kind':kind,'id':identifier,'title':title,'reason':reason,'requirement_ref':None})
    settle_quantities(draft);join_runs(draft)
    gaps={g.id for g in draft.gaps};milestones={m.key:m for m in draft.milestones}
    for holder in [*draft.milestones,*draft.beyond_deadline]:holder.gap_ids=[g for g in holder.gap_ids if g in gaps]
    for milestone in draft.milestones:milestone.prerequisite_keys=[k for k in milestone.prerequisite_keys if k in milestones and k!=milestone.key]
    exclusions=[]
    for exclusion in draft.exclusions:
        if exclusion.requirement_ref in permitted and ((exclusion.requirement_ref,exclusion.quote) in authorized_exclusions or (instruction and exclusion.quote in instruction)):exclusions.append(exclusion)
        else:record('exclusion',exclusion.requirement_ref,exclusion.requirement_ref,'This exclusion was not backed by your own words, so the work stays in the plan.')
    draft.exclusions=exclusions
    routines=[]
    for rule in draft.routine_rules:
        milestone=milestones.get(rule.milestone_key)
        if milestone and milestone.projected_start<=rule.start_date and rule.end_date<=milestone.projected_end:routines.append(rule)
        else:record('routine',rule.id,rule.activity,'This routine did not fit inside its milestone.')
    draft.routine_rules=routines
    lookup={plan['ref']:plan for plan in plans};gap_of=gap_ids(plans)
    rows={date.fromisoformat(row['week_start']) for row in capacity.weeks()};weeks=[];seen=set()
    for week in draft.weeks:
        milestone=milestones.get(week.milestone_key)
        if week.week_start not in rows or week.week_start in seen or not milestone:
            record('week',week.week_start.isoformat(),week.objective,'This week did not match the roadmap calendar or a milestone.');continue
        seen.add(week.week_start);week.gap_ids=[g for g in week.gap_ids if g in gaps];items=[];ids=set()
        for item in week.items:
            plan=lookup.get(item.plan_ref);step=next((s for s in plan['steps'] if s['id']==item.step_id),None) if plan else None
            if not step or item.id in ids:
                record('brief_item',f'{week.week_start}:{item.id}',item.title,'This piece of work did not match a step of your closing plans.');continue
            ids.add(item.id);known={task['id'] for task in step['tasks']}
            item.task_ids=[t for t in item.task_ids if t in known]
            gap=gap_of[item.plan_ref]
            if gap in gaps:
                if gap not in week.gap_ids:week.gap_ids.append(gap)
                if gap not in milestone.gap_ids:milestone.gap_ids.append(gap)
            items.append(item)
        week.items=items;weeks.append(week)
    draft.weeks=weeks
    return draft,omitted

def drop_routines(draft,omitted):
    for rule in draft.routine_rules:omitted.append({'kind':'routine','id':rule.id,'title':rule.activity,'reason':'This routine did not fit your available study time.','requirement_ref':None})
    draft.routine_rules=[]
