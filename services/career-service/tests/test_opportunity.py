from tests.api_views import goal_content,saved_research
"""Five-category durable research made with independent requests, through the real search client."""
import asyncio
import json
import os
import re
import time
from uuid import uuid4
import httpx
import pytest
from fastapi.testclient import TestClient
from pymongo import MongoClient
from app.main import create_app
from app.ai.opportunity_contracts import FIELD_GUIDANCE
from app.clients.search_sources import SourceAPIs
from app.repositories.goals import now
from app.schemas.opportunity import CATEGORIES,FIELDS
from app.workflows.opportunity.engine import OpportunityEngine
from app.workflows.opportunity.store import OpportunityStore
from tests.test_workspace import AI,OWNER,OTHER,headers,BASE,ingest
from tests.web_search import citation,response

MODEL='synthetic/search-model'
PAGE='https://example.test/intern-guide?utm_source=openai'
REVIEWS='https://reviews.example/example'
PUBLIC_KEYS=('company','role','field','location','seniority','employment type','recruitment year')


class Primary(AI):
    def __init__(self):super().__init__();self.company='Example'
    async def generate(self,request,operation,**kwargs):
        result=await super().generate(request,operation,**kwargs)
        if request.stage=='jd_extraction':
            result.data.company=self.company;result.data.role='Data Analyst Intern';result.data.employment_type='internship'
            result.data.skills[0].context='PRIVATE employer wording about daily SQL work.'
        return result


def fact(number,field,value,url=PAGE,*,scope='exact',origin='candidate_reported',confidence='medium',stage='-',conflict='-'):
    return f'F{number} | {field} | {scope} | {origin} | {confidence} | {stage} | {conflict} | {value} ([site]({url}))'


def completion(lines,urls=None,finish='stop'):
    """A provider response: url_citation annotations come once per distinct URL, not once per line."""
    text='\n'.join(lines)
    urls=dict.fromkeys(re.findall(r'\]\((https?://[^)]+)\)',text)) if urls is None else urls
    return httpx.Response(200,json=response(text,[citation(url,'Example internship page') for url in urls],
        status='incomplete' if finish=='length' else 'completed',usage={'input_tokens':13500,'output_tokens':1400,'total_tokens':14900}))


DEPTH='Explain its concepts and weigh trade-offs when writing reports.'
EXAMPLES='Window functions [F1]; Query tuning'


def asked_fields(body):
    return [f for f in FIELD_GUIDANCE if f'\n{f}: ' in body['instructions']]


def asked_skills(body):
    return re.findall(r'^(S\d+) (.+)$',body['input'],re.M)


def every_field(body):
    """One fact per requested field from two pages, and a tier for every listed skill."""
    facts=[fact(i,f,f'Example interns report **{f.replace("_"," ")}** details.',REVIEWS if f in FIELDS['company_intelligence'] else PAGE)
        for i,f in enumerate(asked_fields(body),1)]
    return [*facts,*[f'{index} | {DEPTH} | {EXAMPLES} | supporting | F1 | Interviews test this in practice.' for index,_ in asked_skills(body)]]


class Web:
    """Synthetic OpenAI Responses endpoint behind the real client; records every request it receives."""
    def __init__(self):self.requests=[];self.reply=every_field;self.hold=False
    async def __call__(self,request):
        assert request.url.host=='api.openai.com'
        body=json.loads(request.content);self.requests.append(body)
        while self.hold:await asyncio.sleep(.01)
        response=self.reply(body)
        if asyncio.iscoroutine(response):response=await response
        if isinstance(response,Exception):raise response
        return response if isinstance(response,httpx.Response) else completion(response)


@pytest.fixture
def opportunity_flow():
    uri=os.getenv('MONGODB_TEST_URI')
    if not uri:pytest.skip('Requires disposable MongoDB')
    mongo=MongoClient(uri,serverSelectionTimeoutMS=3000);db=mongo['elo_opportunity_test_'+uuid4().hex];primary=Primary();web=Web()
    source=SourceAPIs(httpx.AsyncClient(transport=httpx.MockTransport(web)),api_key='synthetic',search_model=MODEL)
    def profile(req):return httpx.Response(200,json={'id':OTHER if req.headers.get('Authorization')=='Bearer other' else OWNER,'email_verified':True,'account_type':'premium'} if req.url.path.endswith('/session') else {'onboarding_complete':True})
    try:
        with TestClient(create_app(database=db,ai=primary,research_client=source,profile_client=httpx.AsyncClient(base_url='http://profile.test',transport=httpx.MockTransport(profile)))) as client:
            yield client,db,primary,web
    finally:mongo.drop_database(db.name);mongo.close()


