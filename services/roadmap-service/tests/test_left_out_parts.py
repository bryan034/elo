"""Parts of a roadmap that still fail after automatic retries are left out, and the run finishes with the rest."""
import json
from elo_shared.runtime import Problem
from planner_fixtures import assignment
from test_planner_flow import Scripted, client_for, configure, generate, long_draft, objectives, plan_week, task, week_draft, weekly_briefs
from app.schemas.roadmap import OutlineDraft
from app.schemas.weeks import WeekDraft

BROKEN_ROUTINE={'id':'r1','milestone_key':'m1','activity':'Daily practice','weekdays':[],'duration_minutes':30,'start_date':'2030-01-07','end_date':'2030-01-20'}


def test_salvage_keeps_valid_items_and_reports_the_rejected_ones():
    value=long_draft();value.pop('assignments');value.pop('gaps')
    value['routine_rules']=[BROKEN_ROUTINE]
    kept=OutlineDraft.salvage_json(json.dumps(value))
    assert kept is not None and kept.routine_rules==[] and kept.left_out=={'routine_rules':[BROKEN_ROUTINE]}
    assert OutlineDraft.salvage_json(json.dumps({**value,'summary':''})) is None
    assert OutlineDraft.salvage_json('not json') is None


def test_a_week_draft_keeps_its_valid_tasks():
    value=weekly_briefs(week_draft([task('a1','Write endpoint tests')]))
    value['tasks'].append({'key':'broken'})
    kept=WeekDraft.salvage_json(json.dumps(value))
    assert [t.key for t in kept.tasks]==['a1'] and kept.left_out=={'tasks':[{'key':'broken'}]}


class SalvagedOutline(Scripted):
    """Returns the outline as the runtime does after its last round still failed schema validation."""
    async def generate(self,schema,instructions,context):
        written=await super().generate(schema,instructions,context)
        if schema is not OutlineDraft:return written
        value=written.model_dump(mode='json');value['routine_rules']=[BROKEN_ROUTINE]
        return OutlineDraft.salvage_json(json.dumps(value))


def test_an_outline_item_that_failed_schema_validation_is_left_out_and_listed():
    def write(context):
        value=long_draft();value['weeks']=objectives(value,context);return value
    model=SalvagedOutline([write])
    with client_for(model) as client:
        state=generate(client,configure(client))
    assert state['operation']['status']=='succeeded',state['operation']
    outline=state['planner']['outline_active']
    assert outline['routine_rules']==[]
    assert [(item['kind'],item['title']) for item in outline['partial_review']['omitted_items']]==[('routine','Daily practice')]


def test_an_outline_with_no_usable_draft_ends_with_a_plain_message():
    failure=Problem('The adviser could not produce a valid response.',502,'model_output')
    model=Scripted([failure,failure])
    with client_for(model) as client:
        state=generate(client,configure(client))
    assert state['operation']['status']=='failed' and state['operation']['error']['code']=='model_output'
    assert 'generate it again from your plan settings' in state['operation']['error']['detail']
    assert model.schemas.count('OutlineDraft')==2


def test_a_rejected_outline_is_salvaged_when_the_correction_call_fails():
    failure=Problem('The adviser provider could not complete this request.',503,'model_provider')
    def ghost(context):
        value=long_draft();value['weeks']=objectives(value,context)
        value['weeks'][0]['items'].append({'id':'ghost','title':'Unknown work','plan_ref':'job:unknown','step_id':'s1','task_ids':[],'minutes':5,
            'done_when':'Shown working.','deliverable':'Finish 3 unknown tasks','quantity':3})
        return value
    model=Scripted([ghost,failure])
    with client_for(model) as client:
        state=generate(client,configure(client))
    assert state['operation']['status']=='succeeded',state['operation']
    review=state['planner']['outline_active']['partial_review']
    assert 'Unknown work' in [item['title'] for item in review['omitted_items']]


def test_a_rejected_week_is_salvaged_when_the_correction_call_fails_and_lists_what_was_left_out():
    failure=Problem('The adviser provider could not complete this request.',503,'model_provider')
    stray=assignment('x1',title='Stray work',task='Stray work.',milestone_key='nowhere')
    model=Scripted([long_draft()],weeks=[failure]*4+[week_draft([assignment(),stray]),failure])
    with client_for(model) as client:
        state=generate(client,configure(client))
        state=plan_week(client,state,'2030-01-07')
    assert state['operation']['status']=='succeeded',state['operation']
    [block]=state['planner']['week_blocks']
    assert block['left_out']==['Stray work']
    assert any(reason['code']=='partial_plan' for reason in block['target']['reasons'])
