"""Week effort is totalled in code, and a week that cannot be scheduled gets one more correction naming what was left out and why."""
import json
import logging
from datetime import date, timedelta
import pytest
from pydantic import ValidationError
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore, Problem
from planner_fixtures import NOW, OWNER, assignment, settings
from test_planner_flow import Clock, Scripted, Sources, accepted, carry_all, client_for, long_draft, next_window, published_week, task, week_draft
from test_week_task_fields import detailed
from app.main import create_app
from app.planning.weeks import arrange, settle_objective_minutes
from app.schemas.roadmap import PlannerConfig
from app.schemas.weeks import ObjectiveChange
from test_planner_flow import DetailedWeek

TITLES=('Sketch the routes','Model the records','Write the handlers','Validate the input','Handle the errors','Test the endpoints','Document the setup')
FIRST=week_draft([assignment()])


def planned(tasks,**changes):
    """A second week that leaves last week's unfinished task in the backlog."""
    return lambda context:week_draft(tasks,carryover=carry_all('defer')(context),**changes)


def chain(*lengths):
    return planned([task(f'c{n}',TITLES[n],minutes,**({'prerequisites':[f'c{n-1}']} if n else {})) for n,minutes in enumerate(lengths)])


UNSCHEDULABLE=chain(50,50,50,50,50,25,25)
INDEPENDENT=[task(f'f{n}',TITLES[n],55) for n in range(5)]
SCHEDULABLE=planned(INDEPENDENT)
UNDER_HOURS=planned([task('u0',TITLES[0],60)])


def second_week(*drafts):
    model=Scripted([long_draft()],weeks=[FIRST,*drafts]);clock=Clock()
    with client_for(model,clock=clock) as client:
        accepted(client)
        state=next_window(client,clock)
    assert state['operation']['status']=='succeeded',state['operation']
    return published_week(state,'2030-01-14'),model.sent('WeekDraft')[1:]


def test_a_scheduling_failure_on_the_last_attempt_gets_one_more_naming_each_unplaced_task():
    week,calls=second_week(UNSCHEDULABLE,UNSCHEDULABLE,SCHEDULABLE)
    assert len(calls)==3 and week['generation']['attempts']==3
    assert [t['title'] for t in week['tasks']]==list(TITLES[:5]) and week['left_out']==[]
    errors=calls[2]['validation_errors']
    assert any("'c5' could not be scheduled: no free study slot" in e and '25 minutes' in e for e in errors)
    assert any("'c6' could not be scheduled because its prerequisite 'c5'" in e for e in errors)
    assert [t['key'] for t in calls[2]['previous_output']['tasks']]==[f'c{n}' for n in range(7)]


def test_only_one_extra_attempt_is_made_and_the_log_says_why_tasks_were_left_out(caplog):
    with caplog.at_level(logging.WARNING,logger='uvicorn.error'):
        week,calls=second_week(UNSCHEDULABLE,UNSCHEDULABLE,UNSCHEDULABLE,SCHEDULABLE)
    assert len(calls)==3 and week['left_out']==list(TITLES[5:])
    assert any(reason['code']=='partial_plan' for reason in week['target']['reasons'])
    message=next(r.getMessage() for r in caplog.records if r.getMessage().startswith('Week draft published in part'))
    assert json.loads(message[message.index('{'):])['unplaced']==[
        {'title':TITLES[5],'minutes':25,'reason':'no_slot','prerequisite':None},
        {'title':TITLES[6],'minutes':25,'reason':'prerequisite_unplaced','prerequisite':TITLES[5]}]


@pytest.mark.parametrize('extra',[UNDER_HOURS,Problem('The adviser provider could not complete this request.',503,'model_provider')])
def test_an_unusable_extra_attempt_publishes_what_fits_of_the_draft_that_passed_its_checks(extra):
    week,calls=second_week(UNSCHEDULABLE,UNSCHEDULABLE,extra)
    assert len(calls)==3
    assert [t['title'] for t in week['tasks']]==list(TITLES[:5]) and week['left_out']==list(TITLES[5:])


def test_ordinary_check_failures_get_no_extra_attempt():
    week,calls=second_week(UNDER_HOURS,UNDER_HOURS,SCHEDULABLE)
    assert len(calls)==2 and week['generation']['attempts']==2 and [t['title'] for t in week['tasks']]==[TITLES[0]]


def test_a_saved_outline_over_its_milestone_estimates_no_longer_blocks_a_week():
    store=MemoryStore();clock=Clock();model=Scripted([long_draft()],weeks=[FIRST,SCHEDULABLE])
    with TestClient(create_app(store,Sources(),model,clock=clock)) as client:
        accepted(client)
        row=store.load(OWNER);outline=row['planner']['outline_active']
        outline['milestones'][0]['estimated_minutes']=1
        assert sum(w['estimated_minutes'] for w in outline['weeks'])>1
        store.cas(OWNER,row['version'],row)
        state=next_window(client,clock)
    week=published_week(state,'2030-01-14')
    assert len(model.sent('WeekDraft'))==2 and week['generation']['attempts']==1 and len(week['tasks'])==5


def test_a_revised_brief_takes_its_minutes_from_its_items_not_from_the_model():
    def with_change(context):
        later=context['next_briefs'][0]
        change={**{k:v for k,v in later.items() if k in ObjectiveChange.model_fields},'estimated_minutes':10080,'reason':'Adjust the pace.'}
        return planned(INDEPENDENT,objective_changes=[change])(context)
    week,calls=second_week(with_change)
    [change]=week['objective_changes']
    assert len(calls)==1 and change['items']
    assert change['estimated_minutes']==sum(item['minutes'] for item in change['items'])!=10080


def test_a_revised_week_without_closing_plans_keeps_its_saved_minutes():
    change={'week_start':'2030-01-21','objective':'Advance the API','expected_outcome':'A passing test.','estimated_minutes':999,'milestone_key':'m1','reason':'Adjust.'}
    outline={'weeks':[{'week_start':'2030-01-21','estimated_minutes':120}]}
    draft=DetailedWeek.model_validate(week_draft(objective_changes=[change]))
    settle_objective_minutes(draft,outline)
    assert draft.objective_changes[0].estimated_minutes==120
    settle_objective_minutes(draft,{**outline,'closing_plans':[{'ref':'job:python'}]})
    assert draft.objective_changes[0].estimated_minutes==0


def test_arrange_says_whether_a_task_had_no_slot_or_waited_on_an_unplaced_one():
    record=lambda key,minutes,prerequisites=():{'id':key,'estimated_minutes':minutes,'prerequisites':list(prerequisites),'schedule':[]}
    config=PlannerConfig.model_validate(settings(break_minutes_per_hour=10))
    reasons={}
    placed,unplaced=arrange(config,NOW+timedelta(days=5),None,date(2030,1,15),date(2030,1,22),[],[],
        [record('long',90),record('next',60,['long']),record('free',60)],reasons=reasons)
    assert [t['id'] for t in placed]==['free'] and all('reason' not in t for t in unplaced)
    assert reasons=={'long':('no_slot',None),'next':('prerequisite_unplaced','long')}


def test_a_task_takes_as_many_as_twenty_steps():
    steps=[{'text':f'Do part {n}.','minutes':3} for n in range(21)]
    DetailedWeek.model_validate({**week_draft(),'tasks':[detailed('t','Read and solve',60,steps=steps[:20])]})
    with pytest.raises(ValidationError):
        DetailedWeek.model_validate({**week_draft(),'tasks':[detailed('t','Read and solve',60,steps=steps)]})
