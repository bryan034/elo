"""Generation through Assessment's closing plans, the first-week chain and the week agent's handoff. All sources and models are synthetic."""
import time
from types import SimpleNamespace
from uuid import NAMESPACE_URL, uuid5
import pytest
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore
from planner_fixtures import NOW, OWNER, assignment, closing_plan
from test_briefs import step, two_steps
from test_planner_flow import (accept_outline, accepted, published_week, H, PREFIX, RESET_DAY, Clock, Scripted, Sources, carry_all, client_for, configure, finish, generate, long_draft, next_window, plan_week, read,
    request, task, week_draft)
from app.main import create_app
from app.planning.generator import generation_tasks
from app.planning.outlines import ROADMAP_ASSESSMENT
from app.planning.week_agent import WEEK_TOKEN_SPEND

RUNNING={'status':'running','stage':'writing_plans','assessment':None,'error':None}

@pytest.fixture
def sleeps(monkeypatch):
    calls=[]
    async def sleep(seconds):calls.append(seconds)
    monkeypatch.setattr('app.planning.outlines.asyncio',SimpleNamespace(sleep=sleep))
    return calls

def test_generation_waits_for_assessment_to_write_its_closing_plans(sleeps):
    sources=Sources();sources.plan_replies=[RUNNING,RUNNING]
    model=Scripted([long_draft()])
    with client_for(model,sources) as client:
        state=generate(client,configure(client))
    assert state['operation']['status']=='succeeded',state['operation']
    assert sleeps==[2,2] and sources.plan_requests==[{'evaluation_id':'assessment1','evaluation_input_hash':'hash1'}]
    assert sources.reads.count(ROADMAP_ASSESSMENT)==2 and model.schemas[0]=='OutlineDraft'

def test_a_missing_assessment_is_requested_again_while_waiting(sleeps):
    sources=Sources();sources.plan_replies=[RUNNING,{'status':'missing'}]
    with client_for(Scripted([long_draft()]),sources) as client:
        state=generate(client,configure(client))
    assert state['operation']['status']=='succeeded' and len(sources.plan_requests)==2 and sleeps==[2]

def test_a_failed_assessment_stops_generation_with_its_own_error(sleeps):
    sources=Sources();sources.plan_replies=[RUNNING,{'status':'failed','error':{'code':'assessment_model','detail':'Closing plans could not be written.'}}]
    model=Scripted([long_draft()])
    with client_for(model,sources) as client:
        state=generate(client,configure(client))
    assert state['operation']['error']=={'detail':'Closing plans could not be written.','code':'assessment_model'}
    assert [task['status'] for task in state['tasks']]==['done','failed','pending','pending']
    assert model.schemas==[] and state['planner']['active'] is None and state['planner']['outline_generated'] is False

def test_generation_keeps_waiting_however_long_assessment_takes(sleeps):
    sources=Sources();sources.plan_replies=[RUNNING]*500
    model=Scripted([long_draft()])
    with client_for(model,sources) as client:
        state=generate(client,configure(client))
    assert state['operation']['status']=='succeeded' and len(sleeps)>=499

def test_unusable_closing_plans_are_rejected():
    sources=Sources();sources.plans=[{**closing_plan(),'steps':[]}]
    model=Scripted([long_draft()])
    with client_for(model,sources) as client:
        state=generate(client,configure(client))
    assert state['operation']['error']['code']=='assessment_invalid' and model.schemas==[]

