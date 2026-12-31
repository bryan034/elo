from tests.api_views import saved_research,goal_content
"""One live goal, automatic snapshots, real LangGraph/MongoDB and fake APIs."""
import asyncio
import json
import os
import time
from datetime import timedelta
from types import SimpleNamespace
from uuid import uuid4
import httpx
import pytest
from bson import ObjectId
from fastapi.testclient import TestClient
from pymongo import MongoClient
from app.main import create_app
from app.ai.errors import AIError
from app.repositories.goals import GoalError,now
from app.domain.sub_skill_fill import attempt_key, MAX_FAILURES
from app.schemas.analysis import Generation,ResearchSource
from app.schemas.jd import JDExtraction,JDReply
from app.schemas.research import SourcedTopics
OWNER='11111111-1111-4111-8111-111111111111';OTHER='22222222-2222-4222-8222-222222222222'
BASE='/api/v1/career/workspace'
TEXT='A technical interview includes SQL exercise and joins.'

def headers(key=None,other=False):return {'Authorization':'Bearer '+('other' if other else 'owner'),'Idempotency-Key':key or str(uuid4())}
class AI:
    settings=SimpleNamespace(enabled=True,provider='compatible')
    def __init__(self):self.calls=[];self.fail=False;self.quota=False
    async def generate(self,request,operation,**kwargs):
        self.calls.append(request)
        if self.fail:raise AIError('invalid_output',True)
        if request.stage=='jd_scope':
            from app.ai.jd_scope import JobIdentity
            output=JobIdentity(is_job_description=True,evidence=[request.source_text[:200]])
        elif request.stage=='jd_extraction':
            role='Second Analyst' if 'Second' in request.source_text else 'Data Analyst'
            output=JDExtraction(role=role,field='Data',company=None,summary='Interpret data for decisions.',skills=[{'name':'SQL','category':'Technical','priority':'required','origin':'employer','evidence':'SQL is required.'}])
        elif request.stage=='interview_synthesis':
            if self.quota:self.quota=False;raise AIError('rate_limited',True,limit_scope='provider',retry_after=1)
            output=SourcedTopics(topics=[{'name':'SQL','category':'Technical','interview_stage':'technical interview','assessment_type':'SQL exercise','source_ids':[request.sources[0].source_id],'quotes':[TEXT]}])
        elif request.stage=='focused_answer':
            from app.ai.qa_contracts import FocusedAnswer
            context=json.loads(request.context)
            assert context['facts'] and 'interview_research' not in context
            output=FocusedAnswer(reply='Practise SQL joins for the reported technical interview.',references=[f['ref'] for f in context['facts']])
        elif request.stage=='question_route':
            from app.ai.qa_contracts import QuestionRoute
            output=QuestionRoute(topic='skills',terms=['SQL'])
        elif request.stage=='goal_edit':
            from app.ai.goal_edit_contracts import GoalEditDecision
            output=GoalEditDecision(status='ready',reply='Added Python to your goal.',intent='Add Python',changes=[
                {'collection':'skills','action':'add','reference':'new1','field':'name','value':'Python'},
                {'collection':'skills','action':'add','reference':'new1','field':'category','value':'Technical'}])
        elif request.stage=='workspace_chat':
            context=json.loads(request.context)
            assert context['career_goal']['skills']
            output=JDReply(reply='Practise SQL joins for the reported technical interview.',proposed_skills=None)
        else:
            output=JDExtraction(role='Data Analyst',field='Data',company=None,skills=[{'name':'SQL','category':'Technical','priority':'suggested','origin':'generated_guidance'}])
        if kwargs.get('validate_output'):kwargs['validate_output'](output)
        return SimpleNamespace(data=output,generation=Generation(provider='fixture',model='fixture',prompt_version='test',generated_at=now()))
