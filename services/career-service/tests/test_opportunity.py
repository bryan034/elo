from tests.api_views import goal_content,saved_research
"""Five-category durable research made with independent requests, through the real search client."""
import asyncio
import json
import os
import re
import threading
import time
from datetime import timedelta
from uuid import uuid4
import httpx
import pytest
from bson import ObjectId
from fastapi.testclient import TestClient
from pymongo import MongoClient
from app.main import create_app
from app.ai.opportunity_contracts import FIELD_GUIDANCE
from app.clients.search_sources import SUMMARY_LABEL,SourceAPIs
from app.repositories.research_budget import ResearchLimit
from app.repositories.goals import now
from app.schemas.opportunity import CATEGORIES,FIELDS
from app.workflows.opportunity.domain import public_opportunity
from app.workflows.opportunity.engine import OpportunityEngine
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


def workspace_updates(flow):
    for _ in range(100):
        yield flow[0].get(BASE,headers=headers()).json()
        time.sleep(.02)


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
    assert [set(asked_fields(request)) for request in flow[3].requests]==[set(FIELDS[key]) for key in CATEGORIES]
    assert 'intern pay range per month' in flow[3].requests[1]['instructions'] and any('MyCareersFuture' in request['instructions'] for request in flow[3].requests)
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
    ingest(flow);research(flow)
    tool=flow[3].requests[0]['tools'][0]
    assert tool['user_location']['country']=='SG' and 'location: Singapore' in flow[3].requests[0]['input']


def test_the_request_holds_only_public_details_and_skill_names(opportunity_flow):
    flow=opportunity_flow
    assert ingest(flow,'SQL is required. PRIVATE description sentence.').status_code==202
    research(flow)
    rows=flow[3].requests[0]['input'].split('\n')
    assert 'skills:' in rows
    skills=rows[rows.index('skills:')+1:]
    assert all(row.split(': ')[0] in PUBLIC_KEYS for row in rows[:rows.index('skills:')])
    assert skills and all(re.fullmatch(r'S\d+ [^()]+',row) for row in skills)
    assert 'company: Example' in rows and 'role: Data Analyst Intern' in rows and f'recruitment year: {now().year}' in rows
    sent=json.dumps(flow[3].requests[0])
    for private in ('PRIVATE','SQL is required',OWNER,'job_url'):assert private not in sent


@pytest.mark.parametrize('reply',[
    lambda body:['Here is what I found about the role.','{"findings":[]}'],
    lambda body:completion(every_field(body),urls=['https://example.test/another-page']),
])
def test_answers_that_fail_validation_finish_the_run_and_list_the_missing_information(opportunity_flow,reply):
    flow=opportunity_flow;flow[3].reply=reply;ingest(flow)
    workspace,result,_=research(flow)
    assert len(flow[3].requests)==5 and result['finished'] and result['status']=='completed'
    assert all((v['status'],v['error_code'],v['outcome'],v['findings'])==('completed',None,'validation_failed',[]) for v in result['categories'].values())
    assert workspace['phase']=='ready' and workspace['current']['goal']
    sections={s['title']:s['items'] for s in workspace['unretrieved']}
    assert sections['Conversion rates']==['Return offer rate','Past intern cohorts','Offer acceptance']
    assert set(sections)=={'Interview expectations','Internship insights','Career progression','Conversion rates','Company culture'}
    research_task=next(t for t in workspace['tasks'] if t['id']=='research')
    assert research_task['status']=='done' and {t['detail'] for t in research_task['subtasks']}=={'Not found'}


@pytest.mark.parametrize('reply,code,outcome',[
    (lambda body:httpx.ReadTimeout('synthetic'),'source_timeout','provider_failed'),
    (lambda body:httpx.ConnectError('synthetic'),'source_unavailable','provider_failed'),
    (lambda body:httpx.Response(503,headers={'retry-after':'1'}),'source_unavailable','provider_failed'),
    (lambda body:httpx.Response(402),'source_unavailable','provider_failed'),
    (lambda body:httpx.Response(200,content=b'not json'),'source_unavailable','provider_failed'),
    (lambda body:httpx.Response(200,json={'error':{'code':502}}),'source_unavailable','provider_failed'),
])
def test_each_category_records_a_bad_answer_or_failure_without_resending(opportunity_flow,reply,code,outcome):
    flow=opportunity_flow;flow[3].reply=reply;ingest(flow)
    workspace,result,_=research(flow)
    time.sleep(.2)
    assert len(flow[3].requests)==5 and result['finished']
    assert result['status']=='failed' and workspace['phase']=='research_failed' and workspace['current']['goal']
    assert all((v['status'],v['error_code'],v['outcome'],v['findings'])==('failed',code,outcome,[]) for v in result['categories'].values())


