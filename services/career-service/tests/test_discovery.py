from app.schemas.jd import JDExtraction
"""Synthetic end-to-end discovery: real Mongo/graphs, no CV/provider/network calls."""
import asyncio
import json
import os
import time
from types import SimpleNamespace
from uuid import uuid4
import httpx
import pytest
from fastapi.testclient import TestClient
from pymongo import MongoClient
from bson import ObjectId
from app.main import create_app
from app.ai.errors import AIError
from app.schemas.discovery import Scope,Decision,Directions,Suggestion,Plan,Listings,MarketSummary,Listing,Requirement,RecommendedSkill,ConversationMemory,SourceAssessment,SourceAssessments,DiscoveryUnderstanding,DiscoveryAnswer
from app.schemas.analysis import Generation,CareerGoal
from app.schemas.discovery import DiscoverySource as ResearchSource
from app.repositories.goals import now,GoalStore
from app.workflows.discovery import aggregate,validated_listings
from app.domain.discovery_readiness import REQUIRED_FIELDS

OWNER='11111111-1111-4111-8111-111111111111'
BASE='/api/v1/career/discoveries'
def headers(other=False,key=None):return {'Authorization':'Bearer '+('other' if other else 'owner'),'Idempotency-Key':key or str(uuid4())}
SCOPE=Scope(field='Software Engineering',area='Software Engineering',career_stage='entry_level',location='Singapore')
PROFILE='Research context: starting my career; Singapore; I enjoy building software; focus on engineering; other interests: music; no activities to avoid; no work constraints; I am clear about this direction.'
UNSURE_PROFILE=PROFILE.replace('starting my career','unsure about career stage').replace('Singapore','unsure about location')

def complete_understanding(profile=PROFILE):
    values={'field':'Software Engineering','role_family_or_work':'building software','interest':'building software',
        'career_stage':'entry_level','location':'Singapore','other_interests':'music',
        'avoided_activities':'none','work_preferences':'none','skill_ambiguity':'resolved'}
    result=DiscoveryUnderstanding(**{key:DiscoveryAnswer(status='known',value=value,evidence=profile) for key,value in values.items()})
    if profile==UNSURE_PROFILE:
        for key in ('career_stage','location'):setattr(result,key,DiscoveryAnswer(status='unsure',evidence=profile))
    return result


AREAS=('Software Engineering','Backend Engineering','Data Engineering','Platform Engineering','Mobile Engineering','Security Engineering','Frontend Engineering')