class Sources:
    provider='openai';configured=False;cache_policy='synthetic-web'
    def __init__(self):self.calls=[];self.block=False;self.empty=False
    async def collect(self,context,round=0):
        self.calls.append((context,'web',round))
        if self.block:raise TimeoutError()
        if self.empty:return []
        return [ResearchSource(source_id='web-1',platform='other',url='https://example.test/web',evidence=TEXT,reliability='unverified')]
@pytest.fixture
def flow(request):
    uri=os.getenv('MONGODB_TEST_URI')
    if not uri:pytest.skip('Requires disposable MongoDB')
    mongo=MongoClient(uri,serverSelectionTimeoutMS=3000);db=mongo['elo_workspace_test_'+uuid4().hex];ai=AI();sources=Sources()
    plan=getattr(request,'param','premium')
    def profile(req):
        if not req.url.path.endswith('/session'):return httpx.Response(200,json={'onboarding_complete':True})
        session={'id':OTHER if req.headers.get('Authorization')=='Bearer other' else OWNER,'email_verified':True}
        if plan is not None:session['account_type']=plan
        return httpx.Response(200,json=session)
    try:
        with TestClient(create_app(database=db,ai=ai,research_client=sources,profile_client=httpx.AsyncClient(base_url='http://profile.test',transport=httpx.MockTransport(profile)))) as client:
            yield client,db,ai,sources
    finally:mongo.drop_database(db.name);mongo.close()
def ingest(flow,text='SQL is required.',key=None):return flow[0].post(BASE+'/jd',headers=headers(key),json={'text':text})


@pytest.mark.parametrize('uppercase', [False, True])
def test_replacement_survives_delayed_delete_cleanup_and_replay(flow, monkeypatch, uppercase):
    client, db, _, _ = flow
    original = ingest(flow).json()['current']
    store = client.app.state.workspace_store.goals
    finish = store.finish_delete
    replacements = []

    def replace_before_cleanup(owner, goal_id):
        monkeypatch.setattr(store, 'finish_delete', finish)
        response = ingest(flow, 'Second job: SQL is required.')
        assert response.status_code == 202, response.text
        replacements.append(response.json()['current']['goal'])
        return finish(owner, goal_id)

    monkeypatch.setattr(store, 'finish_delete', replace_before_cleanup)
    goal_id = original['goal']['_id']
    db.sub_skill_fills.insert_one({'_id': goal_id, 'owner': OWNER})
    request = (OWNER, str(uuid4()), goal_id.upper() if uppercase else goal_id, original['selection_version'])
    deleted = store.delete_current(*request)
    replacement, = replacements
    assert deleted['goal'] and deleted['goal'].id == replacement['_id']
    assert replacement['_id'] != original['goal']['_id']
    assert store.delete_current(OWNER, request[1], goal_id, request[3])['goal'].id == replacement['_id']
    assert db.sub_skill_fills.find_one({'_id': goal_id}) is None
    assert db.career_goals.count_documents({'user_id': OWNER, 'record_type': 'goal'}) == 1


@pytest.mark.parametrize('flow',[None,'free','premium'],indirect=True)
def test_account_plan_allows_a_first_goal_and_replay(flow,request):
    client,_,_,_=flow
    calls=[]
    upstream=client.app.state.profile_client
    original=upstream.get
    async def record(path,**kwargs):
        calls.append(path)
        return await original(path,**kwargs)
    upstream.get=record
    key=str(uuid4())
    first=ingest(flow,key=key)
    assert first.status_code==202,first.text
    assert calls.count('/api/v1/profile/auth/session')==1
    first_id=first.json()['current']['goal']['_id']
    replay=ingest(flow,key=key)
    assert replay.status_code==202 and replay.json()['current']['goal']['_id']==first_id
    replacement=client.post(BASE+'/jd',headers={**headers(),'Prefer':'respond-async'},json={'text':'Second job: SQL is required.'})
    if request.node.callspec.params['flow']=='premium':
        assert replacement.status_code==202,replacement.text
        operation=BASE+'/operations/'+replacement.json()['operation_id']
        for _ in range(100):
            response=client.get(operation,headers=headers())
            assert response.status_code==200,response.text
            result=response.json()
            if result['status']=='succeeded':break
            time.sleep(.02)
        else:
            pytest.fail('Goal replacement did not complete')
        replaced=result['result']['current']['goal']
        assert replaced['_id']==first_id and replaced['target_revision']==2 and replaced['changes'][-1]['source']=='jd'
        return
    assert replacement.status_code==429 and replacement.json()['code']=='career_monthly_allowance'
    assert client.get(BASE,headers=headers()).json()['current']['goal']['_id']==first_id


