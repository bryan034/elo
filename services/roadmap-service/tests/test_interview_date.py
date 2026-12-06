"""The optional interview date: runway checks, what Pip can set, and the model contexts that receive it."""
from datetime import date
import pytest
from pydantic import ValidationError
from planner_fixtures import NOW
from test_planner_capacity import config
from test_planner_flow import Scripted, client_for, configure, generate, long_draft, objectives
from app.planning.capacity import Capacity
from app.planning.chat import CHAT_INSTRUCTIONS, apply_settings
from app.planning.planner_questions import open_fields, question
from app.schemas.roadmap import OutlineDraft, PlannerConfig, SettingsPatch, WeekObjective

def report(**changes):
    return Capacity(config(**changes),NOW).report()
def issue_codes(**changes):
    return [i['code'] for i in report(**changes)['issues']]

def test_the_interview_is_assumed_on_the_target_date_when_empty_or_unsure():
    assert report()['resolved']['interview_date']=='2030-01-27'
    assert report(interview_date_unsure=True)['resolved']['interview_date']=='2030-01-27'
    assert report(interview_date='2030-01-20',interview_date_unsure=True)['resolved']['interview_date']=='2030-01-27'
    assert report(target_date=None)['resolved']['interview_date'] is None

def test_a_chosen_interview_date_inside_the_runway_is_used():
    result=report(interview_date='2030-01-20')
    assert result['resolved']['interview_date']=='2030-01-20' and result['can_generate']
    assert report(interview_date='2030-01-27')['can_generate'] and report(interview_date='2030-01-09')['can_generate']

def test_an_interview_date_outside_the_runway_blocks_generation_unless_unsure():
    for outside in ('2030-01-08','2030-01-28'):
        result=report(interview_date=outside)
        assert result['issues']==[{'code':'interview_outside_runway','message':'Choose an interview date between your start and target dates.'}]
        assert not result['can_generate']
    assert issue_codes(interview_date='2030-02-20',interview_date_unsure=True)==[]
    assert issue_codes(interview_date='2030-02-20',target_date=None)==['missing_target']

def test_the_interview_date_changes_what_the_outline_covers_but_not_scheduling():
    from app.planning.state import schedule_digest, shape_digest
    base=PlannerConfig.model_validate(config().model_dump(mode='json'))
    chosen=config(interview_date='2030-01-20')
    assert shape_digest(base)!=shape_digest(chosen) and schedule_digest(base)==schedule_digest(chosen)
    assert shape_digest(base)!=shape_digest(config(interview_date_unsure=True))

def test_pip_sets_the_date_and_a_not_sure_answer_clears_it():
    today=date(2030,1,9)
    chosen,note=apply_settings(config(),SettingsPatch(interview_date='2030-01-20'),today)
    assert note is None and chosen.interview_date==date(2030,1,20) and not chosen.interview_date_unsure
    unsure,_=apply_settings(chosen,SettingsPatch(interview_date_unsure=True),today)
    assert unsure.interview_date is None and unsure.interview_date_unsure
    again,_=apply_settings(unsure,SettingsPatch(interview_date='2030-01-22'),today)
    assert again.interview_date==date(2030,1,22) and not again.interview_date_unsure
    unchanged,note=apply_settings(chosen,SettingsPatch(interview_date='soon'),today)
    assert unchanged==chosen and 'interview date' in note
    assert 'interview_date_unsure' in CHAT_INSTRUCTIONS

def test_pip_asks_about_the_interview_date_only_when_the_form_shows_it_empty():
    ready=config(interview_date=None)
    assert 'interview_date' not in open_fields([],ready,set())
    assert open_fields(['interview_date'],ready,set())==['interview_date']
    assert open_fields(['interview_date'],config(interview_date_unsure=True),set())==[]
    assert open_fields(['interview_date'],config(interview_date='2030-01-20'),set())==[]
    assert open_fields(['interview_date'],config(interview_date='2030-01-20'),{'interview_outside_runway'})==['interview_date']
    assert 'not sure' in question('interview_date',None,{},date(2030,1,9))

def test_a_week_topic_is_optional_trimmed_and_short():
    base={'week_start':'2030-01-07','objective':'Advance','expected_outcome':'Done','estimated_minutes':0,'milestone_key':'m1'}
    assert WeekObjective.model_validate(base).topic is None
    assert WeekObjective.model_validate({**base,'topic':'  Java + data structures '}).topic=='Java + data structures'
    for bad in ('','x'*33,'   '):
        with pytest.raises(ValidationError):WeekObjective.model_validate({**base,'topic':bad})

def test_a_topic_the_outline_model_writes_is_saved_and_shown_in_the_overview():
    def written(context):
        value=long_draft()
        return {**value,'weeks':[{**week,'topic':'Python basics'} for week in objectives(value,context)]}
    model=Scripted([written])
    with client_for(model) as client:
        state=generate(client,configure(client))
    assert state['operation']['status']=='succeeded',state['operation']
    assert {week['topic'] for week in state['planner']['outline_active']['weeks']}=={'Python basics'}
    assert {week['topic'] for week in state['planner']['overview']['weeks']}=={'Python basics'}
    assert 'topic' in model.instructions[model.schemas.index('OutlineDraft')]

def test_outlines_without_topics_show_each_weeks_first_gap_in_the_overview():
    with client_for(Scripted([long_draft()])) as client:
        state=generate(client,configure(client))
    assert all(week['topic'] is None for week in state['planner']['outline_active']['weeks'])
    assert {week['topic'] for week in state['planner']['overview']['weeks']}=={'Python'}

def test_the_chosen_interview_date_reaches_the_outline_and_week_models():
    model=Scripted([long_draft()])
    with client_for(model) as client:
        state=generate(client,configure(client,interview_date='2030-01-20'))
        assert state['operation']['status']=='succeeded',state['operation']
        assert state['planner']['config']['interview_date']=='2030-01-20'
        assert state['planner']['runway']['resolved']['interview_date']=='2030-01-20'
    outline=model.sent('OutlineDraft')[0];week=model.sent('WeekDraft')[0]
    assert outline['interview_date']=='2030-01-20' and outline['settings']['interview_date']=='2030-01-20'
    assert week['settings']['interview_date']=='2030-01-20'
    instructions=dict(zip(model.schemas,model.instructions))
    assert 'interview_preparation' in instructions['OutlineDraft'] and 'interview_date' in instructions['WeekDraft']

def test_an_unsure_interview_reaches_the_models_as_the_target_date():
    model=Scripted([long_draft()])
    with client_for(model) as client:
        generate(client,configure(client,interview_date_unsure=True))
    assert model.sent('OutlineDraft')[0]['interview_date']=='2030-01-27'
    assert model.sent('WeekDraft')[0]['settings']['interview_date']=='2030-01-27'