def test_the_first_week_is_queued_then_started_and_shown_by_a_progress_read():
    store=MemoryStore();model=Scripted([long_draft()])
    with TestClient(create_app(store,Sources(),model,clock=lambda:NOW)) as client:
        state=configure(client)
        response=client.post(PREFIX+'/outlines/generate',headers=H,json={'expected_version':state['version'],'mutation_id':'00000000-0000-4000-8000-000000000001'})
        assert response.status_code==202,response.text
        for _ in range(300):
            row=store.load(OWNER)
            if not row.get('pending') and (row.get('last_operation') or {}).get('status')=='succeeded':break
            time.sleep(.01)
        planner=row['planner'];first=planner['first_week']
        assert planner['outline_active'] is not None and planner['week_blocks']==[] and model.schemas==['OutlineDraft']
        assert {k:first[k] for k in ('week_start','status','attempts','outline_id','error')}=={'week_start':'2030-01-07','status':'queued','attempts':0,'outline_id':planner['outline_active']['id'],'error':None}
        progress=client.get('/api/v1/roadmaps/progress',headers=H).json()
        assert progress['operation']['id']==str(uuid5(NAMESPACE_URL,first['outline_id']+':first-week:1')) and progress['operation']['status'] in ('pending','running')
        assert progress['operation']['kind']=='week_generate'
        assert store.load(OWNER)['planner']['first_week']['attempts']==1
        for _ in range(300):
            progress=client.get('/api/v1/roadmaps/progress',headers=H).json()
            if progress['operation']['status']!='pending' and progress['operation']['status']!='running':break
            time.sleep(.01)
        assert progress['operation']['status']=='succeeded' and progress['operation']['stage']=='complete'
        state=read(client)
        assert state['planner']['first_week']['status']=='planned' and len(state['planner']['week_blocks'])==1 and model.schemas==['OutlineDraft','WeekDraft','TaskDesignBatch']

def staged(context):
    """An outline whose briefs work through the two-step plan: step one in week one, step two after."""
    weeks=[]
    for number,row in enumerate(context['weekly_capacity']):
        plan_step,tasks=('s1',['t1']) if number==0 else ('s2',['t2','t3'] if number==1 else [])
        items=[{'id':'w'+str(number),'title':'Work on '+plan_step,'plan_ref':'job:python','step_id':plan_step,'task_ids':tasks,'minutes':row['usable_minutes'],
            'done_when':'Shown working.','deliverable':'Finish '+str(len(tasks) or 1)+' tested API tasks','quantity':len(tasks) or 1}] if row['usable_minutes'] else []
        weeks.append({'week_start':row['week_start'],'objective':'Advance the API','expected_outcome':'A passing test.','estimated_minutes':row['usable_minutes'],
            'milestone_key':'m1','gap_ids':['python'],'items':items,'planner_notes':'Finish step '+plan_step+' first.' if items else None})
    value=long_draft();value['weeks']=weeks
    value['milestones'][0]['estimated_minutes']=sum(w['estimated_minutes'] for w in weeks)
    return value

def test_the_week_agent_gets_one_brief_its_plans_steps_and_the_time_available():
    sources=Sources();sources.plans=[two_steps()];clock=Clock()
    sources.plans[0]['steps'][0]['tasks'][0]['detail']='Return a JSON object with one key.'
    def second_week(context):
        return week_draft([task('b'+str(n),'Build feature '+str(n),minutes) for n,minutes in enumerate((60,60,60,60,50))],carryover=carry_all('defer')(context))
    model=Scripted([staged],weeks=[week_draft([task('a1','Write one tested endpoint')]),second_week])
    with client_for(model,sources,clock) as client:
        state=generate(client,configure(client))
        assert state['planner']['first_week']['status']=='planned',state['operation']
        first=model.sent('WeekDraft')[0]
        assert first['brief']['items'][0]['step_id']=='s1' and first['brief']['planner_notes']=='Finish step s1 first.'
        assert [w['week_start'] for w in first['next_briefs']]==['2030-01-14','2030-01-21']
        assert model.sent('TaskDesignBatch')[0]['items'][0]['guidance']==['Return a JSON object with one key.']
        expected_step=step('s1',('t1',60))
        expected_step['tasks'][0].pop('detail')
        assert first['closing_plans']==[{'ref':'job:python','kind':'job_skill','name':'Python','baseline':two_steps()['baseline'],'target':two_steps()['target'],'steps':[expected_step],
            'planning_rank':1,'selected':False,'importance':None}]
        assert first['availability'] and all('2030-01-09'<=day['date']<'2030-01-16' and day['free_minutes']>0 for day in first['availability'])
        assert {'assessment','goal_requirements','objective'}.isdisjoint(first) and first['progress']['unfinished']==[]
        saved=state['planner']['active']['editable_tasks'][0]
        assert (saved['brief_item_id'],saved['plan_ref'],saved['step_id'],saved['source_assignment']['gap_id'])==('w0','job:python','s1','python')
        state=next_window(client,clock)
        assert state['operation']['status']=='succeeded',state['operation']
        second=model.sent('WeekDraft')[-1]
        assert [s['id'] for s in second['closing_plans'][0]['steps']]==['s2'] and second['brief']['items'][0]['task_ids']==['t2','t3']
        preview=published_week(state)
        assert {(t['brief_item_id'],t['step_id']) for t in preview['tasks']}=={('w1','s2')}
        assert state['planner']['first_week']['status']=='planned'