def test_workspace_read_during_goal_replacement_preserves_session_and_replay(flow,monkeypatch):
    client,db,ai,_=flow
    first=ingest(flow).json()
    store=client.app.state.workspace_store
    reads=[]
    def read_after_save(owner):
        reads.append(store.row(owner)['version'])
    monkeypatch.setattr(store.goals,'after_save',read_after_save)
    key=str(uuid4())
    text='Second job: SQL is required.'
    response=ingest(flow,text,key)
    assert response.status_code==202,response.text
    saved=response.json()
    assert reads==[first['current']['selection_version']]
    assert saved['session_id']!=first['session_id']
    assert saved['current']['goal']['target_revision']==2
    replay=ingest(flow,text,key)
    assert replay.status_code==202,replay.text
    assert replay.json()['session_id']==saved['session_id']
    assert len([call for call in ai.calls if call.stage=='jd_extraction'])==2
    state=db.career_state.find_one({'_id':OWNER})
    assert 'incoming' not in state
    assert [item['key'] for item in state['workspace_inputs']].count(key)==1


@pytest.mark.parametrize('release',[False,True])
def test_workspace_read_repairs_revision_after_input_lease_ends(flow,release):
    client,db,_,_=flow
    ingest(flow)
    first=wait(flow)
    store=client.app.state.workspace_store
    key=str(uuid4())
    assert store.claim_input(OWNER,key,'digest','premium')
    db.career_goals.update_one({'_id':ObjectId(first['current']['goal']['_id'])},{'$inc':{'version':1}})
    assert store.row(OWNER)['workspace']['revision']==first['revision']
    with pytest.raises(GoalError) as stale:
        store.check(OWNER,first['session_id'],first['revision'])
    assert stale.value.status==409
    for path in (BASE,BASE+'/progress'):
        assert client.get(path,headers=headers()).status_code==409
    if release:
        store.release_input(OWNER,key)
    else:
        db.career_state.update_one({'_id':OWNER},{'$set':{'incoming.until':now()-timedelta(seconds=1)}})
    repaired=store.row(OWNER)
    assert repaired['workspace']['revision']==first['revision']+1
    assert repaired['version']==first['current']['selection_version']+1
    assert client.get(BASE,headers=headers()).status_code==200


@pytest.mark.parametrize('path,kwargs',[
    ('/workspace/direction',{'json':{'expected_version':1,'index':0}}),
    ('/imports/url',{'json':{'url':'https://example.test/job'}}),
    ('/imports/document',{'files':{'file':('job.txt',b'SQL is required.','text/plain')}}),
    ('/explorations/cv/document',{'files':{'file':('cv.txt',b'Synthetic CV.','text/plain')}}),
    ('/explorations',{'json':{'consent':True}}),
])
@pytest.mark.parametrize('flow',['free'],indirect=True)
def test_free_plan_blocks_replacement_entry_points(flow,path,kwargs):
    assert ingest(flow).status_code==202
    response=flow[0].post('/api/v1/career'+path,headers=headers(),**kwargs)
    assert response.status_code==429 and response.json()['code']=='career_monthly_allowance',response.text


def wait(flow,phase='ready'):
    for _ in range(180):
        value=flow[0].get(BASE,headers=headers()).json()
        if value['phase']==phase:return value
        time.sleep(.03)
    pytest.fail('Workflow did not reach '+phase+': '+str(value))