def research(flow,finished=True):
    client=flow[0];value=None
    for _ in range(200):
        w=client.get(BASE,headers=headers()).json();goal=w.get('current',{}).get('goal')
        if goal:
            path=f"/api/v1/career/goals/{goal['_id']}/opportunity-research";response=client.get(path,headers=headers())
            value=response.json()
            if value.get('job_id') and (not finished or value.get('finished')):
                w=client.get(BASE,headers=headers()).json()
                if finished and w['phase'] in ('research_pending','researching'):time.sleep(.01);continue
                return w,value,path
        time.sleep(.04)
    pytest.fail('Research did not finish: '+str(value))


def refresh(flow,category=None,key=None):
    workspace,_,path=research(flow)
    return flow[0].post(path,headers=headers(key),json={'expected_version':workspace['current']['goal']['version'],
        'expected_selection_version':workspace['current']['selection_version'],'refresh':True,'category':category})


def job_row(flow):
    return flow[1].research_contexts.find_one({'kind':'opportunity_job'},sort=[('created_at',-1)])


def saved_levels(flow):
    return flow[1].interview_research.find_one({'intelligence':{'$ne':None}},sort=[('version',-1)])['intelligence']['skill_levels']


def test_a_full_run_sends_one_request_per_category(opportunity_flow):
    flow=opportunity_flow;assert ingest(flow).status_code==202
    workspace,result,path=research(flow)
    assert result['available'] and result['availability_issues']==[]
    assert result['employment_type']=='internship'
    pinned=flow[0].get(path+f"?research_id={workspace['research_id']}",headers=headers()).json()
    assert pinned['historical'] and pinned['employment_type']=='internship'
    assert result['status']=='completed' and workspace['phase']=='ready' and workspace['research_id'],result
    assert set(result['categories'])==set(CATEGORIES)
    for category,value in result['categories'].items():
        assert value['outcome']=='findings_found' and value['missing_fields']==[] and (value['searches'],value['model_calls'])==(1,1)
        assert {f['field'] for f in value['findings']}==set(FIELDS[category])
    assert result['summary']['overview_refs']
    assert len(flow[3].requests)==5
    body=flow[3].requests[0]
    assert body['model']==MODEL and 0 < body['max_output_tokens'] < 20_000 and body['max_tool_calls']==1
    assert body['tools']==[{'type':'web_search'}]
    assert all('response_format' not in request for request in flow[3].requests)
    requests_by_fields = {frozenset(asked_fields(request)): request for request in flow[3].requests}
    assert set(requests_by_fields) == {frozenset(FIELDS[key]) for key in CATEGORIES}
    internship = requests_by_fields[frozenset(FIELDS['internship_insights'])]
    assert 'intern pay range per month' in internship['instructions'] and any('MyCareersFuture' in request['instructions'] for request in flow[3].requests)
    assert [task['status'] for task in workspace['tasks']]==['done']*4
    assert [task['id'] for task in workspace['tasks'][2]['subtasks']]==list(CATEGORIES)
    assert workspace['tasks'][1]['detail']=='1 skills found'
    metrics=job_row(flow)['metrics']
    assert set(metrics)=={'research_search'}
    assert {k:v for k,v in metrics['research_search'].items() if k!='latency_ms'}=={'prompt_tokens':67500,'completion_tokens':7000,
        'total_tokens':74500,'cached_tokens':0,'reasoning_tokens':0,'model_calls':5,'searches':5}
    assert {'searching_interviews','searching_company','preparing_summary','research_complete'}<=set(workspace['activities'])
    record=saved_research(flow,workspace)
    assert (record['generation']['provider'],record['generation']['model'],record['generation']['prompt_version'])==('openai',MODEL,'opportunity-single-call-v3')
    assert 'process' not in record and 'skills' not in record
    overview=flow[0].post(BASE+'/summary',headers=headers(),json={'session_id':workspace['session_id'],
        'expected_version':workspace['current']['goal']['version'],'research_id':workspace['research_id']})
    assert overview.status_code==200,overview.text
    reply=overview.json()['reply']
    assert '## Your career goal' in reply and '### Interview expectations' in reply
    assert 'Example interns report' in reply and 'https://example.test/intern-guide' in reply
    assert 'AI-written overview could not be prepared' not in reply
    assert len(flow[3].requests)==5
    assert {call.stage for call in flow[2].calls}=={'jd_scope','jd_extraction'}
    assert flow[0].get(path,headers=headers(other=True)).status_code==404


