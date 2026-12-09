"""Discovery candidate selection and provider-budget regressions."""
import asyncio
import json
import httpx
import pytest
from app.ai.adapter import AIAdapter
from app.ai.errors import AIError
from app.ai.config import AISettings
from app.ai.contracts import AIInput
from app.ai.usage import input_tokens
from app.clients.search_sources import SourceAPIs
from app.domain.discovery_sources import candidates,excluded_kind,ranked_sources,validate_assessments
from app.schemas.analysis import ResearchContext
from app.schemas.discovery import DiscoverySource as ResearchSource
from app.schemas.discovery import SourceAssessment,SourceAssessments,Listings,Listing,Requirement,Scope
from app.workflows.discovery import validated_listings
from tests.web_search import cited, response


def source(index,company='Employer'):
    return ResearchSource(source_id=f's{index}',platform='other',url=f'https://example.test/job/{index}',
        company=company,title=f'{company} Portfolio Manager',evidence=f'{company} Portfolio Manager manages investment portfolios. Bloomberg is required.')


def test_discovery_requests_at_most_five_cited_sources():
    async def run():
        calls=[]
        def handler(request):
            calls.append(json.loads(request.content))
            text='\n'.join(f'- Portfolio Manager {i} manages portfolios ([site](https://example.test/job/{i})).' for i in range(6))
            return httpx.Response(200,json=response(text,cited(text,{f'https://example.test/job/{i}':f'Portfolio Manager {i}' for i in range(6)})))
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            provider=SourceAPIs(client,api_key='synthetic',search_model='fixture')
            context=ResearchContext(field='Finance',role='Portfolio Management')
            found=await provider.collect_discovery_query(context,'Finance Portfolio Management employer vacancy')
        assert {v.url for v in found}=={f'https://example.test/job/{i}' for i in range(5)}
        assert calls[0]['tools']==[{'type':'web_search'}]
        assert all(v.company is None for v in found)
    asyncio.run(run())


@pytest.mark.parametrize('url,title',[
    ('https://www.glassdoor.com/Job/portfolio-manager-jobs-SRCH_KO0,17.htm','Portfolio manager jobs'),
    ('https://www.indeed.com/q-portfolio-manager-jobs.html','Portfolio Manager Jobs, Employment'),
    ('https://www.indeed.com/jobs?q=portfolio+manager','Search jobs'),
    ('https://example.test/careers/search','Find vacancies'),
    ('https://example.test/job-descriptions/portfolio-manager','Portfolio Manager Job Description'),
    ('https://example.test/job-search/position-overview/portfolio-manager','How to become a Portfolio Manager'),
])
def test_indexes_and_templates_cannot_become_listing_evidence(url,title):
    item=source(0);item.url=url;item.title=title
    assert excluded_kind(item)
    listing=Listing(ref=0,job_title='Portfolio Manager',location=None,career_stage='experienced',
        relevant=True,requirements=[Requirement(kind='skill',name='Bloomberg',quote='Bloomberg is required.')])
    assert validated_listings(Listings(listings=[listing]),[item],Scope(field='Finance',area='Portfolio Management'))==[]


def test_sources_beyond_first_five_are_ranked_by_relevance_and_employer_diversity():
    found=[source(i,'Repeated employer' if i<6 else f'Employer {i}') for i in range(10)]
    scores={v.source_id:{'relevant':True,'score':1 if i<6 else 3,'company':'Repeated employer' if i<6 else f'Employer {i}'} for i,v in enumerate(found)}
    selected=ranked_sources(found,scores,[],[],5)
    assert {v.source_id for v in selected}=={'s0','s6','s7','s8','s9'}
    assert selected[0].source_id in {'s6','s7','s8','s9'}


def test_rejected_same_title_other_field_does_not_enter_selected_sources():
    right=source(0);wrong=source(1,'Project Company')
    wrong.evidence='Project Company Portfolio Manager coordinates a portfolio of software projects.'
    values=SourceAssessments(sources=[
        SourceAssessment(ref=0,relevant=True,score=3,quote='manages investment portfolios.'),
        SourceAssessment(ref=1,relevant=False,score=0,quote=None)])
    assessments=validate_assessments(values,[right,wrong])
    assert ranked_sources([wrong,right],assessments,[],[],20)==[right]