def test_slow_answers_are_awaited_and_the_run_keeps_its_lease(opportunity_flow,monkeypatch):
    flow=opportunity_flow
    monkeypatch.setattr('app.workflows.opportunity.engine.LEASE_SECONDS',.2)
    renewed=[]
    store=flow[0].app.state.opportunities.store;renew=store.renew
    monkeypatch.setattr(store,'renew',lambda *args:(renewed.append(args),renew(*args))[1])
    async def slow(body):
        await asyncio.sleep(.15)
        return every_field(body)
    flow[3].reply=slow;ingest(flow)
    _,result,_=research(flow)
    assert result['status']=='completed' and len(flow[3].requests)==5 and renewed


def test_exhausted_research_finishes_without_sending_a_request(opportunity_flow):
    flow=opportunity_flow
    source=flow[0].app.state.opportunities.source
    async def exhausted(*_):
        raise ResearchLimit()
    source.reserve=exhausted
    ingest(flow)
    workspace,result,_=research(flow)
    assert result['status']=='failed' and workspace['phase']=='research_failed'
    assert {value['error_code'] for value in result['categories'].values()}=={'research_budget_exhausted'}
    assert flow[3].requests==[]


def test_a_rate_limited_category_stays_running_until_it_resumes(opportunity_flow):
    flow=opportunity_flow
    def temporarily_limited(body):
        if len(flow[3].requests)==1:
            return httpx.Response(429,headers={'retry-after':'1'})
        return every_field(body)
    flow[3].reply=temporarily_limited
    ingest(flow)
    pending=next(value for value in workspace_updates(flow) if value['phase']=='waiting_quota')
    assert pending['tasks'][2]['status']=='running'
    assert pending['tasks'][2]['subtasks'][0]['status']=='running'
    assert pending['tasks'][3]['status']=='pending'
    workspace,result,_=research(flow)
    assert result['status']=='completed' and workspace['phase']=='ready' and len(flow[3].requests)==6
    assert asked_fields(flow[3].requests[0])==asked_fields(flow[3].requests[1])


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


def test_retry_after_report_validation_keeps_all_category_results(opportunity_flow):
    flow=opportunity_flow
    engine=flow[0].app.state.opportunities
    original=engine.store.research.finish
    attempts=[]
    def finish_once(*args,**kwargs):
        attempts.append(True)
        if len(attempts)==1:raise ValueError('Synthetic report validation error')
        return original(*args,**kwargs)
    engine.store.research.finish=finish_once
    ingest(flow)
    workspace,_,_=research(flow)
    assert [task['status'] for task in workspace['tasks']]==['done','done','done','failed']
    assert len(flow[3].requests)==5
    assert flow[0].post(BASE+'/retry',headers=headers()).status_code==202
    ready,_,_=research(flow)
    assert [task['status'] for task in ready['tasks']]==['done','done','done','done']
    assert len(attempts)==2 and len(flow[3].requests)==5


def test_one_page_fills_several_categories_and_work_life_balance_reaches_both(opportunity_flow):
    flow=opportunity_flow
    facts=[fact(1,'compensation','Example interns earn **SGD 4,000** monthly.'),fact(2,'company_culture','Example has a **collaborative** culture.'),
        fact(3,'work_life_balance','Example interns report **50 hours** a week.'),fact(4,'career_path','Example interns become **analysts**.')]
    flow[3].reply=lambda body:[line for line in facts if line.split(' | ')[1] in asked_fields(body)]
    ingest(flow);_,result,_=research(flow)
    found={c:{f['field']:f for f in v['findings']} for c,v in result['categories'].items()}
    assert set(found['internship_insights'])=={'compensation','work_life_balance'}
    assert set(found['company_intelligence'])=={'company_culture','work_life_balance'}
    assert set(found['career_progression'])=={'career_path'}
    assert found['internship_insights']['work_life_balance']['finding_id']!=found['company_intelligence']['work_life_balance']['finding_id']
    assert [s['url'] for s in result['sources']]==['https://example.test/intern-guide']
    assert {sid for fields in found.values() for f in fields.values() for sid in f['source_ids']}=={result['sources'][0]['source_id']}
    for category in ('interview_intelligence','conversion_outcomes'):
        value=result['categories'][category]
        assert (value['status'],value['outcome'],value['error_code'])==('completed','no_relevant_sources',None)
        assert value['missing_fields']==list(FIELDS[category]) and any('not found' in w for w in value['warnings'])
    assert result['status']=='completed'