def test_a_week_without_a_task_for_its_brief_item_is_sent_back():
    sources=Sources();sources.plans=[two_steps()]
    unrelated=week_draft([{**task('a1','Write one tested endpoint'),'brief_item_id':None}])
    model=Scripted([staged],weeks=[unrelated,week_draft([task('a1','Write one tested endpoint')])])
    with client_for(model,sources) as client:
        state=generate(client,configure(client))
        assert state['planner']['first_week']=={**state['planner']['first_week'],'status':'planned','attempts':1}
        assert any("Brief item 'w0' has no task" in error for error in model.sent('WeekDraft')[1]['validation_errors'])

def test_accepting_a_stored_outline_preview_queues_the_first_open_week(legacy_previews):
    model=Scripted([long_draft(),long_draft()])
    with client_for(model) as client:
        state=accept_outline(client,generate(client,configure(client)))
        state=generate(client,state)
        candidate=state['planner']['outline_candidate']
        assert candidate is not None and state['planner']['first_week']['outline_id']!=candidate['id']
        response=request(client,'/outlines/'+candidate['id']+'/accept',state)
        assert response.status_code==200,response.text
        first=response.json()['planner']['first_week']
        assert (first['outline_id'],first['week_start'],first['status'])==(candidate['id'],'2030-01-07','queued')
        state=finish(client)
        assert state['planner']['first_week']['outline_id']==candidate['id'] and state['planner']['first_week']['status'] in ('planned','failed')
        assert model.sent('WeekDraft')[-1]['week_start']=='2030-01-07'


def test_the_operation_view_names_the_kind_of_pending_work():
    from app.planning.state import roadmap_operation_view
    running={'pending':{'id':'a','status':'running','stage':'writing','kind':'week_generate','body':{}},'last_operation':None}
    assert roadmap_operation_view(running,{'account_type':'premium'})=={'id':'a','status':'running','stage':'writing','kind':'week_generate'}
    finished={'pending':None,'last_operation':{'id':'b','status':'succeeded','stage':'complete'}}
    assert roadmap_operation_view(finished,{'account_type':'free'})=={'id':'b','status':'succeeded','stage':'complete'}


def test_explicit_first_week_retry_publishes_using_the_saved_outline():
    bad=week_draft([task('a1','Write too much',200)])
    sources=Sources()
    model=Scripted([long_draft()],weeks=[bad,bad,bad,bad,week_draft([task('a1','Write an endpoint',80)])])
    with client_for(model,sources) as client:
        failed=generate(client,configure(client))
        assert [task['status'] for task in failed['tasks']]==['done','done','done','failed']
        assert failed['tasks'][1]['subtasks']==[{'id':'job:python','label':'Python','status':'done','detail':None,'started_at':None,'finished_at':None,'subtasks':[]}]
        outline_id=failed['planner']['outline_active']['id']
        saved=plan_week(client,failed,'2030-01-07',retry_first_week=True)
        assert saved['operation']['status']=='succeeded',saved['operation']
        assert saved['planner']['first_week']['status']=='planned'
        assert saved['planner']['outline_active']['id']==outline_id
        assert saved['planner']['week_candidate'] is None
        assert [task['status'] for task in saved['tasks']]==['done']*4
    assert len(model.sent('OutlineDraft'))==1 and len(sources.plan_requests)==1


