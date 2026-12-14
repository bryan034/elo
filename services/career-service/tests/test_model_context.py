from tests.api_views import saved_research
"""Synthetic ContextModel routing and semantic retrieval; no live APIs."""
import asyncio
import json
from types import SimpleNamespace
import httpx
import pytest
from app.ai.adapter import AIAdapter, Operation
from app.ai.errors import AIError
from app.ai.config import AISettings
from app.ai.contracts import AIInput
from app.ai.context_contracts import ContextPlan
from app.ai.qa_contracts import FocusedAnswer
from app.ai.routing import ModelRouter
from app.ai.usage import input_tokens
from app.schemas.analysis import LearningItem
from app.domain.context import context_index,selected_facts,merge_projection,token_count,INDEX_TOKENS,FACT_TOKENS
from tests.test_workspace import flow,ingest,wait,BASE,headers
from tests.test_focused_questions import ask


def plan(**changes):return ContextPlan(**{'topic':'skills','item_refs':['s0'],'resolved_question':'Explain SQL requirements.',**changes})


def test_independent_model_configuration_and_safe_errors(monkeypatch):
    monkeypatch.setenv('AI_ENABLED','true');monkeypatch.setenv('CAREER_LLM_API_KEY','openrouter-fixture');monkeypatch.setenv('AI_API_KEY','unused-fixture')
    monkeypatch.delenv('CAREER_LLM_MODEL',raising=False)
    config=AISettings.from_env()
    assert config.model=='openai/gpt-4o-mini' and config.api_key.get_secret_value()=='openrouter-fixture'
    assert 'openrouter-fixture' not in repr(config)
    monkeypatch.setenv('AI_ENABLED','PRIVATE_INVALID')
    with pytest.raises(ValueError) as error:AISettings.from_env()
    assert 'PRIVATE' not in str(error.value)


def test_all_reasoning_and_context_routes_share_one_model_without_local_quota():
    async def run():
        calls=[]
        def handler(request):
            body=json.loads(request.content);calls.append(body)
            assert request.url.host=='openrouter.ai' and request.headers['authorization']=='Bearer openrouter-fixture'
            assert body['model']=='openai/gpt-4o-mini'
            assert 'reasoning_effort' not in body and 'max_tokens' not in body and 'max_completion_tokens' not in body
            output=plan().model_dump() if body['response_format']['json_schema']['name']=='context_route' else FocusedAnswer(reply='SQL is required.',references=['f1']).model_dump()
            return httpx.Response(200,json={'usage':{'prompt_tokens':100,'completion_tokens':50,'total_tokens':150},'choices':[{'finish_reason':'stop','message':{'content':json.dumps(output)}}]})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            adapter=AIAdapter(AISettings(enabled=True,api_key='openrouter-fixture'),client)
            for stage in ('context_route','context_answer','focused_answer'):
                await ModelRouter(adapter,adapter).generate(AIInput(stage=stage,context='{"facts":[]}',conversation=[{'role':'user','content':'Explain SQL'}]),Operation('alice','1',stage),current_revision=lambda:'1')
        assert len(calls)==3
    asyncio.run(run())


def test_context_refs_preserve_alternatives_and_catalogue_omits_evidence():
    goal={'skills':[{'name':'Python','group_id':'g','group_operator':'any'},{'name':'Java','group_id':'g','group_operator':'any'},{'name':'SQL'}]}
    research={'skills':[{'name':'System design','source_ids':['s1']}],'sources':[{'source_id':'s1','url':'https://example.test/report'}]}
    facts,links,partial=selected_facts(plan(item_refs=['s0','i0'],related_topics=['interview_skills']),goal,research)
    assert [v['data']['name'] for v in facts]==['Python','Java','System design'] and not partial
    assert links['f3'][0]['url']=='https://example.test/report'
    index=context_index({'role':'Engineer','skills':[{'name':('Skill '+str(i)+' 技術能力測試範例'*15)[:160],'evidence':'PRIVATE_EVIDENCE','item_id':'PRIVATE_ID'} for i in range(60)]},{})
    assert token_count(index)<=INDEX_TOKENS and index['partial'] and 'PRIVATE' not in json.dumps(index)