class AI:
    settings=SimpleNamespace(enabled=True,model='synthetic')
    def __init__(self):self.calls=[];self.contexts=[];self.quota_at=None;self.empty=False;self.fail=False;self.question=False;self.hook=None;self.result_override=None
    async def generate(self,request,operation,**kwargs):
        self.calls.append(request.stage);data=json.loads(request.context);self.contexts.append((request,data))
        if self.hook:await self.hook(request,data)
        if self.fail:raise AIError('invalid_output')
        if request.stage=='discovery_turn':
            raw_message=request.conversation[-1].content
            message=raw_message.split('\nResearch context:',1)[0]
            understanding=DiscoveryUnderstanding.model_validate(data.get('understanding',{}))
            if '\nResearch context:' in raw_message:understanding=complete_understanding(raw_message.split('\n',1)[1])
            scope=SCOPE.model_copy(update={'area':'Backend Engineering','specificity':'specialisation'}) if 'Backend' in message else SCOPE
            previous=data.get('previous') or {}
            memory=ConversationMemory.model_validate(data.get('memory',{}))
            if 'problem solving' in message:memory.interests=['problem solving']
            if 'customer-facing' in message:memory.preferences=['Avoid customer-facing work']
            if message.startswith('Question:'):action='ANSWER'
            elif message.startswith(('Remove ','Add ')):action='REFINE_SKILLS'
            else:action='START_RESEARCH'
            if message=='Unsure':scope=None;action='ASK_CLARIFICATION'
            if message=='Broad direction':scope=Scope(field='Software Engineering',area='Software Engineering')
            result=Decision(action=action,scope=scope,question='What kind of work interests you?' if scope is None else None,
                reply='Let’s explore your career direction.',understanding=understanding,memory=memory,recommendations=[],
                excluded_skills=[message.removeprefix('Remove ')] if message.startswith('Remove ') else previous.get('excluded_skills',[]),
                requested_skills=[message.removeprefix('Add ')] if message.startswith('Add ') else previous.get('requested_skills',[]))
        elif request.stage=='discovery_directions':
            excluded={area.casefold() for area in data['excluded_areas']}
            result=Directions(directions=[Suggestion(area=area,explanation='It builds on your interest in software.',
                typical_work='Designing and building services.',difference='It focuses on a different layer of the system.')
                for area in AREAS if area.casefold() not in excluded][:3])
        elif request.stage=='discovery_plan':result=Plan(related_roles=['Software Engineer','Backend Engineer'],queries=['graduate software jobs','graduate backend jobs'])
        elif request.stage=='discovery_assess':
            result=SourceAssessments(sources=[SourceAssessment(ref=i,relevant=True,score=3,quote='Software Engineer') for i,source in enumerate(data['sources'])])
        elif request.stage=='discovery_extract':
            count=self.calls.count('discovery_extract')
            if count==self.quota_at:raise AIError('rate_limited',limit_scope='user',retry_after=1,provider='compatible')
            result=Listings(listings=[] if self.empty else [Listing(ref=i,job_title='Software Engineer',location='Singapore',career_stage='entry_level',relevant=True,requirements=[Requirement(kind='skill',name='SQL',quote='SQL is required.'),Requirement(kind='skill',name='Python',quote='Python preferred.',preferred=True),Requirement(kind='responsibility',name='Build APIs',quote='Build APIs.')]) for i,s in enumerate(data['sources'])])
        elif request.stage=='discovery_summary':
            result=MarketSummary(responsibility_refs=[0] if data['responsibilities'] else [],skills=[RecommendedSkill(
                name=skill['name'],skill_refs=[i],requirement_type='core' if skill['name']=='SQL' else 'optional',
                relevance='Useful for working with application data.',learning_priority='high' if skill['name']=='SQL' else 'low')
                for i,skill in enumerate(data['skills']) if skill['name'] not in data.get('excluded_skills',[])]+[RecommendedSkill(
                    name=name,skill_refs=[],requirement_type='optional',relevance='An addition requested by the user.',learning_priority='low')
                    for name in data.get('requested_skills',[])])
        else:raise AssertionError(request.stage)
        if request.stage=='discovery_extract' and self.question:result.question='Would you prefer building APIs or analysing data?';result.question_refs=[0]
        if self.result_override:result=self.result_override(request,result)
        if kwargs.get('validate_output'):kwargs['validate_output'](result)
        return SimpleNamespace(data=result,generation=Generation(provider='synthetic',model='synthetic',prompt_version='test',generated_at=now()))

class Sources:
    configured=True;provider='openai';cache_policy='synthetic-discovery'
    def __init__(self):self.calls=[];self.grounding=[];self.empty=False;self.fail=False
    async def collect_query(self,context,query):
        self.grounding.append((context.location,query))
        return [ResearchSource(source_id='grounding',platform='employer',url='https://example.test/grounding',title='Employer · Software Engineer',
            evidence='Software Engineer roles in '+context.location+'.',reliability='official',retrieved_at=now())]
    async def collect_discovery_query(self,context,query):
        self.calls.append(query)
        if self.fail:raise TimeoutError()
        if self.empty:return []
        start=0 if len(self.calls)%2 else 5
        return [ResearchSource(source_id=f'job-{i}',platform='employer',url=f'https://example.test/jobs/{i}',company=f'Employer {i}',title=f'Employer {i} · Software Engineer',
            evidence=f'Employer {i} Software Engineer Singapore. SQL is required. Python preferred. Build APIs.',reliability='official',retrieved_at=now()) for i in range(start,start+5)]

@pytest.fixture
def flow(request):
    uri=os.getenv('MONGODB_TEST_URI')
    if not uri:pytest.skip('Requires disposable MongoDB')
    mongo=MongoClient(uri,serverSelectionTimeoutMS=3000);db=mongo['elo_discovery_test_'+uuid4().hex]
    ai=AI();sources=Sources()
    plan=getattr(request,'param','premium')
    marker=request.node.get_closest_marker('occupation');occupation=marker.args[0] if marker else 'national_service'
    def profile(request):return httpx.Response(200,json={'id':'22222222-2222-4222-8222-222222222222' if request.headers.get('authorization')=='Bearer other' else OWNER,'email_verified':True,'account_type':plan} if request.url.path.endswith('/session') else {'onboarding_complete':True,'occupational_status':occupation})
    upstream=httpx.AsyncClient(base_url='http://profile.test',transport=httpx.MockTransport(profile))
    try:
        with TestClient(create_app(database=db,ai=ai,context_ai=ai,research_client=sources,profile_client=upstream)) as client:yield client,db,ai,sources
    finally:mongo.drop_database(db.name);mongo.close()