def test_a_singapore_goal_searches_from_singapore(opportunity_flow):
    flow=opportunity_flow;generate=flow[2].generate
    async def located(request,operation,**kwargs):
        result=await generate(request,operation,**kwargs)
        if request.stage=='jd_extraction':result.data.location='Singapore'
        return result
    flow[2].generate=located
    ingest(flow);workspace,_,_=research(flow)
    tool=flow[3].requests[0]['tools'][0]
    assert tool['user_location']['country']=='SG' and 'location: Singapore' in flow[3].requests[0]['input']
    original=workspace['research_id']
    link=f"research_link_meta.{workspace['current']['goal']['_id']}.{original}.target_revision"
    assert flow[1].career_state.update_one({'_id':OWNER},{'$unset':{link:''}}).modified_count==1
    def edit(**changes):
        goal=workspace['current']['goal']
        response=flow[0].patch(BASE+'/review',headers=headers(),json={'session_id':workspace['session_id'],
            'expected_version':goal['version'],'content':{**goal_content(goal),**changes}})
        assert response.status_code==200,response.text
        return response.json()
    workspace=edit(summary='A clearer summary.')
    assert workspace['phase']=='ready' and workspace['research_id']==original
    skills=workspace['current']['goal']['skills']
    extra={**skills[0],'item_id':None,'skill_id':None,'name':'Python','evidence':'Python is required.'}
    workspace=edit(skills=[*skills,extra])
    assert workspace['phase']=='ready' and workspace['research_id']==original
    summary=flow[0].post(BASE+'/summary',headers=headers(),json={'session_id':workspace['session_id'],
        'expected_version':workspace['revision'],'research_id':original})
    assert summary.status_code==200,summary.text
    assert len(flow[3].requests)==5
    edit(location='London')
    moved,_,_=research(flow)
    assert moved['phase']=='ready' and moved['research_id'] and moved['research_id']!=original
    assert len(flow[3].requests)==10 and 'location: London' in flow[3].requests[-1]['input']


def test_the_request_holds_only_public_details_and_skill_names(opportunity_flow):
    flow=opportunity_flow
    assert ingest(flow,'SQL is required. PRIVATE description sentence.').status_code==202
    research(flow)
    rows=next(request for request in flow[3].requests if asked_skills(request))['input'].split('\n')
    assert 'skills:' in rows
    skills=rows[rows.index('skills:')+1:]
    assert all(row.split(': ')[0] in PUBLIC_KEYS for row in rows[:rows.index('skills:')])
    assert skills and all(re.fullmatch(r'S\d+ [^()]+',row) for row in skills)
    assert 'company: Example' in rows and 'role: Data Analyst Intern' in rows and f'recruitment year: {now().year}' in rows
    sent=json.dumps(flow[3].requests)
    for private in ('PRIVATE','SQL is required',OWNER,'job_url'):assert private not in sent


@pytest.mark.parametrize('has_prior',[True,False])
def test_category_refresh_without_shared_cache_only_dispatches_requested_category(opportunity_flow,monkeypatch,has_prior):
    flow=opportunity_flow
    assert ingest(flow).status_code==202
    _,original,_=research(flow)
    assert len(flow[3].requests)==5
    monkeypatch.setattr(OpportunityStore,'cached',lambda *_:None)
    if not has_prior:
        flow[1].research_contexts.update_one({'_id':original['job_id']},{'$unset':{'research_id':''}})
    chosen=CATEGORIES[0]
    assert refresh(flow,category=chosen).status_code in (200,202)
    _,current,_=research(flow)
    assert current['job_id']!=original['job_id']
    assert job_row(flow)['requested']==[chosen]
    assert len(flow[3].requests)==6
    assert set(asked_fields(flow[3].requests[-1]))==set(FIELDS[chosen])
    for key in CATEGORIES[1:]:
        if has_prior:
            assert current['categories'][key]==original['categories'][key]
        else:
            assert current['categories'][key]['status']=='partial'


