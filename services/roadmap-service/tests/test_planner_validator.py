"""Outline checks: milestones, gaps and weekly objectives. Tasks are checked when a week is planned."""
from datetime import date
from planner_fixtures import NOW, assessment, closing_plan, draft, gap, milestone, settings
from app.planning.capacity import Capacity
from app.planning.outlines import permitted_refs, validate_outline
from app.schemas.roadmap import Outline, PlannerConfig

def outline(**changes):
    value=draft(**changes);value.pop('assignments')
    return value
def codes(output,*,config=None,completed=(),instruction=None,plans=(),require_weeks=False):
    """Validation codes. Without plans the outline is checked as one saved before closing plans existed."""
    capacity=Capacity(PlannerConfig.model_validate(config or settings()),NOW,completed)
    errors=validate_outline(Outline.model_validate(output),capacity,list(plans),permitted_refs({'assessment':assessment()},list(plans)),completed,instruction,require_weeks=require_weeks)
    return {e['code'] for e in errors}
def objective(week='2030-01-07',**changes):
    return {'week_start':week,'objective':'Write and test one endpoint.','expected_outcome':'A passing endpoint test.','estimated_minutes':60,'milestone_key':'m1','gap_ids':['python'],**changes}

def test_a_fitting_outline_passes():
    assert codes(outline())==set()
    assert codes(outline(weeks=[objective(),objective('2030-01-14',estimated_minutes=180),objective('2030-01-21',estimated_minutes=0)]),require_weeks=True)==set()

def test_every_week_through_the_deadline_needs_an_objective_even_after_scope_ends():
    assert codes(outline(),require_weeks=True)=={'week_missing'}
    assert codes(outline(weeks=[objective()]),require_weeks=True)=={'week_missing'}
    both=[objective(),objective('2030-01-14')]
    assert codes(outline(weeks=both),require_weeks=True)=={'week_missing'}
    assert codes(outline(weeks=[*both,objective('2030-01-21',estimated_minutes=0)]),require_weeks=True)==set()
    assert 'week_repeated' in codes(outline(weeks=[*both,objective()]))
    assert 'week_unknown' in codes(outline(weeks=[*both,objective('2030-01-08')]))
    assert 'week_unknown' in codes(outline(weeks=[*both,objective('2030-02-04')]))
    assert 'week_outside_milestone' in codes(outline(weeks=[*both,objective('2030-01-21')]))
    assert 'unknown_milestone' in codes(outline(weeks=[objective(milestone_key='nope'),both[1]]))
    assert 'unknown_gap' in codes(outline(weeks=[objective(gap_ids=['nope']),both[1]]))
    assert 'week_effort_exceeds_hours' in codes(outline(weeks=[objective(estimated_minutes=301),both[1]],milestones=[milestone(estimated_minutes=600,projected_end='2030-01-27')]))
    assert 'week_effort_exceeds_milestone' in codes(outline(weeks=[objective(),objective('2030-01-14',estimated_minutes=200)]))

def test_milestone_structure_errors():
    assert 'milestone_after_target' in codes(outline(milestones=[milestone(projected_end='2030-02-01')]))
    assert 'milestone_window_invalid' in codes(outline(milestones=[milestone(projected_start='2030-01-15',projected_end='2030-01-14')]))
    assert 'milestone_before_start' in codes(outline(milestones=[milestone(projected_start='2030-01-02')]))
    assert 'duplicate_milestone' in codes(outline(milestones=[milestone(),milestone()]))
    assert 'unknown_prerequisite' in codes(outline(milestones=[milestone(prerequisite_keys=['nope'])]))
    cycle=[milestone('m1',prerequisite_keys=['m2']),milestone('m2',prerequisite_keys=['m1'])]
    assert 'prerequisite_cycle' in codes(outline(milestones=cycle))
    order=[milestone('m1',projected_end='2030-01-27'),milestone('m2',prerequisite_keys=['m1'],projected_end='2030-01-20')]
    assert 'prerequisite_order' in codes(outline(milestones=order))

def test_milestone_effort_must_fit_capacity_through_its_window_alone_and_together():
    assert 'milestone_capacity_exceeded' in codes(outline(milestones=[milestone(projected_end='2030-01-13',estimated_minutes=91)]))
    assert 'milestone_capacity_exceeded' not in codes(outline(milestones=[milestone(projected_end='2030-01-13',estimated_minutes=90)]))
    shared=[milestone('m1',estimated_minutes=400,projected_end='2030-01-27'),milestone('m2',estimated_minutes=400,projected_start='2030-01-09',projected_end='2030-01-27')]
    assert 'milestone_capacity_exceeded' in codes(outline(milestones=shared))
    assert 'milestone_capacity_exceeded' in codes(outline(milestones=[milestone(projected_end='2030-01-13',estimated_minutes=90)]),config=settings(break_minutes_per_hour=10))

def test_an_outline_names_only_its_own_gaps_once():
    assert 'unknown_gap' in codes(outline(milestones=[milestone(gap_ids=['python','sql'])]))
    assert 'duplicate_gap' in codes(outline(gaps=[gap(),gap()]))

def test_every_planned_gap_is_placed_or_explicitly_excluded():
    plans=[closing_plan()]
    later={'title':'Python depth later','gap_ids':['python'],'reason':'After the target.','estimated_minutes':60}
    assert 'gap_not_placed' in codes(outline(milestones=[milestone(gap_ids=[])]),plans=plans)
    assert 'gap_not_placed' not in codes(outline(milestones=[milestone(gap_ids=[])],beyond_deadline=[later]),plans=plans)
    excluded=outline(milestones=[milestone(gap_ids=[])],exclusions=[{'requirement_ref':'job:python','reason':'User choice.','quote':'Skip Python for now.'}])
    assert 'exclusion_without_quote' in codes(excluded,plans=plans)
    assert codes(excluded,plans=plans,instruction='Please skip it. Skip Python for now.')==set()
    unknown=outline(exclusions=[{'requirement_ref':'job:sql','reason':'User choice.','quote':'Skip SQL.'}])
    assert 'unknown_requirement' in codes(unknown,plans=plans,instruction='Skip SQL.')

def test_an_outline_saved_before_closing_plans_still_requires_only_confirmed_gaps_to_be_placed():
    unknown=gap('sql',name='SQL',requirement_ref='job:sql',status='unknown',resolution='diagnostic')
    assert codes(outline(gaps=[gap(),unknown]))==set()
    assert 'gap_not_placed' in codes(outline(milestones=[milestone(gap_ids=[])]))

def test_the_backend_derives_whether_the_outline_fits_the_runway():
    later={'title':'Advanced Python','gap_ids':['python'],'reason':'Exceeds the runway.','estimated_minutes':600}
    claimed_fit=Outline.model_validate(outline(beyond_deadline=[later]))
    assert claimed_fit.deadline_outcome.fits_in_runway is False
    assert codes(outline(beyond_deadline=[later]))==set()
    claimed_overflow=Outline.model_validate(outline(deadline_outcome={'summary':'All fits.','achievable_by_target':[],'fits_in_runway':False}))
    assert claimed_overflow.deadline_outcome.fits_in_runway is True
    omitted=outline(deadline_outcome={'summary':'All fits.','achievable_by_target':[]})
    assert Outline.model_validate(omitted).deadline_outcome.fits_in_runway is True

def test_a_milestone_with_completed_sessions_must_stay():
    session={'id':'done','milestone_key':'earlier','date':'2030-01-09','start_time':'19:00','duration_minutes':60,'status':'completed'}
    assert 'completed_milestone_dropped' in codes(outline(),completed=[session])
    assert date(2030,1,9)
