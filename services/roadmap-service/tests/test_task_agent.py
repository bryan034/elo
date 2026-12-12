"""Weekly planning, assignment design and repair with synthetic provider responses."""
from datetime import date

import pytest
from pydantic import ValidationError

from app.planning.task_instructions import TASK_PLANNER_ROLE
from app.planning.week_summary import previous_window
from app.schemas.weeks import TaskDesign, TaskDesignBatch, WeekDraft
from planner_fixtures import assignment
from test_planner_flow import Clock, Scripted, accepted, client_for, long_draft, next_window, task, week_draft
from test_week_task_fields import second_week


class Repair(Scripted):
    def __init__(self,fault):
        super().__init__([long_draft()],weeks=[week_draft([assignment()]),second_week()])
        self.fault=fault

    async def generate(self,schema,instructions,context):
        batch=await super().generate(schema,instructions,context)
        if schema is not TaskDesignBatch or len(batch.tasks)==1:
            return batch
        first=batch.tasks[0]
        if self.fault=='minutes':
            first.steps=first.steps[:1]
            first.steps[0].minutes=5
        elif self.fault=='duplicate':
            batch.tasks.append(first)
        elif self.fault=='missing':
            batch.tasks.pop(0)
        else:
            first.key='foreign'
        batch.tasks.reverse()
        return batch


@pytest.mark.parametrize('fault',['minutes','duplicate','missing','foreign'])
def test_only_bad_designs_are_retried_and_reordered_results_stay_with_their_briefs(fault):
    model=Repair(fault)
    clock=Clock()
    with client_for(model,clock=clock) as client:
        accepted(client)
        state=next_window(client,clock)
    assert state['operation']['status']=='succeeded'
    assert len(model.sent('WeekDraft'))==2
    first,batch,repair=model.sent('TaskDesignBatch')
    assert len(first['tasks'])==1 and len(batch['tasks'])==4
    assert [t['key'] for t in repair['tasks']]==['b1']
    if fault=='minutes':
        assert 'steps totalling 5 minutes' in repair['validation_errors'][0]
    assert repair['validation_errors'] and 'previous_output' not in repair
    saved={t['generated_key']:t for t in state['planner']['active']['editable_tasks']}
    for brief in batch['tasks']:
        item=saved[brief['key']]
        assert item['outcome']==f"By the end you have {brief['title'].lower()} working."
        assert sum(step['minutes'] for step in item['steps'])==brief['duration_minutes']
        assert item['schedule'][0]['date']==brief['date']
        assert item['brief_item_id']==brief['brief_item_id']


def test_task_planner_only_receives_scoped_work_and_cannot_rewrite_the_schedule():
    model=Scripted([long_draft()])
    with client_for(model) as client:
        state=accepted(client)
    week,=model.sent('WeekDraft')
    batch,=model.sent('TaskDesignBatch')
    assert TASK_PLANNER_ROLE in model.instructions[-1]
    assert batch['objective']==week['brief']['objective']
    assert batch['items'][0]['deliverable']==week['brief']['items'][0]['deliverable']
    assert {'other_weeks','availability','goal','week_stats','closing_plans','next_briefs','progress'}.isdisjoint(batch)
    assert {s['name'] for s in batch['skill_levels']}=={'Python'}
    assert {'description','steps','materials','completion_outcome'}.isdisjoint(WeekDraft.model_json_schema()['$defs']['TaskBrief']['properties'])
    record=state['planner']['active']['editable_tasks'][0]
    design={k:record[k] for k in TaskDesign.model_fields if k in record}
    design['key']=record['generated_key']
    TaskDesign.model_validate(design)
    for invalid in ({'duration_minutes':1},{'prerequisites':[]},{'steps':[]},{'outcome':' '}):
        with pytest.raises(ValidationError):
            TaskDesign.model_validate({**design,**invalid})


def test_failed_task_design_leaves_the_accepted_week_intact():
    class Incomplete(Scripted):
        async def generate(self,schema,instructions,context):
            result=await super().generate(schema,instructions,context)
            if schema is TaskDesignBatch and len(self.sent('WeekDraft'))>1:
                return TaskDesignBatch(tasks=[])
            return result
    model=Incomplete([long_draft()],weeks=[week_draft([assignment()]),second_week()])
    clock=Clock()
    with client_for(model,clock=clock) as client:
        before=accepted(client)
        state=next_window(client,clock)
    assert state['operation']['error']['code']=='model_output'
    assert state['planner']['active']==before['planner']['active']
    assert state['planner']['week_candidate'] is None
    assert len(model.sent('TaskDesignBatch'))==3


def test_review_uses_the_actual_accepted_window_and_distinguishes_unconfirmed_from_upcoming():
    from app.planning.capacity import Capacity
    from app.schemas.roadmap import PlannerConfig
    from planner_fixtures import NOW, settings
    capacity=Capacity(PlannerConfig.model_validate(settings()),NOW)
    block={'status':'accepted','start_date':'2030-01-07','end_exclusive':'2030-01-17','week_start':'2030-01-07','task_ids':['moved']}
    state={'week_blocks':[block],'outline_active':{'weeks':[
        {'week_start':'2030-01-07','objective':'Build','expected_outcome':'A route'},
        {'week_start':'2030-01-14','objective':'Test','expected_outcome':'Passing tests'}]}}
    tasks=[{'id':'done','title':'Test the route','status':'completed','anytime_date':'2030-01-08','self_rating':{'confidence':3}},
           {'id':'next','title':'Add logging','status':'not_started','anytime_date':'2030-01-16'},
           {'id':'missed','title':'Check the logs','status':'in_progress','anytime_date':'2030-01-08'},
           {'id':'moved','title':'Deploy','status':'not_started','anytime_date':'2030-01-19'}]
    progress=[{'key':'m','checkpoints':[{'key':key,'date':day,'reached':key=='a'} for key,day in
              [('a','2030-01-07'),('b','2030-01-08'),('c','2030-01-15'),('d','2030-01-19')]]}]
    review=previous_window(state,date(2030,1,17),tasks,[tasks[2]],progress,capacity)
    assert review['tasks']=={'completed':1,'backlog':1,'upcoming':1,'rescheduled':1}
    assert review['review']==['Test the route']
    assert [goal['objective'] for goal in review['goals']]==['Build']
    assert [c['status'] for c in review['checkpoints']]==['reached','unconfirmed','upcoming']