def test_a_fact_without_a_provider_annotated_link_is_dropped_alone(opportunity_flow):
    flow=opportunity_flow
    lines=[fact(1,'compensation','Example interns earn **SGD 4,000** monthly.'),fact(2,'benefits','Invented perk.','https://example.test/never-annotated'),
        'F3 | projects | exact | official | high | - | - | No link at all.']
    flow[3].reply=lambda body:completion(lines,urls=[PAGE])
    ingest(flow);_,result,_=research(flow)
    insights=result['categories']['internship_insights']
    assert [f['field'] for f in insights['findings']]==['compensation'] and insights['status']=='completed'
    assert any('Unsupported claims were excluded' in w for w in insights['warnings'])


def test_unsafe_page_addresses_never_become_sources(opportunity_flow):
    flow=opportunity_flow
    flow[3].reply=lambda body:[fact(1,'compensation','Internal figure.','http://127.0.0.1/pay'),fact(2,'benefits','Example interns get **free lunch**.')]
    ingest(flow);_,result,_=research(flow)
    assert [s['url'] for s in result['sources']]==['https://example.test/intern-guide']
    assert [f['field'] for f in result['categories']['internship_insights']['findings']]==['benefits']


def test_evidence_is_labelled_as_a_model_summary(opportunity_flow):
    flow=opportunity_flow;ingest(flow);workspace,result,path=research(flow)
    finding=result['categories']['internship_insights']['findings'][0]
    evidence=flow[0].get(path+f"/findings/{finding['finding_id']}/evidence?research_id={workspace['research_id']}",headers=headers()).json()
    assert evidence['quotes']==[SUMMARY_LABEL+finding['value']]
    assert all(evidence['quotes'][0] in source['evidence'] for source in evidence['sources'])


def test_a_general_target_marks_every_finding_general_and_names_no_employer(opportunity_flow):
    flow=opportunity_flow;flow[2].company=None;ingest(flow)
    workspace,result,_=research(flow)
    assert len(flow[3].requests)==5 and 'company:' not in flow[3].requests[0]['input']
    assert saved_research(flow,workspace)['intelligence']['opportunity_id'] is None
    assert all(f['scope']=='general' and f['confidence']=='low' for c in result['categories'].values() for f in c['findings'])


def test_an_empty_answer_is_completed_with_missing_fields_not_a_failure(opportunity_flow):
    flow=opportunity_flow;flow[3].reply=lambda body:[];ingest(flow)
    workspace,result,_=research(flow)
    assert result['status']=='completed' and workspace['phase']=='ready' and len(flow[3].requests)==5
    for value in result['categories'].values():
        assert (value['status'],value['outcome'],value['error_code'],value['findings'])==('completed','no_relevant_sources',None,[])
        assert value['missing_fields'] and any('not found' in w for w in value['warnings'])


def test_an_equivalent_goal_reuses_saved_research_without_a_request(opportunity_flow):
    flow=opportunity_flow;ingest(flow);research(flow)
    ingest(flow,'SQL is required. Another source document.');_,result,_=research(flow)
    assert result['status']=='completed' and len(flow[3].requests)==5


