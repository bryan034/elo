"""Public research evidence selection and validation."""
import asyncio
import json
from types import SimpleNamespace
import httpx
import pytest
from app.ai.errors import AIError
from app.ai.research_planning import ResearchAssessment
from app.clients.search_sources import SUMMARY_LABEL,SourceAPIs,error_excerpt,search_evidence
from app.schemas.analysis import ResearchContext,ResearchSource
from app.workflows import research_search
from tests.web_search import citation, response


@pytest.mark.parametrize('content',['Key not specified','"API key not provided."','{"error":"key not specified"}','Error: authentication failed'])
def test_standalone_error_text_is_not_interview_evidence(content):
    assert error_excerpt(content)
    assert not error_excerpt('In the technical interview, explain how to handle an API key not specified by a client.')


@pytest.mark.parametrize('text,quote',[('Key not specified','Key not specified'),('An SQL assessment is reported.','Invented three interview rounds.')])
def test_useful_source_count_requires_a_real_supporting_quote(monkeypatch,text,quote):
    async def run():
        async def renew(*args):pass
        monkeypatch.setattr(research_search,'renew',renew)
        async def goal(state):return SimpleNamespace(id='0'*24,role='Analyst',field='Data',company=None,location=None,seniority_level=None)
        class AI:
            async def generate(self,request,operation,**kwargs):
                output=ResearchAssessment(useful_sources=[{'ref':'s0','quote':quote}])
                kwargs['validate_output'](output)
                return SimpleNamespace(data=output)
        workflow=SimpleNamespace(goal=goal,app=SimpleNamespace(state=SimpleNamespace(ai=AI(),research_client=SimpleNamespace(provider='openai'))))
        source=ResearchSource(source_id='a',platform='other',url='https://example.test/report',evidence=text)
        state={'owner':'synthetic','sources':[source.model_dump(mode='json')],'latest_source_ids':['a']}
        with pytest.raises(AIError,match='invalid_output'):await research_search.assess(workflow,state)
    asyncio.run(run())


def test_interview_passage_after_long_navigation_is_preserved():
    passage='At Example Bank, Analyst candidates complete an SQL assessment followed by a technical interview.'
    result=search_evidence({'extra_snippets':['Browse vacancies and sign up for alerts. '*35+passage]})
    assert passage in result and len(result)<=600


def test_followup_search_keeps_company_and_location():
    async def run():
        queries=[]
        def handler(request):
            queries.append(json.loads(request.content)['input'])
            return httpx.Response(200,json=response('No public sources.'))
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            provider=SourceAPIs(client,api_key='synthetic',search_model='fixture')
            context=ResearchContext(company='Example Bank',role='Analyst',field='Data',location='Singapore',seniority_level='Intern')
            for round in (0,1):
                await provider.collect(context,round)
        assert len(queries)==2 and queries[0]!=queries[1]
        assert all('Example Bank' in q and 'Singapore' in q for q in queries)
    asyncio.run(run())


def test_assessment_keeps_complete_bounded_evidence():
    from app.ai.contracts import AIInput
    from app.ai.research_planning import planning_input
    text=('技術資料 '*75)+'Three interview rounds include an SQL assessment.'
    source=ResearchSource(source_id='a',platform='other',url='https://example.test/report',evidence=text)
    request=AIInput(stage='research_assess',public_context=ResearchContext(role='Analyst',field='Data'),sources=[source])
    assert planning_input(request)['sources'][0]['excerpt']==text


def test_slow_round_stops_searching_with_time_left_for_synthesis(monkeypatch):
    from app.ai.recovery import validation_budget
    async def run():
        async def renew(*args):pass
        monkeypatch.setattr(research_search,'renew',renew)
        async def goal(state):return SimpleNamespace(id='0'*24,role='Analyst',field='Data',company=None,location=None,seniority_level=None)
        class AI:
            async def generate(self,request,operation,**kwargs):
                output=ResearchAssessment(useful_sources=[{'ref':'s0','quote':'An SQL assessment is reported.'}])
                kwargs['validate_output'](output)
                return SimpleNamespace(data=output)
        class Workspaces:
            def phase(self,*args,**kwargs):pass
        workflow=SimpleNamespace(goal=goal,app=SimpleNamespace(state=SimpleNamespace(ai=AI(),research_client=SimpleNamespace(provider='openai'))),workspaces=Workspaces())
        source=ResearchSource(source_id='a',platform='other',url='https://example.test/report',evidence='An SQL assessment is reported.')
        state={'owner':'synthetic','session':'session','run':'run','sources':[source.model_dump(mode='json')],'latest_source_ids':['a']}
        async with asyncio.timeout(90) as budget:
            token=validation_budget.set(budget)
            try:result=await research_search.assess(workflow,state)
            finally:validation_budget.reset(token)
        assert result['search_exhausted'] and result['useful_source_ids']==['a']
        assert result['coverage'][0]['limit_reached']
    asyncio.run(run())


def test_rich_retrieval_keeps_citation_quotes_within_the_existing_contract():
    from app.ai.contracts import AIInput
    from app.ai.interview_contracts import evidence_items
    detail='The technical interview includes an SQL assessment. '
    source=ResearchSource(source_id='rich',platform='other',url='https://example.test/report',evidence=detail*40)
    items=evidence_items(AIInput(stage='interview_synthesis',public_context=ResearchContext(role='Analyst',field='Data'),sources=[source]))
    assert items and all(0<len(v['text'])<=600 and v['text'] in source.evidence for v in items)
    assert all(v['source_ids']==['rich'] for v in items)


@pytest.mark.parametrize('description,extras',[
    ('Technical interview '+'x'*700,['Additional SQL assessment.']),
    ('A'*300,['B'*299,'C'*200]),
    ('A'*599,['B'*200,'C'*200]),
    ('Technical interview '+'x'*3000,['Additional SQL assessment.']),
    ('A'*2399,['B'*200,'C'*200]),
])
def test_search_evidence_at_exact_budget_never_appends_a_negative_slice(description,extras):
    async def run():
        url='https://example.test/interview'
        lines=[f'- {snippet} ([site]({url}))' for snippet in (description,*extras)]
        answer='\n'.join(lines)
        notes=[];start=0
        for line in lines:
            notes.append(citation(url,'Interview',start+line.index('(['),start+len(line)));start+=len(line)+1
        text=search_evidence({'extra_snippets':[SUMMARY_LABEL+snippet for snippet in (description,*extras)]},budget=2400)
        assert len(text)<=2400
        async with httpx.AsyncClient(transport=httpx.MockTransport(
            lambda _:httpx.Response(200,json=response(answer,notes))
        )) as client:
            sources=await SourceAPIs(client,api_key='synthetic',search_model='fixture').search('interview')
        assert len(sources)==1 and sources[0].evidence==text
        from app.clients.research import normalize_batch
        assert normalize_batch(sources).sources[0].evidence==text
    asyncio.run(run())


