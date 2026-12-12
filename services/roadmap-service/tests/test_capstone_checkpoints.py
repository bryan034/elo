"""Capstone checkpoints: the outline reserves their time in their week and the week agent writes them as tasks. No provider or database calls."""
from datetime import date
from planner_fixtures import NOW, draft, milestone
from app.planning.briefs import capstone_minutes, check_briefs, milestone_minutes, settle_capstones
from app.planning.sessions import session_views
from app.planning.week_agent import brief_errors, capstone_errors, window_capstones
from app.planning.weeks import task_record
from app.schemas.roadmap import Outline
from test_planner_flow import DetailedWeek
from test_briefs import ROWS, item, two_steps, week
from test_planner_flow import Scripted, Sources, client_for, configure, generate, task, week_draft
from test_week_agent import staged

def capstone(**changes):
    return {'key':'api-capstone','title':'Ship a tested Python API','date':'2030-01-20','project':'Build and present a small tested REST API that combines everything from this milestone.',
        'done_when':'The API runs locally with passing tests and a README.','gap_ids':['python'],'estimated_minutes':120,**changes}

def outline(weeks,*checkpoints,**changes):
    value=draft(milestones=[milestone(estimated_minutes=380,projected_end='2030-01-27',checkpoints=list(checkpoints),**changes)]);value.pop('assignments')
    return Outline.model_validate({**value,'weeks':weeks})

def codes(weeks,*checkpoints,**changes):
    return {e['code'] for e in check_briefs(outline(weeks,*checkpoints,**changes),[two_steps()],ROWS)}

def test_a_capstone_takes_its_minutes_out_of_the_week_holding_its_date():
    weeks=[week('2030-01-07',item(task_ids=['t1'])),week('2030-01-14',item('i1','s2',['t2','t3'],180)),week('2030-01-21')]
    assert codes(weeks,capstone())==set()
    weeks[1]['items'][0]['minutes']=300
    assert codes(weeks,capstone())=={'brief_minutes'}
    assert codes(weeks)==set()

def test_a_capstone_larger_than_its_week_is_rejected():
    weeks=[week('2030-01-07',item(task_ids=['t1'])),week('2030-01-14',item('i1','s2',['t2','t3'],10)),week('2030-01-21')]
    assert 'capstone_minutes' in codes(weeks,capstone(estimated_minutes=400))

def test_a_capstone_needs_a_project_and_known_taught_gaps():
    weeks=[week('2030-01-07',item(task_ids=['t1'])),week('2030-01-14',item('i1','s2',['t2','t3'],180)),week('2030-01-21')]
    assert 'capstone_project_missing' in codes(weeks,capstone(project=None))
    assert 'capstone_gap_unknown' in codes(weeks,capstone(gap_ids=['python','sql']))
    assert codes(weeks,{'key':'early','title':'Show one endpoint','date':'2030-01-10'},capstone())==set()

def test_capstone_minutes_count_toward_their_milestone_and_cover_its_gaps():
    value=outline([week('2030-01-07',item(minutes=80))],capstone(gap_ids=[]))
    assert milestone_minutes(value.milestones,value.weeks)=={'m1':200}
    assert capstone_minutes(value.milestones,date(2030,1,14),date(2030,1,21))==120
    assert capstone_minutes(value.milestones,date(2030,1,21),date(2030,1,28))==0
    settle_capstones(value.milestones)
    assert value.milestones[0].checkpoints[0].gap_ids==['python']

def saved_outline(*checkpoints):
    return outline([],*checkpoints).model_dump(mode='json')