def test_a_category_refresh_asks_only_its_fields_and_keeps_the_skill_levels(opportunity_flow):
    flow=opportunity_flow;ingest(flow);_,first,path=research(flow);levels=saved_levels(flow)
    key=str(uuid4());assert refresh(flow,'company_intelligence',key).status_code==202
    workspace,second,_=research(flow)
    assert len(flow[3].requests)==6
    body=flow[3].requests[-1]
    assert set(asked_fields(body))==set(FIELDS['company_intelligence'])
    assert 'intern pay' not in body['instructions'] and 'S number' not in body['instructions'] and not asked_skills(body)
    assert second['categories']['internship_insights']['findings']==first['categories']['internship_insights']['findings']
    assert levels and saved_levels(flow)==levels
    replay={'expected_version':workspace['current']['goal']['version'],'expected_selection_version':workspace['current']['selection_version'],'refresh':True,'category':'company_intelligence'}
    assert flow[0].post(path,headers=headers(key),json=replay).status_code==202
    assert flow[0].post(path,headers=headers(key),json={**replay,'category':'internship_insights'}).status_code==409
    assert len(flow[3].requests)==6


def test_a_refresh_adds_to_the_findings_already_saved(opportunity_flow):
    flow=opportunity_flow;ingest(flow);_,first,_=research(flow)
    flow[3].reply=lambda body:[fact(1,'management','Example managers give **weekly feedback**.','https://third.example/managers')]
    assert refresh(flow,'company_intelligence').status_code==202
    _,second,_=research(flow)
    old=first['categories']['company_intelligence']['findings'];new=second['categories']['company_intelligence']['findings']
    assert [f for f in new if f in old]==old and len(new)==len(old)+1
    assert 'https://third.example/managers' in {s['url'] for s in second['sources']}


@pytest.mark.parametrize('reply,status,outcome',[(lambda body:httpx.Response(503),'partial','provider_failed'),(lambda body:['Nothing usable | here'],'completed','findings_found')])
def test_a_failed_refresh_keeps_previously_validated_findings(opportunity_flow,reply,status,outcome):
    flow=opportunity_flow;ingest(flow);_,first,_=research(flow);levels=saved_levels(flow)
    flow[3].reply=reply
    assert refresh(flow,'company_intelligence').status_code==202
    _,second,_=research(flow)
    value=second['categories']['company_intelligence']
    assert (value['status'],value['outcome'])==(status,outcome)
    assert value['findings']==first['categories']['company_intelligence']['findings']
    assert set(value['source_ids'])<={s['source_id'] for s in second['sources']}
    assert second['status']==status and len(flow[3].requests)==6 and saved_levels(flow)==levels


def test_an_expired_category_is_researched_again_without_the_fresh_ones(opportunity_flow):
    flow=opportunity_flow;ingest(flow);workspace,first,_=research(flow)
    flow[1].interview_research.update_one({'_id':ObjectId(workspace['research_id'])},{'$set':{'intelligence.categories.company_intelligence.expires_at':now()-timedelta(seconds=1)}})
    ingest(flow,'SQL is required. Equivalent new source.');_,second,_=research(flow)
    assert len(flow[3].requests)==6 and set(asked_fields(flow[3].requests[-1]))==set(FIELDS['company_intelligence'])
    assert second['categories']['internship_insights']['findings']==first['categories']['internship_insights']['findings']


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


def test_a_resumed_job_with_a_saved_answer_does_not_ask_again(opportunity_flow):
    flow=opportunity_flow;engine=flow[0].app.state.opportunities;reached=threading.Event()
    def crash(*args,**kwargs):
        reached.set()
        raise RuntimeError('synthetic crash after the answer was saved')
    engine.category_result=crash
    ingest(flow);assert reached.wait(5)
    job=job_row(flow);assert job['answers']['interview_intelligence']['facts'] and not job['finished']
    restart(flow,job['_id'])
    workspace,result,_=research(flow)
    assert result['status']=='completed' and workspace['phase']=='ready' and len(flow[3].requests)==5
    assert all(v['findings'] for v in result['categories'].values()) and saved_levels(flow)


def test_an_attempt_cut_off_before_its_answer_is_not_sent_again(opportunity_flow):
    flow=opportunity_flow;flow[3].hold=True;ingest(flow)
    for _ in range(200):
        if flow[3].requests:break
        time.sleep(.02)
    restart(flow,job_row(flow)['_id'])
    flow[3].hold=False
    workspace,result,_=research(flow)
    assert result['status']=='partial' and workspace['phase']=='ready' and len(flow[3].requests)==5
    assert result['categories']['interview_intelligence']['error_code']=='source_unavailable'
    assert all(result['categories'][key]['status']=='completed' for key in CATEGORIES[1:])