def test_assessment_accepts_paraphrases_and_uses_only_verified_employer_metadata():
    correct=SourceAssessment(ref=0,relevant=True,score=3,quote='Oversees a portfolio of investments.')
    result=validate_assessments(SourceAssessments(sources=[correct]),[source(0)])
    assert result['s0']['quote']=='Oversees a portfolio of investments.'
    assert result['s0']['company']=='Employer'
    assert 'kind' not in SourceAssessment.model_fields and 'company' not in SourceAssessment.model_fields
    with pytest.raises(AIError):validate_assessments(SourceAssessments(sources=[correct.model_copy(update={'ref':1})]),[source(0)])
    with pytest.raises(AIError):validate_assessments(SourceAssessments(sources=[]),[source(0)])


def test_kind_and_generated_company_are_ignored_even_in_legacy_responses():
    value=SourceAssessment.model_validate({'ref':0,'kind':'Job Listing / role',
        'company':'A model-invented company','relevant':True,'score':3,
        'quote':'Oversees investments.'})
    result=validate_assessments(SourceAssessments(sources=[value]),[source(0)])
    assert result['s0']['company']=='Employer' and 'kind' not in result['s0']
    listing=Listing.model_validate({'ref':0,'company':'A different invented company',
        'job_title':'Portfolio Manager','location':None,'career_stage':'unspecified',
        'relevant':True,'requirements':[{'kind':'skill','name':'Bloomberg',
        'quote':'Knowledge of Bloomberg is necessary.'}]})
    assert validated_listings(Listings(listings=[listing]),[source(0)],
        Scope(field='Finance',area='Finance'))[0]['company']=='Employer'


def test_discovery_prompts_and_provider_schemas_allow_faithful_paraphrases():
    from app.ai.discovery_contracts import PROMPTS
    assert 'kind' not in SourceAssessment.model_json_schema()['properties']
    assert 'company' not in Listing.model_json_schema()['properties']
    assert 'faithful paraphrase' in PROMPTS['discovery_assess']
    assert 'negations' in PROMPTS['discovery_assess']
    assert 'not necessarily exact substrings' in PROMPTS['discovery_extract']
    assert 'required/preferred' in PROMPTS['discovery_extract']


def test_all_candidates_are_pooled_and_failed_extractions_free_slots():
    found=candidates([source(i).model_dump(mode='json') for i in range(40)])
    assert len(found)==40
    scores={v.source_id:{'relevant':True,'score':3,'company':f'Employer {i}'} for i,v in enumerate(found)}
    evaluated=[v.source_id for v in found[:20]]
    selected=ranked_sources(found,scores,evaluated,[],20)
    assert len(selected)==20 and all(v.source_id not in evaluated for v in selected)


def test_discovery_uses_real_token_input_estimates():
    async def run():
        async with httpx.AsyncClient() as client:
            adapter=AIAdapter(AISettings(enabled=True,api_key='synthetic',context_tokens=65536),client)
            context=json.dumps({'sources':[{'excerpt':'資料'*10000}]},ensure_ascii=False)
            payload=adapter._payload(AIInput(stage='discovery_extract',context=context))
            assert 'max_tokens' not in payload
            assert input_tokens(payload)<=32768
            assert json.loads(payload['messages'][1]['content'])['context']==context
            assert '[truncated]' not in str(payload)
            assert sum(len(v['content'].encode()) for v in payload['messages'])>32768
    asyncio.run(run())


def test_discovery_does_not_silently_shorten_evidence_to_fit_small_context():
    async def run():
        async with httpx.AsyncClient() as client:
            adapter=AIAdapter(AISettings(enabled=True,api_key='synthetic',context_tokens=6000),client)
            context=json.dumps({'sources':[{'excerpt':'alpha1 beta2 gamma3 '*1800}]})
            with pytest.raises(AIError,match='context_limit'):adapter._payload(AIInput(stage='discovery_extract',context=context))
    asyncio.run(run())


from app.repositories.research_budget import ResearchLimit
from app.repositories.goals import now
from tests.test_discovery import flow, start, wait, headers
from tests.test_discovery import ResearchSource as Found

FAILURE_WORDING=('failed','could not','incomplete','correction attempts')


