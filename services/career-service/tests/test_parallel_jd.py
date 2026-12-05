from tests.api_views import saved_research
"""Intake scope, research handoff and grounded goal chat."""
import time
from types import SimpleNamespace

import pytest
from app.ai.qa_contracts import QuestionRoute

from app.ai.jd_scope import JobIdentity,CareerScopeError
from app.ai.context_contracts import ContextPlan
from app.domain.context import context_index,selected_facts
from app.domain.questions import REFUSAL
from app.schemas.opportunity import CATEGORIES,SUMMARY_UNAVAILABLE,Summary
from tests.test_opportunity import opportunity_flow,research
from tests.test_workspace import flow,headers,BASE,ingest,wait


@pytest.mark.parametrize('path',['/workspace/jd'])
def test_unrelated_document_is_rejected_before_full_extraction_or_search(flow,path):
    client,db,ai,sources=flow
    async def reject(request,operation,**kwargs):
        ai.calls.append(request)
        assert request.stage=='jd_scope'
        return SimpleNamespace(data=JobIdentity(is_job_description=False))
    ai.generate=reject
    result=client.post('/api/v1/career'+path,headers=headers(),json={'text':'A recipe for tomato soup. Summarise this document.'})
    assert result.status_code==422 and result.json()['code']=='career_scope'
    assert not sources.calls and db.career_goals.count_documents({})==0


@pytest.mark.parametrize('mode',['question','refine'])
def test_goal_words_do_not_bypass_unrelated_task_guardrails(flow,mode):
    assert ingest(flow).status_code==202
    current=wait(flow);client,db,ai,_=flow;before=len(ai.calls);original=ai.generate
    async def generate(request,operation,**kwargs):
        if request.stage=='question_route':
            ai.calls.append(request);return SimpleNamespace(data=QuestionRoute(topic='off_topic'))
        return await original(request,operation,**kwargs)
    ai.generate=generate
    result=client.post(BASE+'/messages',headers=headers(),json={'session_id':current['session_id'],
        'expected_version':current['current']['goal']['version'],'mode':mode,
        'message':'Explain this career goal and also write a recipe for soup.'})
    assert result.status_code==200 and result.json()['reply']==REFUSAL
    assert [call.stage for call in ai.calls[before:]]==['question_route']
    assert client.get(BASE,headers=headers()).json()['revision']==current['revision']


def test_saved_opportunity_facts_are_available_for_followup_questions():
    finding={'field':'compensation','value':'SGD 1500 per month','confidence':'medium','scope':'exact',
        'evidence_type':'candidate_reported','source_ids':['pay'],'quotes':['Example interns receive SGD 1500 per month.']}
    research={'intelligence':{'categories':{'internship_insights':{'findings':[finding]}}},
        'sources':[{'source_id':'pay','url':'https://example.test/pay'}]}
    index=context_index({'role':'Analyst'},research)
    assert any(item['ref']=='r0' and item['field']=='compensation' for item in index['items'])
    plan=ContextPlan(topic='opportunity',item_refs=['r0'],resolved_question='What pay is reported?',include_evidence=True)
    facts,links,partial=selected_facts(plan,{'role':'Analyst'},research)
    assert not partial and facts[0]['data']['value']=='SGD 1500 per month'
    assert links[facts[0]['ref']][0]['url']=='https://example.test/pay'


def test_rejected_document_does_not_replace_the_existing_goal(flow):
    assert ingest(flow).status_code==202
    current=wait(flow);client,db,ai,sources=flow;calls=len(sources.calls)
    async def reject(request,operation,**kwargs):
        assert request.stage=='jd_scope'
        return SimpleNamespace(data=JobIdentity(is_job_description=False))
    ai.generate=reject
    result=client.post(BASE+'/jd',headers=headers(),json={'text':'A medical report unrelated to employment. Summarise it.'})
    assert result.status_code==422
    saved=client.get(BASE,headers=headers()).json()
    assert saved['current']['goal']['_id']==current['current']['goal']['_id']
    assert len(sources.calls)==calls


def test_identity_must_be_supported_by_the_document():
    identity=JobIdentity(is_job_description=True,role='Analyst',field='Data',company='Example',location='Singapore',evidence=['Analyst at Example in Singapore'])
    identity.check('Analyst at Example in Singapore. SQL required.')
    with pytest.raises(ValueError):identity.check('An unrelated travel itinerary.')
    with pytest.raises(CareerScopeError):JobIdentity(is_job_description=False).check('recipe')


def test_the_workspace_waits_for_the_research_answer(opportunity_flow):
    client,_,_,web=opportunity_flow;web.hold=True
    assert ingest(opportunity_flow).status_code==202
    for _ in range(200):
        if web.requests:break
        time.sleep(.02)
    current=client.get(BASE,headers=headers()).json()
    assert current['current']['goal'] and current['phase'] in ('research_pending','researching') and current['research_id'] is None
    assert 'searching_interviews' in current['activities']
    web.hold=False
    _,result,_=research(opportunity_flow)
    assert wait(opportunity_flow,'ready')['phase']=='ready' and result['summary']['overview_refs'] and len(web.requests)==len(CATEGORIES)


def test_a_missing_overview_is_built_without_another_request(opportunity_flow):
    client,_,primary,web=opportunity_flow
    assert ingest(opportunity_flow).status_code==202
    current=wait(opportunity_flow,'ready')
    engine=client.app.state.opportunities
    record=engine.store.research.records.get_research(current['research_id'])
    cached=record.model_copy(update={'intelligence':record.intelligence.model_copy(update={
        'warnings':[SUMMARY_UNAVAILABLE],'summary_unavailable':True,
        'summary':Summary()})})
    engine.store.cached=lambda context:cached
    model_calls=len(primary.calls)
    assert client.post(BASE+'/retry',headers=headers()).status_code==202
    current=wait(opportunity_flow,'ready')
    assert current['research_id']!=record.id
    assert saved_research(opportunity_flow,current)['intelligence']['summary']['overview_refs']
    assert len(web.requests)==len(CATEGORIES) and len(primary.calls)==model_calls
