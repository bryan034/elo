"""A rejected outline is sent back once for repair; if the repair still fails, elo repairs it itself and still returns a roadmap."""
import logging
from planner_fixtures import closing_plan, draft, milestone
from test_planner_flow import Scripted, Sources, client_for, configure, generate, long_draft, objectives, read
from app.planning.outlines import OUTLINE_INSTRUCTIONS

GHOST={'id':'ghost','title':'Unknown work','plan_ref':'job:unknown','step_id':'s1','task_ids':[],'minutes':5,'done_when':'Shown working.','deliverable':'Finish 3 unknown tasks','quantity':3}

def outline_with(change):
    def write(context):
        value=long_draft();value['weeks']=objectives(value,context);change(value);return value
    return write

def with_ghost(value):
    value['weeks'][0]['items'].append(dict(GHOST))

def with_uncounted_quantity(value):
    value['weeks'][0]['items'][0].update(deliverable='Complete a 30-minute coding diagnostic',quantity=7)

def with_uncovered_task(value):
    value['weeks'][0]['items'][0]['task_ids']=[]

def test_a_quantity_missing_from_the_deliverable_is_cleared_without_a_retry():
    model=Scripted([outline_with(with_uncounted_quantity)])
    with client_for(model) as client:
        state=generate(client,configure(client))
    assert state['operation']['status']=='succeeded',state['operation']
    outline=state['planner']['outline_active']
    assert model.schemas.count('OutlineDraft')==1 and outline['weeks'][0]['items'][0]['quantity'] is None and not outline.get('partial_review')

def test_the_second_attempt_repairs_the_first_and_the_rejection_is_logged_with_its_deliverables(caplog):
    caplog.set_level(logging.WARNING,'uvicorn.error')
    model=Scripted([outline_with(with_ghost),outline_with(lambda value:None)])
    with client_for(model) as client:
        state=generate(client,configure(client))
    assert state['operation']['status']=='succeeded',state['operation']
    repair=model.sent('OutlineDraft')[1]
    assert repair['previous_output']['weeks'][0]['items'][-1]['id']=='ghost' and {e['code'] for e in repair['validation_errors']}>={'brief_unknown_plan'}
    assert 'Repair it: return previous_output' in OUTLINE_INSTRUCTIONS
    assert not state['planner']['outline_active'].get('partial_review')
    logged=next(r.getMessage() for r in caplog.records if 'Outline draft rejected' in r.getMessage())
    assert '"id": "ghost"' in logged and 'Finish 3 unknown tasks' in logged

def test_when_the_repair_also_fails_elo_drops_broken_items_and_still_returns_the_roadmap():
    model=Scripted([outline_with(with_ghost),outline_with(with_ghost)])
    with client_for(model) as client:
        state=generate(client,configure(client))
    assert state['operation']['status']=='succeeded',state['operation']
    outline=state['planner']['outline_active']
    assert outline['status']=='accepted' and all(item['id']!='ghost' for week in outline['weeks'] for item in week['items'])
    review=outline['partial_review']
    assert [(i['kind'],i['id']) for i in review['omitted_items']]==[('brief_item','2030-01-07:ghost')] and review['unresolved']==[]

def test_checks_the_repair_cannot_fix_are_recorded_and_not_enforced_on_acceptance():
    model=Scripted([outline_with(with_uncovered_task),outline_with(with_uncovered_task)])
    with client_for(model) as client:
        state=generate(client,configure(client))
    assert state['operation']['status']=='succeeded',state['operation']
    outline=state['planner']['outline_active']
    assert outline['status']=='accepted' and [e['code'] for e in outline['partial_review']['unresolved']]==['brief_task_uncovered']

def test_the_workspace_names_uncovered_requirements_from_the_saved_outline():
    sources=Sources()
    sources.plans.append(closing_plan('job:sql','SQL'))
    unconfirmed_exclusion={'requirement_ref':'job:python','reason':'Already covered','quote':'Skip Python.'}
    value=long_draft(exclusions=[unconfirmed_exclusion])
    model=Scripted([value,value])
    with client_for(model,sources=sources) as client:
        state=generate(client,configure(client))
        assert state['operation']['status']=='succeeded',state['operation']
        review=read(client)['planner']['outline_active']['partial_review']
    assert review['uncovered_requirements']==['job:sql']
    assert review['uncovered_requirement_names']==['SQL']
    assert [item['title'] for item in review['omitted_items']]==['Exclusion for Python']

def test_milestone_cadence_is_retried_and_unresolved_issues_are_saved_on_acceptance():
    target='2030-02-20'
    def write(context):
        minutes=sum(row['usable_minutes'] for row in context['weekly_capacity'])
        return draft(milestones=[milestone(estimated_minutes=minutes,projected_end=target)])
    model=Scripted([write,write])
    with client_for(model) as client:
        state=generate(client,configure(client,target_date=target))
    assert state['operation']['status']=='succeeded',state['operation']
    expected={'milestone_too_long','too_few_milestones'}
    assert {e['code'] for e in model.sent('OutlineDraft')[1]['validation_errors']}==expected
    outline=state['planner']['outline_active']
    assert outline['status']=='accepted' and outline['generation']['prompt_version']=='roadmap-outline-v10'
    assert {e['code'] for e in outline['partial_review']['unresolved']}==expected