def test_jd_graph_autosaves_current_goal_and_gates_chat_on_both_inputs(flow):
    client,db,ai,sources=flow;key=str(uuid4());response=ingest(flow,key=key)
    assert response.status_code==202,response.text
    initial=response.json();assert initial['current']['goal']['skills'][0]['name']=='SQL'
    current=wait(flow);assert saved_research(flow,current)['skills'][0]['assessment_type']=='SQL exercise'
    assert {v[1] for v in sources.calls}=={'web'}
    answer=client.post(BASE+'/messages',headers=headers(),json={'session_id':current['session_id'],'expected_version':current['revision'],'message':'What should I practise?'})
    assert answer.status_code==200,answer.text
    assert ingest(flow,key=key).json()['session_id']==current['session_id']
    assert len([r for r in ai.calls if r.stage=='jd_extraction'])==1
    assert db.career_checkpoints.count_documents({})>0
    raw=str(list(db.career_checkpoints.find({})))+str(list(db.career_checkpoint_writes.find({})))
    assert 'SQL is required.' not in raw and 'What should I practise?' not in raw
    assert client.get(BASE,headers=headers(other=True)).json()['session_id'] is None
    assert client.post(BASE+'/messages',headers=headers(other=True),json={'session_id':current['session_id'],'expected_version':1,'message':'Hi'}).status_code==409


def test_edit_is_current_without_confirmation_and_new_jd_replaces_the_session(flow):
    client,db,ai,sources=flow;ingest(flow);first=wait(flow);content=goal_content(first['current']['goal']);content['summary']='Updated role interpretation.'
    saved=client.patch(BASE+'/review',headers=headers(),json={'session_id':first['session_id'],'expected_version':first['revision'],'content':content})
    assert saved.status_code==200,saved.text
    second=wait(flow);assert second['current']['goal']['summary']=='Updated role interpretation.'
    assert second['session_id']==first['session_id'] and second['revision']>first['revision']
    assert second['research_id']==first['research_id']
    content=goal_content(second['current']['goal']);content['location']='London'
    moved=client.patch(BASE+'/review',headers=headers(),json={'session_id':second['session_id'],'expected_version':second['revision'],'content':content})
    assert moved.status_code==200,moved.text
    updated=wait(flow)
    assert updated['research_id']!=second['research_id']
    assert sources.calls[-1][0].location=='London'
    assert ingest(flow,'Second role. SQL is required.').status_code==202
    replaced=wait(flow);assert replaced['session_id']!=first['session_id'] and replaced['current']['goal']['role']=='Second Analyst'
    stale=client.post(BASE+'/messages',headers=headers(),json={'session_id':first['session_id'],'expected_version':first['revision'],'message':'Old session'})
    assert stale.status_code==409
    active=client.get('/api/v1/career/goals/current',headers=headers()).json()
    assert active['goal']['_id']==replaced['current']['goal']['_id']


def test_stale_review_edit_and_lost_success_retry_cannot_replace_new_goal(flow):
    client,db,ai,sources=flow;ingest(flow);first=wait(flow);key=headers()
    body={'session_id':first['session_id'],'expected_version':first['revision'],'content':goal_content(first['current']['goal'])}
    body['content']['summary']='Saved exactly once.'
    saved=client.patch(BASE+'/review',headers=key,json=body);assert saved.status_code==200
    assert client.patch(BASE+'/review',headers=key,json=body).json()['revision']==saved.json()['revision']
    ingest(flow,'Second role, SQL required');second=wait(flow)
    assert client.patch(BASE+'/review',headers=headers(),json=body).status_code==409
    assert client.get(BASE,headers=headers()).json()['session_id']==second['session_id']