def one_listing_per_search(flow,limit):
    """Each search finds one new employer; the run's search budget runs out after `limit` searches."""
    async def collect(context,query):
        flow[3].calls.append(query)
        if len(flow[3].calls)>limit:raise ResearchLimit()
        i=len(flow[3].calls)
        return [Found(source_id=f'job-{i}',platform='employer',url=f'https://example.test/jobs/{i}',company=f'Employer {i}',
            title=f'Employer {i} · Software Engineer',evidence=f'Employer {i} Software Engineer Singapore. SQL is required. Python preferred. Build APIs.',
            reliability='official',retrieved_at=now())]
    flow[3].collect_discovery_query=collect


def assert_clean_goal(flow,row):
    assert row['status']=='review' and row['stage']=='career_goal_updated' and row['error_code'] is None
    assert not any(term in warning for warning in row['warnings'] for term in FAILURE_WORDING),row['warnings']
    summary=next(m['content'] for m in reversed(row['messages']) if '## Your career direction' in m['content'])
    assert not any(term in summary for term in FAILURE_WORDING),summary
    goal=flow[0].get('/api/v1/career/goals/current',headers=headers()).json()['goal']
    assert goal and goal['_id']==row['review']['current']['goal']['_id']
    return goal


def test_exhausted_search_budget_stops_searching_and_publishes_the_goal(flow):
    one_listing_per_search(flow,2)
    row=wait(flow,start(flow))
    stored=flow[1].research_contexts.find_one({'_id':row['id']})
    assert stored['search_exhausted'] and row['research_round']==1
    assert len(flow[3].calls)==3 and row['listings_analysed']==2 and row['coverage']=='limited'
    assert {skill['name'] for skill in assert_clean_goal(flow,row)['skills']}=={'SQL','Python'}


@pytest.mark.parametrize('stage',['discovery_plan','discovery_extract','discovery_summary'])
def test_a_first_round_failure_resumes_saved_progress_in_round_two(flow,stage):
    failed=[]
    async def hook(request,data):
        if request.stage==stage and not failed:
            failed.append(stage)
            raise AIError('unavailable')
    flow[2].hook=hook
    row=wait(flow,start(flow))
    assert row['research_round']==2 and failed==[stage]
    assert len(flow[3].calls)==2 and row['listings_analysed']==10
    assert flow[2].calls.count('discovery_plan')==1
    if stage=='discovery_plan':assert all('employer job vacancies' in query or 'hiring requirements' in query for query in flow[3].calls)
    assert flow[2].calls.count('discovery_summary')==(1 if stage!='discovery_summary' else 2)
    assert {skill['name'] for skill in assert_clean_goal(flow,row)['skills']}=={'SQL','Python'}


@pytest.mark.parametrize('failure',[AIError('unavailable'),RuntimeError('synthetic summary crash')])
def test_failures_in_both_rounds_publish_the_goal_from_the_listings(flow,failure):
    async def hook(request,data):
        if request.stage=='discovery_summary':raise failure
    flow[2].hook=hook
    row=wait(flow,start(flow))
    assert row['research_round']==2 and flow[2].calls.count('discovery_summary')==2
    assert row['listings_analysed']==10
    stored=flow[1].research_contexts.find_one({'_id':row['id']})
    assert stored['research_fallback']
    goal=assert_clean_goal(flow,row)
    assert goal['role']=='Software Engineering' and {skill['name'] for skill in goal['skills']}=={'SQL','Python'}
    assert [s['name'] for s in row['summary']['skills']]==['SQL','Python'] and row['summary']['responsibility_refs']==[0]


def test_failures_in_both_rounds_without_listings_publish_the_direction_only(flow):
    async def hook(request,data):
        if request.stage in ('discovery_extract','discovery_summary'):raise AIError('unavailable')
    flow[2].hook=hook
    row=wait(flow,start(flow))
    assert row['research_round']==2 and row['listings_analysed']==0
    goal=assert_clean_goal(flow,row)
    assert goal['role']=='Software Engineering' and goal['field']=='Software Engineering' and goal['skills']==[]


def test_rate_limits_still_wait_instead_of_starting_round_two(flow):
    flow[2].quota_at=1
    row=wait(flow,start(flow),'waiting')
    assert row['research_round']==1 and row['error_code']=='rate_limited'
    row=wait(flow,row)
    assert row['research_round']==1