def start(flow,message='I want to stay broad in software engineering',profile=PROFILE,choose=True):
    """Send the opening message and, once three directions are suggested, choose the one the message names."""
    if profile:message+='\n'+profile
    client=flow[0];row=client.post(BASE,headers=headers(),json={'consent':True}).json()['session']
    response=client.post(f"{BASE}/{row['id']}/messages",headers=headers(),json={'expected_version':row['version'],'message':message})
    assert response.status_code==200,response.text
    row=response.json()['session']
    if choose and row['stage']=='awaiting_direction':
        row=confirm(flow,row,'Backend Engineering' if 'Backend' in message else 'Software Engineering')
    return row

def confirm(flow,row,area,key=None):
    response=flow[0].post(f"{BASE}/{row['id']}/directions/confirm",headers=headers(key=key),json={'expected_version':row['version'],'area':area})
    assert response.status_code==202,response.text
    return response.json()['session']

def current(flow):
    return flow[0].get(BASE+'/current',headers=headers()).json()['session']


@pytest.mark.parametrize('flow',['free'],indirect=True)
def test_free_discovery_can_save_its_first_goal_and_reopen_its_start_request(flow):
    client=flow[0]
    key=str(uuid4())
    response=client.post(BASE,headers=headers(key=key),json={'consent':True})
    row=response.json()['session']
    message=client.post(f"{BASE}/{row['id']}/messages",headers=headers(),
        json={'expected_version':row['version'],'message':'I want to stay broad in software engineering\n'+PROFILE})
    assert message.status_code==200,message.text
    saved=wait(flow,confirm(flow,message.json()['session'],'Software Engineering'))
    assert saved['stage']=='career_goal_updated'
    replay=client.post(BASE,headers=headers(key=key),json={'consent':True})
    assert replay.status_code==200 and replay.json()['session']['id']==row['id']
    replacement=client.post(f"{BASE}/{row['id']}/directions/confirm",headers=headers(),
        json={'expected_version':saved['version'],'area':'Backend Engineering'})
    assert replacement.status_code==429 and replacement.json()['code']=='career_monthly_allowance'
    assert current(flow)['version']==saved['version']

def wait(flow,row,status='review'):
    for _ in range(200):
        response=flow[0].get(f"{BASE}/{row['id']}",headers=headers());assert response.status_code==200,response.text
        value=response.json()['session']
        if value['status']==status:return value
        if value['status']=='failed' and status!='failed':pytest.fail(str(value))
        time.sleep(.025)
    pytest.fail(str(value))

@pytest.mark.parametrize('message',['Software Engineering','I want Backend Engineering','Keep it broad: Software Engineering','I changed my mind: Backend Engineering'])
def test_choosing_a_suggested_direction_researches_and_saves_current_goal(flow,message):
    suggested=start(flow,message,choose=False)
    assert suggested['status']=='conversation' and suggested['stage']=='awaiting_direction'
    assert suggested['decision']['action']=='SUGGEST_ROLES' and flow[3].calls==[]
    assert [item['area'] for item in suggested['directions']]==list(AREAS[:3])
    row=confirm(flow,suggested,'Backend Engineering' if 'Backend' in message else 'Software Engineering')
    assert row['status']=='researching' and row['decision']['action']=='CONFIRM_AREA'
    assert row['selected_direction']==row['scope']['area']
    assert row['messages'][-1]['content'].startswith('Researching '+row['scope']['area']+' in Singapore.')
    row=wait(flow,row)
    assert flow[3].calls
    assert flow[0].get(f"{BASE}/{row['id']}",headers=headers(other=True)).status_code==404
    assert flow[0].get('/api/v1/career/goals/current',headers=headers()).json()['goal']['_id']==row['review']['current']['goal']['_id']


def test_unclear_interests_ask_one_question_without_research(flow):
    row=start(flow,'Unsure')
    assert row['status']=='conversation' and row['decision']['reply']
    assert not flow[3].calls


