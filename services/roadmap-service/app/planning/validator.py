"""Deterministic checks on an outline's milestones and gaps. Every problem found is returned for a bounded retry."""
import math

def issue(code,message):
    return {'code':code,'message':message}

def minimum_milestones(runway_days):
    return max(1,min(3,runway_days//14))

def maximum_milestones(runway_days):
    """At most one milestone every two weeks of the runway, counting a partial week."""
    return max(1,math.ceil(math.ceil((runway_days+1)/7)/2))

def overlaps(milestones,start):
    """Each pair of milestones whose windows share a date from `start` on, with the first and last shared date."""
    ordered=sorted(milestones,key=lambda m:(m.projected_start,m.projected_end,m.key));found=[]
    for index,first in enumerate(ordered):
        for second in ordered[index+1:]:
            begin=max(second.projected_start,start);end=min(first.projected_end,second.projected_end)
            if begin<=end:found.append((first,second,begin,end))
    return found

def check_milestones(draft,capacity,completed,retained,*,allocated=(),busy=None,check_cadence=True,check_capacity=True):
    """Milestone problems. `busy` holds the milestones with a week of work when the outline has weeks; then only a milestone with completed work may have none."""
    errors=[];keys=[m.key for m in draft.milestones];lookup={m.key:m for m in draft.milestones}
    for key in sorted({k for k in keys if keys.count(k)>1}):errors.append(issue('duplicate_milestone',f"Milestone key '{key}' is used more than once."))
    completed_keys={session['milestone_key'] for session in completed}|set(retained)
    saved_work=completed_keys|set(allocated)
    for key in retained:
        if key not in lookup:errors.append(issue('completed_milestone_dropped',f"Milestone '{key}' has completed sessions and must stay in the plan."))
    if check_cadence and capacity.target and capacity.target>=capacity.start and any(m.estimated_minutes for m in draft.milestones):
        minimum=minimum_milestones((capacity.target-capacity.start).days)
        if len(lookup)<minimum:
            errors.append(issue('too_few_milestones',f'Plan at least {minimum} milestones between {capacity.start} and {capacity.target}, each with a demonstrable outcome. Split large gaps across milestones if needed.'))
        maximum=maximum_milestones((capacity.target-capacity.start).days);current=[m for m in lookup.values() if m.projected_end>=capacity.start]
        if len(current)>maximum:
            errors.append(issue('too_many_milestones',f'Plan at most {maximum} milestones between {capacity.start} and {capacity.target}: one every 2–4 weeks. Return one plan, not a current milestone beside its replacement.'))
    if check_cadence:
        for first,second,begin,end in overlaps(draft.milestones,capacity.start):
            errors.append(issue('milestone_overlap',f"Milestones '{first.key}' and '{second.key}' overlap from {begin} to {end}. Give each milestone its own run of consecutive weeks, so one ends before the next begins."))
    for milestone in draft.milestones:
        label=f"Milestone '{milestone.key}'"
        if milestone.projected_end<milestone.projected_start:errors.append(issue('milestone_window_invalid',f'{label} ends before it starts.'))
        if check_cadence and milestone.key not in completed_keys and (milestone.projected_end-milestone.projected_start).days>=28:
            errors.append(issue('milestone_too_long',f'{label} spans more than 28 days including both endpoints. Shorten its window or split the work into milestones with separate demonstrable outcomes.'))
        if capacity.target and milestone.projected_end>capacity.target:errors.append(issue('milestone_after_target',f'{label} ends after the target date {capacity.target}. List that work in beyond_deadline instead.'))
        marks=[c.key for c in milestone.checkpoints]
        for key in sorted({k for k in marks if marks.count(k)>1}):errors.append(issue('duplicate_checkpoint',f"{label} uses checkpoint key '{key}' more than once."))
        for checkpoint in milestone.checkpoints:
            if not milestone.projected_start<=checkpoint.date<=milestone.projected_end:errors.append(issue('checkpoint_outside_milestone',f"{label} has checkpoint '{checkpoint.key}' on {checkpoint.date}, outside its projected window."))
        if busy is not None and milestone.key not in busy and milestone.key not in completed_keys:
            errors.append(issue('milestone_effort_missing',f'{label} has no week with work. Give it weeks, or leave it out: only a milestone with completed work stays without new weeks.'))
        elif busy is None and milestone.estimated_minutes==0 and milestone.key not in saved_work:errors.append(issue('milestone_effort_missing',f'{label} needs an estimated effort above zero.'))
        if milestone.key not in saved_work and milestone.projected_start<capacity.start:errors.append(issue('milestone_before_start',f'{label} starts before {capacity.start}.'))
        for prerequisite in milestone.prerequisite_keys:
            other=lookup.get(prerequisite)
            if not other:errors.append(issue('unknown_prerequisite',f"{label} references unknown prerequisite '{prerequisite}'."))
            elif other.projected_end>milestone.projected_end:errors.append(issue('prerequisite_order',f"{label} ends before its prerequisite '{prerequisite}' finishes."))
    state={}
    def visit(key):
        if state.get(key)=='open':return True
        if state.get(key)=='done' or key not in lookup:return False
        state[key]='open'
        cyclic=any(visit(next_key) for next_key in lookup[key].prerequisite_keys)
        state[key]='done'
        return cyclic
    if any(visit(key) for key in list(lookup)):errors.append(issue('prerequisite_cycle','Milestone prerequisites contain a cycle.'))
    found=[];starts=sorted({m.projected_start for m in draft.milestones}) if check_capacity else []
    for first in starts:
        for last in sorted({m.projected_end for m in draft.milestones}):
            if last<first:continue
            inside=[m for m in draft.milestones if first<=m.projected_start and m.projected_end<=last]
            effort=sum(m.estimated_minutes for m in inside)
            available=capacity.between(first,last)
            if inside and effort>available:found.append((effort-available,first,last,effort,available,inside))
    for _,first,last,effort,available,inside in sorted(found,key=lambda row:-row[0])[:3]:
        names=', '.join(m.key for m in inside)
        errors.append(issue('milestone_capacity_exceeded',f'{names} need {effort} minutes between {first} and {last}, but only {available} usable minutes exist. Reduce scope or move work to beyond_deadline.'))
    return errors

def check_gaps(draft,permitted,instruction,authorized_exclusions=(),uncovered_requirements=(),*,place_all=True):
    """Gaps come from closing plans. The outline may name only those gaps and must place each one, unless the user excluded it."""
    errors=[];ids=[g.id for g in draft.gaps];known=set(ids)
    for key in sorted({k for k in ids if ids.count(k)>1}):errors.append(issue('duplicate_gap',f"Gap id '{key}' is used more than once."))
    placed={g for m in draft.milestones for g in m.gap_ids}|{g for b in draft.beyond_deadline for g in b.gap_ids}
    for gap_id in sorted(placed-known):errors.append(issue('unknown_gap',f"Plan references unknown gap '{gap_id}'."))
    excluded=set()
    for exclusion in draft.exclusions:
        if exclusion.requirement_ref not in permitted:errors.append(issue('unknown_requirement',f"Exclusion references unknown requirement '{exclusion.requirement_ref}'."))
        elif (exclusion.requirement_ref,exclusion.quote) not in authorized_exclusions and (not instruction or exclusion.quote not in instruction):errors.append(issue('exclusion_without_quote',f"Excluding '{exclusion.requirement_ref}' needs an exact quote from the user's current message."))
        else:excluded.add(exclusion.requirement_ref)
    for gap in draft.gaps:
        if gap.id in placed or gap.requirement_ref in excluded or gap.requirement_ref in uncovered_requirements:continue
        if place_all or gap.status=='confirmed_gap':errors.append(issue('gap_not_placed',f"Gap '{gap.id}' is in no milestone or beyond_deadline entry."))
    return errors