def test_an_unexpected_failure_reports_its_code_and_ends_the_workspace_spinner(opportunity_flow,caplog):
    flow=opportunity_flow;engine=flow[0].app.state.opportunities
    def broken(*args,**kwargs):raise ValueError('PRIVATE_SYNTHETIC_PROVIDER_CONTENT')
    engine.category_result=broken
    ingest(flow);workspace,result,_=research(flow)
    assert result['finished'] and result['error_code']=='research_validation_failed'
    assert workspace['phase']=='research_failed' and workspace['error_code']=='research_validation_failed'
    assert 'PRIVATE_SYNTHETIC' not in caplog.text and len(flow[3].requests)==1


def test_saving_a_job_description_researches_nothing_before_the_goal_exists(opportunity_flow):
    client,db,primary,web=opportunity_flow;generate=primary.generate;extracting=threading.Event();release=threading.Event()
    async def slow(request,operation,**kwargs):
        if request.stage=='jd_extraction':
            extracting.set()
            while not release.is_set():await asyncio.sleep(.01)
        return await generate(request,operation,**kwargs)
    primary.generate=slow
    try:
        response=client.post(BASE+'/jd',headers={**headers(),'Prefer':'respond-async'},json={'text':'Example is hiring a Data Analyst Intern. SQL is required.'})
        assert response.status_code==202 and extracting.wait(5)
        time.sleep(.2)
        operation=client.get(BASE+'/operations/'+response.json()['operation_id'],headers=headers()).json()
        assert operation['status']=='running' and {'identifying_job','extracting_requirements'}<=set(operation['activities'])
        assert [task['status'] for task in operation['tasks']]==['done','running','pending','pending']
        assert client.get(BASE+'/operations/'+response.json()['operation_id'],headers=headers(other=True)).status_code==404
        assert db.career_goals.count_documents({})==0 and db.research_contexts.count_documents({})==0 and web.requests==[]
    finally:release.set()
    workspace,result,_=research(opportunity_flow)
    assert workspace['current']['goal'] and result['status']=='completed' and len(web.requests)==5


def test_reported_rounds_need_no_separate_title_request(opportunity_flow):
    flow=opportunity_flow
    flow[3].reply=lambda body:[fact(1,'round_format','Example runs a **coding test**.',stage='1 Online assessment'),
        fact(2,'interview_questions','Example asks about **SQL joins**.',stage='1 Coding test'),
        fact(3,'round_format','Example holds a **panel**.',stage='2 Final panel with several division heads')]
    ingest(flow);_,result,_=research(flow)
    findings=result['categories']['interview_intelligence']['findings']
    assert [(f['round_number'],f['round_name']) for f in findings]==[(1,'Online assessment'),(1,'Online assessment'),(2,None)]
    assert result['round_titles']=={'1':'Online assessment','2':'Round 2'}
    assert 'interview_round_titles' not in {call.stage for call in flow[2].calls}


def test_findings_cut_from_an_overlong_page_cannot_block_the_report(opportunity_flow):
    flow=opportunity_flow
    flow[3].reply=lambda body:[fact(i*10+n,field,f'Example interns report {field} {n} '+'detail '*28) for i,field in enumerate(asked_fields(body)) for n in range(3)]
    ingest(flow);workspace,result,_=research(flow)
    assert workspace['phase']=='ready' and result['status']=='completed' and len(result['sources'])==1
    assert sum(len(v['findings']) for v in result['categories'].values())>20


def test_public_context_omits_private_inputs_and_url_access_parameters(documents):
    from app.schemas.analysis import CareerGoal
    goal=CareerGoal.model_validate(documents['goal'])
    goal.job_url='https://example.test/jobs?access_token=synthetic-private#private'
    goal.interests=['synthetic-private'];goal.preferences=['synthetic-private']
    public,context=public_opportunity(goal)
    assert public['job_url']=='https://example.test/jobs'
    assert 'synthetic-private' not in json.dumps(public)
    assert public_opportunity(goal)[1].reuse_key()==context.reuse_key()
    goal.employment_type='internship'
    assert public_opportunity(goal)[1].reuse_key()!=context.reuse_key()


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