def test_another_direction_replaces_the_goal_automatically_and_keeps_evidence_snapshots(flow):
    row=start(flow);row=wait(flow,row);review=row['review'];calls=len(flow[3].calls)
    latest=wait(flow,confirm(flow,row,'Data Engineering'))
    assert latest['stage']=='career_goal_updated' and latest['selected_direction']=='Data Engineering'
    goal=flow[0].get('/api/v1/career/goals/current',headers=headers()).json()['goal']
    assert len(flow[3].calls)>calls and latest['review']['current']['goal']['_id']==review['current']['goal']['_id']==goal['_id']
    assert goal['target_revision']==2 and goal['changes'][-1]['kind']=='new_target' and goal['changes'][-1]['source']=='discovery'
    assert flow[1].career_goals.count_documents({'record_type':'goal'})==1
    assert flow[1].research_contexts.count_documents({'kind':'career_discovery_evidence'})==2
    assert flow[0].get('/api/v1/career/goals/current',headers=headers()).json()['goal']['_id']==latest['review']['current']['goal']['_id']
    assert len([m for m in latest['messages'] if '## Your career direction' in m['content']])==2


def send(flow,row,message,key=None):
    response=flow[0].post(f"{BASE}/{row['id']}/messages",headers=headers(key=key),json={'expected_version':row['version'],'message':message})
    assert response.status_code==200,response.text
    return response.json()['session']


def test_duplicate_message_replay_does_not_duplicate_transcript_or_research(flow):
    row=wait(flow,start(flow));version=row['version'];key=str(uuid4())
    updated=send(flow,row,'Question: What is SQL?',key)
    replay=send(flow,{**updated,'version':version},'Question: What is SQL?',key)
    assert replay['messages']==updated['messages'] and flow[2].calls.count('discovery_turn')==2
    response=flow[0].post(f"{BASE}/{row['id']}/messages",headers=headers(key=key),json={'expected_version':version,'message':'Different payload'})
    assert response.status_code==409


def test_discovery_openapi_models_match_application():
    from pathlib import Path
    saved=json.loads((Path(__file__).resolve().parents[3]/'contracts/api/career.yaml').read_text())
    current=create_app().openapi()
    for name in ('Decision','DiscoveryAnswer','DiscoveryUnderstanding','DiscoveryView','DiscoverySession','ConversationMemory','ChatMessage','MarketSummary','RecommendedSkill',
                 'Scope','Suggestion','LocationCoverage','ConfirmDirection','MoreDirections','RestartDiscovery'):
        assert saved['components']['schemas'][name]==current['components']['schemas'][name]


def restart(flow,body=None,key=None):
    goal=flow[0].get('/api/v1/career/goals/current',headers=headers()).json()
    body=body or {'confirmed':True,'goal_id':goal['goal']['_id'] if goal['goal'] else None,'expected_selection_version':goal['selection_version']}
    return flow[0].post(BASE+'/restart',headers=headers(key=key),json=body)


@pytest.mark.parametrize('legacy', [True, False])
def test_restart_removes_saved_discovery_turns_and_rejects_delayed_copies(flow, legacy):
    http, db = flow[:2]
    previous = wait(flow, start(flow, 'I enjoy problem solving'))
    message = next(m for m in previous['messages'] if m['role'] == 'user')
    record = {'kind': 'discovery', 'title': 'Career discovery',
              'messages': [{'role': 'user', 'content': message['content']}]}
    if not legacy:
        record['subject'] = previous['id']
    pip = '/api/v1/career/pip'
    saved = http.put(pip + '/records', headers=headers(), json=record)
    assert saved.status_code == 200
    chat_id = saved.json()['id']
    chat = pip + '/chats/' + chat_id
    assert http.get(chat, headers=headers(other=True)).status_code == 404
    assert http.delete(chat, headers=headers(other=True)).status_code == 404
    assert http.get(chat, headers=headers()).json()['messages'][0]['content'] == message['content']
    assert restart(flow).status_code == 200
    assert not db.career_pip_chats.find_one({'_id': chat_id})
    assert http.get(BASE + '/' + previous['id'], headers=headers()).status_code == 404
    assert http.get(chat, headers=headers()).status_code == 404
    assert http.get(pip + '/chats', headers=headers()).json()['chats'] == []
    assert http.put(pip + '/records', headers=headers(), json=record).status_code == 404
    assert not db.career_pip_chats.find_one({'_id': chat_id})