def test_retry_reuses_the_saved_goal_and_four_successful_categories(opportunity_flow):
    flow=opportunity_flow
    flow[3].reply=lambda body:httpx.Response(503) if set(asked_fields(body))==set(FIELDS['company_intelligence']) else every_field(body)
    ingest(flow)
    workspace,first,_=research(flow)
    job=job_row(flow)
    assert workspace['phase']=='ready' and workspace['error'] is None
    from app.workflows.unretrieved import FIELD_LABELS
    assert {s['title']:s['items'] for s in workspace['unretrieved']}=={'Company culture':[FIELD_LABELS[field] for field in FIELDS['company_intelligence']]}
    tasks=workspace['tasks']
    assert [task['status'] for task in tasks]==['done','done','done','done']
    assert [(task['status'],task.get('detail')) for task in tasks[2]['subtasks']][-1]==('done','Left out')
    before=flow[0].get(BASE+'/progress',headers=headers()).json()
    assert before['tasks']==tasks
    flow[3].reply=every_field
    assert flow[0].post(BASE+'/retry',headers=headers()).status_code==202
    workspace,result,_=research(flow)
    assert result['status']=='completed' and workspace['phase']=='ready' and len(flow[3].requests)==6
    assert set(asked_fields(flow[3].requests[-1]))==set(FIELDS['company_intelligence'])
    assert job_row(flow)['run']==job['run'] and job_row(flow)['_id']==job['_id']
    assert [call.stage for call in flow[2].calls]==['jd_scope','jd_extraction']
    for key in CATEGORIES[:-1]:
        assert result['categories'][key]==first['categories'][key]


def test_unsafe_page_addresses_never_become_sources(opportunity_flow):
    flow=opportunity_flow
    flow[3].reply=lambda body:[fact(1,'compensation','Internal figure.','http://127.0.0.1/pay'),fact(2,'benefits','Example interns get **free lunch**.')]
    ingest(flow);_,result,_=research(flow)
    assert [s['url'] for s in result['sources']]==['https://example.test/intern-guide']
    assert [f['field'] for f in result['categories']['internship_insights']['findings']]==['benefits']


def test_an_equivalent_goal_reuses_saved_research_without_a_request(opportunity_flow):
    flow=opportunity_flow;ingest(flow);research(flow)
    ingest(flow,'SQL is required. Another source document.');_,result,_=research(flow)
    assert result['status']=='completed' and len(flow[3].requests)==5


def restart(flow,identifier,**changes):
    """Replace the worker process as after a crash, leaving the job as the old worker saved it."""
    client,db=flow[:2];previous=client.app.state.opportunities
    client.portal.call(previous.close)
    db.research_contexts.update_one({'_id':identifier},{'$unset':{'worker_until':'','worker_token':''},**({'$set':changes} if changes else {})})
    db.research_contexts.update_many({},{'$unset':{'lease':''}})
    async def start():
        client.app.state.opportunities=OpportunityEngine(client.app,db,previous.settings,previous.ai)
        client.app.state.opportunities.launch(identifier)
    client.portal.call(start)


def test_a_goal_edit_during_research_is_not_overwritten(opportunity_flow):
    flow=opportunity_flow;flow[3].hold=True;ingest(flow)
    for _ in range(200):
        if flow[3].requests:break
        time.sleep(.02)
    workspace=flow[0].get(BASE,headers=headers()).json();goal=workspace['current']['goal']
    response=flow[0].patch(BASE+'/review',headers=headers(),json={'session_id':workspace['session_id'],'expected_version':goal['version'],
        'content':{**goal_content(goal),'summary':'Edited while research was running.'}})
    assert response.status_code==200,response.text
    flow[3].hold=False
    workspace,result,_=research(flow)
    assert workspace['current']['goal']['summary']=='Edited while research was running.' and result['status']=='completed'


def test_research_overlaps_two_requests_and_keeps_the_success_when_the_other_is_limited(opportunity_flow):
    flow = opportunity_flow
    web = flow[3]
    web.hold = True
    first = set(FIELDS[CATEGORIES[0]])
    web.reply = lambda body: (httpx.Response(429, headers={'retry-after': '120'})
                              if set(asked_fields(body)) == first else every_field(body))
    try:
        assert ingest(flow).status_code == 202
        for _ in range(200):
            if len(web.requests) >= 2:
                break
            time.sleep(.01)
        assert len(web.requests) == 2
        assert {frozenset(asked_fields(body)) for body in web.requests} == {frozenset(FIELDS[key]) for key in CATEGORIES[:2]}
    finally:
        web.hold = False
    for _ in range(200):
        job = job_row(flow)
        if 'worker_token' not in job:
            break
        time.sleep(.01)
    assert job['error_code'] == 'source_rate_limited' and not job['finished']
    assert job['categories'][CATEGORIES[1]]['status'] == 'completed'
    assert len(web.requests) == 2
    web.reply = every_field
    restart(flow, job['_id'], next_attempt_at=now())
    workspace, result, _ = research(flow)
    assert workspace['phase'] == 'ready' and result['status'] == 'completed'
    assert len(web.requests) == 6
    assert sum(set(asked_fields(body)) == first for body in web.requests) == 2