def test_the_week_agent_sees_only_open_capstones_dated_in_its_window():
    value=saved_outline(capstone(),{'key':'early','title':'Show one endpoint','date':'2030-01-15'})
    found=window_capstones(value,[],date(2030,1,14),date(2030,1,21),{'m1':1})
    assert [c['key'] for c in found]==['api-capstone'] and found[0]['skills']==['Python'] and found[0]['minutes']==120
    assert window_capstones(value,[],date(2030,1,7),date(2030,1,14),{'m1':1})==[]
    assert window_capstones(value,[],date(2030,1,14),date(2030,1,21),{})==[]
    assert window_capstones(value,[{'milestone_key':'m1','checkpoint_key':'api-capstone'}],date(2030,1,14),date(2030,1,21),{'m1':1})==[]
    active={'milestones':[{'key':'m1','checkpoints':[{'key':'api-capstone','reached_at':'2030-01-19T10:00:00+00:00'}]}]}
    assert window_capstones(value,[],date(2030,1,14),date(2030,1,21),{'m1':1},active)==[]
    value['milestones'][0]['checkpoints'][0]['reached_at']='2030-01-19T10:00:00+00:00'
    assert window_capstones(value,[],date(2030,1,14),date(2030,1,21),{'m1':1})==[]

def part(number,minutes=60,**changes):
    return {**task(f'c{number}',f'Build the API capstone (Part {number} of 2)',minutes),'brief_item_id':None,'checkpoint_key':'api-capstone',**changes}

def capstone_draft(*tasks):
    return DetailedWeek.model_validate(week_draft(tasks))

def test_the_week_agent_writes_each_capstone_as_parts_close_to_its_minutes():
    found=window_capstones(saved_outline(capstone()),[],date(2030,1,14),date(2030,1,21),{'m1':1})
    assert capstone_errors(capstone_draft(part(1),part(2)),found,600)==[]
    assert any('total 60 minutes' in e for e in capstone_errors(capstone_draft(part(1)),found,600))
    assert capstone_errors(capstone_draft(part(1)),found,60)==[]
    assert any('has no task' in e for e in capstone_errors(capstone_draft(),found,600))
    assert any('not in checkpoints' in e for e in capstone_errors(capstone_draft(part(1,checkpoint_key='other')),[],600))
    assert any('brief_item_id must be null' in e for e in capstone_errors(capstone_draft(part(1,brief_item_id='i1'),part(2)),found,600))

def test_capstone_parts_leave_brief_items_their_share_and_keep_their_checkpoint():
    value=outline([week('2030-01-14',item('i1','s2',['t2','t3'],180))],capstone()).model_dump(mode='json')
    value['closing_plans']=[two_steps()]
    brief=value['weeks'][0]
    written=capstone_draft({**task('a1','Write two tested endpoints',180),'brief_item_id':'i1'},part(1),part(2))
    assert brief_errors(written,brief,value,[],300)==[]
    record=task_record({**written.tasks[1].model_dump(mode='json'),'prerequisites':[],'skill_gains':[]},'task-1',{**value,'assessment_hash':'h','assessment_id':'a'},date(2030,1,14))
    assert record['checkpoint_key']=='api-capstone'

def test_a_capstone_flows_from_the_outline_into_the_week_as_checkpoint_sessions():
    def with_capstone(context):
        value=staged(context);first=value['weeks'][0]
        first['items'][0]['minutes']-=50
        value['milestones'][0]['checkpoints']=[capstone(date='2030-01-13',estimated_minutes=50)]
        return value
    def first_week(context):
        item=context['brief']['items'][0]['id']
        return week_draft([{**task('a1','Write one tested endpoint',context['brief']['items'][0]['minutes']),'brief_item_id':item},
            {**part(1,50),'prerequisites':['a1']}])
    sources=Sources();sources.plans=[two_steps()]
    model=Scripted([with_capstone],weeks=[first_week])
    with client_for(model,sources) as client:
        state=generate(client,configure(client))
        assert state['planner']['first_week']['status']=='planned',(state['operation'],model.sent('WeekDraft')[-1].get('validation_errors'))
        handoff=model.sent('WeekDraft')[0]
        assert [c['key'] for c in handoff['checkpoints']]==['api-capstone'] and handoff['checkpoints'][0]['minutes']==50
        saved={t['generated_key']:t for t in state['planner']['active']['editable_tasks']}
        assert saved['c1']['checkpoint_key']=='api-capstone' and saved['a1'].get('checkpoint_key') is None
    rows=session_views(state['planner']['active'],NOW)
    assert {row['checkpoint_key'] for row in rows if row['title'].startswith('Build the API capstone')}=={'api-capstone'}