@pytest.mark.parametrize(('stage','detail'), [
    ('correcting','Refining the response…'),
    ('scheduling','Scheduling week 1'),
    ('designing','Writing task steps and outcomes'),
])
def test_first_week_checklist_keeps_the_saved_outline_done(stage,detail):
    row={'planner':{'outline_active':{'id':'outline'},'first_week':{'outline_id':'outline','status':'running'}},
        'pending':{'kind':'week_generate','first_week':True,'status':'running','stage':stage}}
    tasks=generation_tasks(row)
    assert [task['status'] for task in tasks]==['done','done','done','running']
    assert tasks[-1]['detail']==detail


def test_saved_outline_lists_each_week_under_the_planning_step():
    row={'planner':{'outline_active':{'id':'outline','closing_plans':[],'weeks':[{'objective':'Learn Python'},{'objective':'Practise SQL'}]},'first_week':{'outline_id':'outline','status':'running'}},
        'pending':{'kind':'week_generate','first_week':True,'status':'running','stage':'scheduling'}}
    outline=generation_tasks(row)[2]
    assert [(t['label'],t['detail'],t['status']) for t in outline['subtasks']]==[('Week 1','Learn Python','done'),('Week 2','Practise SQL','done')]


def test_first_week_operation_keeps_the_outline_operation_times():
    from app.planning.generator import stamp_generation_times, timed_generation_tasks
    row={'planner':{'outline_active':{'id':'outline'},'first_week':{'outline_id':'outline','status':'running'}},
        'pending':{'id':'week-op','kind':'week_generate','first_week':True,'status':'running','stage':'writing'},
        'task_times':{'id':'outline-op','times':{'check':{'started_at':'2030-01-01T00:00:00+00:00','finished_at':'2030-01-01T00:00:10+00:00'},
            'assess':{'started_at':'2030-01-01T00:00:10+00:00','finished_at':'2030-01-01T00:01:00+00:00'},
            'outline':{'started_at':'2030-01-01T00:01:00+00:00','finished_at':'2030-01-01T00:02:00+00:00'}}}}
    stamp_generation_times(row)
    tasks=timed_generation_tasks(row)
    assert tasks[0]['started_at']=='2030-01-01T00:00:00+00:00'
    assert tasks[2]['finished_at']=='2030-01-01T00:02:00+00:00'
    assert tasks[3]['started_at'] and tasks[3]['finished_at'] is None


def test_new_outline_operation_restarts_the_times():
    from app.planning.generator import stamp_generation_times, timed_generation_tasks
    row={'planner':{},'pending':{'id':'new-op','kind':'outline_generate','status':'running','stage':'checking'},
        'task_times':{'id':'old-op','times':{'check':{'started_at':'2030-01-01T00:00:00+00:00','finished_at':'2030-01-01T00:00:10+00:00'},
            'first_week':{'started_at':'2030-01-01T00:02:00+00:00','finished_at':'2030-01-01T00:05:00+00:00'}}}}
    stamp_generation_times(row)
    tasks=timed_generation_tasks(row)
    assert tasks[0]['started_at']!='2030-01-01T00:00:00+00:00' and tasks[0]['finished_at'] is None
    assert all('started_at' not in task for task in tasks[1:])

def test_a_first_week_replanned_for_a_new_outline_never_spends_a_free_week(monkeypatch):
    store=MemoryStore();sources=Sources('free')
    model=Scripted([long_draft()],weeks=[week_draft([assignment()]),week_draft([task('r1','Write a health check')])])
    with TestClient(create_app(store,sources,model,clock=lambda:NOW)) as client:
        accepted(client)
        row=store.load(OWNER);row['planner']['first_week'].update(status='queued',attempts=0,revision=True);store.cas(OWNER,row['version'],row)
        monkeypatch.setattr('app.planning.weeks.limited_week',lambda *_:True)
        state=finish(client)
        assert state['operation']['status']=='succeeded',state['operation']
        assert state['planner']['first_week']['status']=='planned' and published_week(state,'2030-01-07')['revision']==2
        assert sources.spends==[] and WEEK_TOKEN_SPEND not in sources.writes