@pytest.mark.parametrize('flow',['free'],indirect=True)
def test_refinements_edit_the_one_goal_in_place_and_log_each_change(flow):
    client,db,_,_=flow;ingest(flow);first=wait(flow);goal=first['current']['goal']
    content=goal_content(goal);content['skills'].append({**content['skills'][0],'name':'Python','item_id':None,'skill_id':None,'evidence':'Python is preferred.','priority':'preferred','priority_evidence':'Python is preferred.'})
    saved=client.patch(BASE+'/review',headers=headers(),json={'session_id':first['session_id'],'expected_version':first['revision'],'content':content})
    assert saved.status_code==200,saved.text
    refined=saved.json()['current']['goal']
    assert refined['_id']==goal['_id'] and refined['target_revision']==goal['target_revision']==1
    assert [(s['name'],s['version']) for s in refined['skills']]==[('SQL',1),('Python',1)]
    change=refined['changes'][-1]
    assert (change['kind'],change['source'],change['version'])==('refinement','review',refined['version'])
    assert [(s['name'],s['change']) for s in change['skills']]==[('Python','added')]
    content=goal_content(refined);content['skills'][0]['required_experience_months']=24
    edited=client.patch(BASE+'/review',headers=headers(),json={'session_id':first['session_id'],'expected_version':refined['version'],'content':content}).json()['current']['goal']
    assert [(s['name'],s['version']) for s in edited['skills']]==[('SQL',2),('Python',1)]
    assert edited['changes'][-1]['skills']==[{'item_id':edited['skills'][0]['item_id'],'name':'SQL','change':'edited','fields':['required_experience_months'],'from_version':1,'to_version':2}]
    assert db.career_goals.count_documents({'user_id':OWNER,'record_type':'goal'})==1
    assert db.career_goals.count_documents({'user_id':OWNER})==1
    content=goal_content(edited);content['role']='Product Manager'
    blocked=client.patch(BASE+'/review',headers=headers(),json={'session_id':first['session_id'],'expected_version':edited['version'],'content':content,'acknowledge_context':True})
    assert blocked.status_code==429 and blocked.json()['code']=='career_monthly_allowance'


@pytest.mark.parametrize('flow',['premium'],indirect=True)
def test_a_new_job_description_replaces_the_target_inside_the_same_goal(flow):
    client,db,_,_=flow;ingest(flow);first=wait(flow)['current']['goal']
    assert ingest(flow,'Second role. SQL is required.').status_code==202
    second=wait(flow)['current']['goal']
    assert second['_id']==first['_id'] and second['target_revision']==2 and second['version']==first['version']+1
    assert (second['changes'][-1]['kind'],second['changes'][-1]['source'])==('new_target','jd') and 'role' in second['changes'][-1]['fields']
    assert db.career_goals.count_documents({'user_id':OWNER})==1


def test_progress_tracks_missing_breakdowns_without_loading_the_full_goal(flow, monkeypatch):
    client, db, *_ = flow
    assert ingest(flow).status_code == 202
    workspace = wait(flow)
    repo = client.app.state.workspace_store
    goal = repo.goals.stored(OWNER)
    key = attempt_key(goal.skills[0])
    db.sub_skill_fills.insert_one({'_id': goal.id, 'owner': OWNER, 'attempts': {
        key: {'state': 'failed', 'failures': MAX_FAILURES}}})
    monkeypatch.setattr(repo.goals, 'current', lambda *_: pytest.fail('Progress loaded the full goal'))
    progress = client.get(BASE + '/progress', headers=headers()).json()
    assert progress['tasks'] == workspace['tasks']
    assert progress['selection_version'] == workspace['current']['selection_version']
    assert progress['unretrieved'] == [{'title': 'Skills breakdown', 'items': ['SQL']}]
    db.career_goals.update_one({'user_id': OWNER, 'record_type': 'goal'}, {'$set': {
        'skills.0.sub_skills': [{'item_id': 'sub-1', 'name': 'Joins', 'importance': 'essential'}]}})
    assert client.get(BASE + '/progress', headers=headers()).json()['unretrieved'] == []
    assert client.get(BASE + '/progress', headers=headers(other=True)).json()['goal_id'] is None