@pytest.mark.parametrize('include_evidence',[False,True])
def test_broad_skill_questions_keep_every_saved_goal_skill(include_evidence):
    goal={'skills':[{'name':f'Skill {i}','category':'Technical','priority':'required','origin':'employer',
        'context':'Used to build and review the quarterly reporting pipeline for the team.'*2,
        'evidence':'The role requires this skill for reporting work across several teams.'*2} for i in range(60)],
        'non_skill_requirements':[{'description':f'Requirement {i} '+'detail '*300,'category':'other','priority':'required'} for i in range(12)]}
    facts,_,partial=selected_facts(plan(item_refs=[],related_topics=['requirements'],include_evidence=include_evidence),goal,{})
    assert [f['data']['name'] for f in facts if f['kind']=='jd_skill']==[f'Skill {i}' for i in range(60)]
    assert partial and token_count([f for f in facts if f['kind']!='jd_skill'])<=FACT_TOKENS


def test_complementary_projections_keep_skill_names_process_and_evidence():
    first={'skills':[{'name':'SQL','source_ids':['s1']}],'sources':[{'source_id':'s1','evidence':'SQL assessment'}]}
    second={'skills':[{'interview_stage':'Technical interview'}],'sources':[{'source_id':'s1','url':'https://example.test/report'}]}
    merged=merge_projection(first,second)
    assert merged['skills'][0]['name']=='SQL' and merged['skills'][0]['interview_stage']=='Technical interview'
    assert merged['sources'][0]['evidence']=='SQL assessment' and 'url' in merged['sources'][0] and 'url' not in first['sources'][0]


class ContextAI:
    def __init__(self,decision):self.decision=decision;self.calls=[]
    async def generate(self,request,operation,**kwargs):
        self.calls.append(request)
        output=self.decision if request.stage=='context_route' else FocusedAnswer(reply='SQL is a required skill.',references=['f1'])
        if kwargs.get('validate_output'):kwargs['validate_output'](output)
        return SimpleNamespace(data=output)


def enable_context(flow,decision):
    context=ContextAI(decision);flow[0].app.state.ai=ModelRouter(flow[2],context);return context


def test_simple_semantic_question_uses_the_model_and_only_selected_facts(flow):
    ingest(flow);current=wait(flow);before=len(flow[2].calls);context=enable_context(flow,plan())
    response=ask(flow,current,'What capabilities does this role call for?')
    assert response.status_code==200,response.text
    assert response.json()['reply']=='SQL is a required skill.' and len(flow[2].calls)==before
    assert [v.stage for v in context.calls]==['context_route','context_answer']
    payload=json.loads(context.calls[-1].context)
    assert [f['data']['name'] for f in payload['facts']]==['SQL'] and 'index' not in payload


def test_job_description_only_uses_nested_employer_quotes_without_research(flow):
    quote='Strong SQL skills including joins, CTEs and window functions.'
    original=flow[2].generate
    async def extract(request,*args,**kwargs):
        result=await original(request,*args,**kwargs)
        if request.stage=='jd_extraction':
            result.data.skills[0].learning_items=[
                LearningItem(item_id='queries',name='Query techniques',importance='high',
                             importance_origin='stated',reason='Required',evidence=quote),
                LearningItem(item_id='indexes',name='Index design',importance='low',
                             importance_origin='inferred',reason='Useful',evidence='Invented example')]
        return result
    flow[2].generate=extract
    ingest(flow,'SQL is required. '+quote)
    current=wait(flow)
    before=len(flow[3].calls)
    context=enable_context(flow,plan(job_description_only=True,missing=True,research_focus='role_details',
        related_topics=['interview_skills'],item_refs=['s0','i0'],resolved_question='Which SQL techniques are listed?'))
    result=ask(flow,current,'Which SQL techniques are explicitly listed? Use only the job description.')
    assert result.status_code==200,result.text
    assert len(flow[3].calls)==before
    assert [call.stage for call in context.calls]==['context_route','context_answer']
    payload=json.loads(context.calls[-1].context)
    assert payload['job_description_only'] is True
    assert {fact['kind'] for fact in payload['facts']}=={'jd_skill'}
    assert quote in str(payload['facts']) and 'Invented example' not in str(payload)


def test_job_description_only_does_not_search_when_answer_is_missing(flow):
    ingest(flow);current=wait(flow)
    before=len(flow[3].calls)
    context=enable_context(flow,plan(job_description_only=True))
    generate=context.generate
    async def missing(request,*args,**kwargs):
        result=await generate(request,*args,**kwargs)
        if request.stage=='context_answer':
            result.data=FocusedAnswer(status='not_found',reply='Unknown')
        return result
    context.generate=missing
    response=ask(flow,current,'Does the posting specify a SQL dialect? Use only the posting.')
    assert response.status_code==200,response.text
    assert len(flow[3].calls)==before and len(context.calls)==2
    assert 'job description' in response.json()['reply'].lower()