def test_restart_deletes_the_chat_and_goal_then_opens_an_isolated_empty_chat(flow):
    from app.domain.discovery_conversation import INTRODUCTION
    previous=wait(flow,start(flow,'I enjoy problem solving'))
    goal=flow[0].get('/api/v1/career/goals/current',headers=headers()).json()
    calls=list(flow[2].calls);searches=list(flow[3].calls);key=str(uuid4())
    response=restart(flow,key=key)
    assert response.status_code==200,response.text
    fresh=response.json()['session']
    assert fresh['id']!=previous['id'] and fresh['version']==1 and fresh['messages']==[]
    assert response.json()['introduction']==INTRODUCTION
    assert fresh['decision'] is None and fresh['scope'] is None and fresh['review'] is None and fresh['directions']==[]
    assert flow[0].get(f"{BASE}/{previous['id']}",headers=headers()).status_code==404
    assert flow[1].career_checkpoints.count_documents({'thread_id':{'$regex':'^discovery(-conversation)?:'+previous['id']}})==0
    after=flow[0].get('/api/v1/career/goals/current',headers=headers()).json()
    assert after['goal'] is None and after['selection_version']==goal['selection_version']+1
    assert current(flow)['id']==fresh['id']
    replay=flow[0].post(BASE+'/restart',headers=headers(key=key),json={'confirmed':True,'goal_id':goal['goal']['_id'],'expected_selection_version':goal['selection_version']})
    assert replay.status_code==200 and replay.json()['session']['id']==fresh['id']
    reused=flow[0].post(BASE+'/restart',headers=headers(key=key),json={'confirmed':True,'goal_id':None,'expected_selection_version':None})
    assert reused.status_code==409
    assert flow[2].calls==calls and flow[3].calls==searches
    fresh=wait(flow,start(flow,'Backend Engineering'))
    request,context=[v for v in flow[2].contexts if v[0].stage=='discovery_turn'][-1]
    assert context['previous']=={} and context['memory']=={} and context['facts']==[]
    assert all('problem solving' not in message.content for message in request.conversation)


def replacement_provider(flow, *, fail_quota_once=False):
    original=flow[3].collect_discovery_query
    quota=False
    async def collect(context,query):
        nonlocal quota
        if 'alternative employers' not in query:return await original(context,query)
        flow[3].calls.append(query)
        if fail_quota_once and not quota:
            from app.clients.search_sources import SourceRateLimit
            quota=True
            raise SourceRateLimit(1,'openai')
        return [ResearchSource(source_id=f'replacement-{i}',platform='employer',
            url=f'https://example.test/jobs/{i}',company=f'Employer {i}',
            title=f'Employer {i} · Software Engineer',
            evidence=f'Employer {i} Software Engineer Singapore. SQL is required. Python preferred. Build APIs.')
            for i in range(10,15)]
    flow[3].collect_discovery_query=collect


def test_current_restores_private_transcript_from_database_in_another_app_instance(flow):
    from app.domain.discovery_conversation import INTRODUCTION
    opened=flow[0].get(BASE+'/current',headers=headers()).json()
    assert opened['session'] is None and opened['introduction']==INTRODUCTION
    assert flow[1].research_contexts.count_documents({'kind':'career_discovery'})==0
    previous=start(flow,'Hi',profile=None)
    previous=send(flow,previous,'Thanks')
    stored=flow[1].research_contexts.find_one({'_id':previous['id'],'owner':OWNER})
    assert stored['messages']==previous['messages']
    assert 'expires_at' not in stored
    calls=list(flow[2].calls);searches=list(flow[3].calls)
    upstream=httpx.AsyncClient(base_url='http://profile.test',transport=httpx.MockTransport(
        lambda request:httpx.Response(200,json={'id':OWNER,'email_verified':True} if request.url.path.endswith('/session') else {'onboarding_complete':True})))
    with TestClient(create_app(database=flow[1],ai=flow[2],context_ai=flow[2],research_client=flow[3],profile_client=upstream)) as reopened:
        for _ in range(2):
            response=reopened.get(BASE+'/current',headers=headers())
            assert response.status_code==200,response.text
            assert response.json()['session']['id']==previous['id']
            assert response.json()['session']['messages']==previous['messages']
    assert flow[2].calls==calls and flow[3].calls==searches
    assert flow[0].get(BASE+'/current',headers=headers(other=True)).json()['session'] is None
    assert flow[0].get(BASE+'/current').status_code==401
    assert flow[1].research_contexts.count_documents({'kind':'career_discovery'})==1