def test_job_description_only_preserves_indices_and_excludes_other_sources():
    goal={'skills':[{'name':'Python','origin':'market_research'},
                    {'name':'Excel','origin':'employer','correction':'user'},
                    {'name':'SQL','origin':'employer','evidence':'Use SQL.',
                     'priority':'required','priority_origin':'generated_guidance'},
                    {'name':'Java','origin':'employer'}]}
    facts,_,_=selected_facts(plan(job_description_only=True,item_refs=['s0','s1','s2']),goal,{})
    assert [f['data']['name'] for f in facts]==['SQL']
    assert facts[0]['data']=={'name':'SQL','origin':'employer','evidence':'Use SQL.'}


def test_job_description_only_takes_priority_over_refine_guidance(flow):
    ingest(flow);current=wait(flow)
    context=enable_context(flow,plan(topic='career_guidance',job_description_only=True))
    response=ask(flow,current,'Based only on this JD, what skill should I focus on?',mode='refine')
    assert response.status_code==200,response.text
    assert [call.stage for call in context.calls]==['context_route','context_answer']
    assert json.loads(context.calls[-1].context)['job_description_only']


def test_followup_comparison_uses_the_model_with_multiple_topics_without_keyword_matching(flow):
    ingest(flow);current=wait(flow);before=len(flow[2].calls)
    context=enable_context(flow,plan(related_topics=['interview_skills','interview_process'],item_refs=['s0','i0'],followup=True,include_evidence=True,needs_reasoning=True,resolved_question='How does SQL support the technical interview?'))
    response=ask(flow,current,'How would that help with the technical screen?',conversation=[{'role':'assistant','content':'Relational data queries. '+('x'*800)}]*12)
    assert response.status_code==200,response.text
    calls=flow[2].calls[before:];assert [v.stage for v in calls]==['focused_answer']
    assert {'jd_skill','interview_finding','interview_stage'}<={v['kind'] for v in json.loads(calls[0].context)['facts']}
    assert len(calls[0].conversation)==1 and calls[0].conversation[0].content=='How does SQL support the technical interview?'
    assert len(context.calls)==1 and len(context.calls[0].conversation)==7 and all(len(m.content)<=400 for m in context.calls[0].conversation[:-1])
    assert saved_research(flow,current)['sources'][0]['url'] in response.json()['reply']


def test_context_clarification_avoids_an_extra_answer_call(flow):
    ingest(flow);current=wait(flow);before=len(flow[2].calls)
    context=enable_context(flow,plan(item_refs=[],clarification='Do you mean job skills or interview skills?'))
    response=ask(flow,current,'Can you explain that part?')
    assert response.status_code==200 and 'Do you mean' in response.json()['reply']
    assert len(context.calls)==1 and len(flow[2].calls)==before


def test_context_references_and_owner_scope_are_checked(flow):
    ingest(flow);current=wait(flow);context=enable_context(flow,plan(item_refs=['s999']))
    assert ask(flow,current,'Explain the requirements').status_code==503 and len(context.calls)==1
    other=flow[0].post(BASE+'/messages',headers=headers(other=True),json={'session_id':current['session_id'],'expected_version':current['revision'],'message':'Explain SQL'})
    assert other.status_code!=200 and len(context.calls)==1


def test_semantic_edit_intent_still_uses_the_validated_primary_edit_workflow(flow):
    ingest(flow);current=wait(flow);before=len(flow[2].calls);enable_context(flow,plan(topic='edit',item_refs=[]))
    response=ask(flow,current,'Could Python be part of my goal as well?')
    assert response.status_code==200,response.text
    assert response.json()['edit_status']=='saved' and [v.stage for v in flow[2].calls[before:]]==['goal_edit']


def test_startup_wires_one_configured_adapter_for_all_stages(monkeypatch):
    model='openai/gpt-4o-mini'
    from app.main import create_app
    from fastapi.testclient import TestClient
    monkeypatch.delenv('MONGODB_URI',raising=False)
    monkeypatch.setenv('AI_ENABLED','true')
    monkeypatch.delenv('CAREER_LLM_MODEL',raising=False)
    monkeypatch.setenv('CAREER_LLM_API_KEY','synthetic-key')
    upstream=httpx.AsyncClient(base_url='http://profile.test',transport=httpx.MockTransport(lambda _:httpx.Response(200,json={})))
    with TestClient(create_app(profile_client=upstream)) as client:
        router=client.app.state.ai
        assert router.context_enabled and router.primary.settings.model==model
        assert router.context.settings.model==model and router.settings.provider=='compatible'
        assert router.primary is router.context
