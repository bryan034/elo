"""OpenRouter model-native web search (synthetic transports only)."""
import asyncio
import json
import httpx
import pytest
from app.clients import search_sources
from app.clients.search_sources import SourceAPIs, SourceRateLimit, SearchBackendError, cited_line
from app.repositories.goals import GoalError
from app.schemas.analysis import ResearchContext

SG=ResearchContext(role='Analyst',field='Data',location='Singapore')
ANSWER=('- The process has three interview rounds, including an SQL assessment ([example.test](https://example.test/a)).\n'
        '- Candidates report a behavioural interview with a hiring manager ([example.test](https://example.test/b)).')


def completion(text=ANSWER,annotations=None):
    if annotations is None:
        first=text.index('([example.test](https://example.test/a))')
        second=text.index('([example.test](https://example.test/b))')
        annotations=[
            {'type':'url_citation','url_citation':{'url':'https://example.test/a','title':'Interview report','start_index':first,'end_index':first+40}},
            {'type':'url_citation','url_citation':{'url':'https://example.test/b','title':'Second report','start_index':second,'end_index':second+40,
                                                  'content':'A behavioural interview with the hiring manager is reported by candidates.'}},
            {'type':'url_citation','url_citation':{'url':'http://127.0.0.1/private','content':'An interview is reported.'}}]
    return {'id':'gen-synthetic','model':'openai/gpt-4.1-mini','choices':[{'index':0,'finish_reason':'stop',
        'message':{'role':'assistant','content':text,'annotations':annotations}}],
        'usage':{'prompt_tokens':10,'completion_tokens':20,'server_tool_use_details':{'web_search_requests':1}}}


def transport(openrouter,calls):
    def handler(request):
        calls.append(request)
        assert request.url.host=='openrouter.ai'
        return openrouter(request) if callable(openrouter) else openrouter
    return httpx.MockTransport(handler)


MODEL='openai/gpt-6-luna'


def sources_for(openrouter,*,calls=None,openrouter_key='synthetic-openrouter',search_model=MODEL,**kwargs):
    calls=[] if calls is None else calls
    async def run():
        async with httpx.AsyncClient(transport=transport(openrouter,calls)) as client:
            api=SourceAPIs(client,openrouter_key=openrouter_key,search_model=search_model,**kwargs)
            return await api.collect_query(SG,'Analyst Singapore interview'),calls
    return asyncio.run(run())


def test_openrouter_request_asks_the_model_to_search_natively_and_keeps_cited_public_sources():
    seen=[]
    def reply(request):
        seen.append(json.loads(request.content))
        assert request.url.path=='/api/v1/chat/completions'
        assert request.headers['Authorization']=='Bearer synthetic-openrouter'
        return httpx.Response(200,json=completion())
    sources,calls=sources_for(reply,max_tool_calls=2)
    assert [c.url.host for c in calls]==['openrouter.ai']
    body=seen[0]
    assert body['model']==MODEL and 0 < body['max_tokens'] < 20_000
    assert 'models' not in body
    assert body['provider']=={'only':['openai'],'allow_fallbacks':False}
    assert body['plugins']==[{'id':'web','enabled':False}]
    assert body['max_tool_calls']==2
    assert len(body['tools'])==1
    tool=body['tools'][0]
    assert tool['type']=='openrouter:web_search' and tool['parameters']['engine']=='native'
    assert tool['parameters']['max_results']==6
    assert tool['parameters']['user_location']['country']=='SG'
    assert 'Analyst Singapore interview' in body['messages'][1]['content']
    assert {s.url for s in sources}=={'https://example.test/a','https://example.test/b'}
    first=next(s for s in sources if s.url=='https://example.test/a')
    second=next(s for s in sources if s.url=='https://example.test/b')
    assert first.evidence.startswith(search_sources.SUMMARY_LABEL)
    assert 'three interview rounds' in first.evidence and 'https://' not in first.evidence and '](' not in first.evidence
    assert first.title=='Interview report' and first.source_id.startswith('openrouter-')
    assert 'hiring manager is reported by candidates' in second.evidence
    assert search_sources.SUMMARY_LABEL not in second.evidence and 'behavioural interview with a hiring manager' not in second.evidence


@pytest.mark.parametrize('response,reason',[
    (httpx.Response(404),'unavailable'),
    (httpx.Response(402),'quota'),
    (httpx.Response(403),'access'),
    (httpx.Response(503),'unavailable'),
    (httpx.Response(200,content=b'not json'),'invalid_response'),
])
def test_openrouter_failures_report_the_provider_error_after_one_request(response,reason):
    calls=[]
    with pytest.raises(SearchBackendError) as error:sources_for(response,calls=calls)
    assert error.value.reason==reason
    assert len(calls)==1
    if response.status_code==503:
        assert 'temporarily unavailable' in str(error.value).casefold()


def test_openrouter_response_has_a_total_deadline():
    async def slow(request):
        await asyncio.sleep(1)
        return httpx.Response(200,json=completion())
    calls=[]
    with pytest.raises(SearchBackendError) as error:sources_for(slow,calls=calls,search_timeout=0.05)
    assert error.value.reason=='timeout' and len(calls)==1


def test_close_releases_the_sdk_client():
    async def run():
        async with httpx.AsyncClient(transport=transport(httpx.Response(200,json=completion()),[])) as client:
            api=SourceAPIs(client,openrouter_key='o',search_model=MODEL)
            await api.collect_query(SG,'query')
            sdk=api.sdk
            await api.aclose()
            assert api.sdk is None and sdk._client.is_closed and not client.is_closed
            await api.aclose()
    asyncio.run(run())


def test_openrouter_transport_timeout_reports_one_failed_request():
    def timeout(request):raise httpx.ReadTimeout('synthetic',request=request)
    calls=[]
    with pytest.raises(SearchBackendError) as error:sources_for(timeout,calls=calls)
    assert error.value.reason=='timeout' and len(calls)==1


def test_openrouter_rate_limits_stay_resumable():
    calls=[]
    with pytest.raises(SourceRateLimit) as error:
        sources_for(httpx.Response(429,headers={'retry-after':'9'}),calls=calls)
    assert error.value.retry_after==9 and len(calls)==1


def test_openrouter_answers_without_citations_return_no_sources():
    sources,calls=sources_for(httpx.Response(200,json=completion(text='Nothing.',annotations=[])))
    assert sources==[] and len(calls)==1


def test_missing_openrouter_key_reports_unconfigured_search():
    calls=[]
    with pytest.raises(GoalError,match='OPENROUTER_API_KEY'):
        sources_for(httpx.Response(500),openrouter_key='',calls=calls)
    assert calls==[]


def test_configured_url_cap_limits_openrouter_results():
    seen=[]
    def reply(request):
        seen.append(json.loads(request.content));return httpx.Response(200,json=completion())
    sources,_=sources_for(reply,max_urls=1)
    assert seen[0]['tools'][0]['parameters']['max_results']==1 and len(sources)==1


def test_cited_line_strips_markup_and_rejects_bad_offsets():
    text='Intro\n1. **Two** rounds then an offer ([site](https://site.test/x)).\nOther'
    start=text.index('([site]')
    assert cited_line(text,start,start+5)=='Two rounds then an offer .'
    assert cited_line(text,-1,3)=='' and cited_line(text,5,2)=='' and cited_line(text,'1',3)==''
    for line,expected in [('3 technical interviews then a case study','3 technical interviews then a case study'),
                          ('- 2024 intake opens in March','2024 intake opens in March'),
                          ('2) 3.5 hours of assessments','3.5 hours of assessments')]:
        assert cited_line(line,0,len(line))==expected


def clear(monkeypatch):
    for name in ('CAREER_RESEARCH_MODEL',
                 'OPENROUTER_API_KEY','CAREER_LLM_API_KEY','CAREER_LLM_BASE_URL','CAREER_LLM_MODEL',
                 'CAREER_RESEARCH_MAX_TOOL_CALLS','CAREER_RESEARCH_TIMEOUT_SECONDS'):
        monkeypatch.delenv(name,raising=False)


def test_environment_loads_configured_search_settings(monkeypatch):
    clear(monkeypatch)
    monkeypatch.setenv('OPENROUTER_API_KEY','synthetic-shared')
    monkeypatch.setenv('CAREER_RESEARCH_MODEL',MODEL)
    monkeypatch.setenv('CAREER_RESEARCH_MAX_TOOL_CALLS','4')
    monkeypatch.setenv('CAREER_RESEARCH_TIMEOUT_SECONDS','15')
    api=SourceAPIs.from_environment(None)
    assert api.openrouter_key=='synthetic-shared'
    assert (api.search_model,api.max_tool_calls,api.search_timeout)==(MODEL,4,15)
    assert api.provider=='openrouter'


@pytest.mark.parametrize('research_model',[None,''])
def test_environment_defaults_to_luna_independently_of_the_career_model(monkeypatch,research_model):
    clear(monkeypatch)
    monkeypatch.setenv('OPENROUTER_API_KEY','synthetic-shared')
    monkeypatch.setenv('CAREER_LLM_MODEL','@preset/synthetic-career')
    if research_model is not None:monkeypatch.setenv('CAREER_RESEARCH_MODEL',research_model)
    api=SourceAPIs.from_environment(None)
    assert api.openrouter_key=='synthetic-shared'
    assert (api.search_model,api.max_tool_calls,api.search_timeout)==(MODEL,3,15)
    assert api.configured


@pytest.mark.parametrize('model',['openai/gpt-4o-mini','@preset/example',MODEL+':online'])
def test_environment_rejects_models_that_could_enable_fallback_search(monkeypatch,model):
    clear(monkeypatch)
    monkeypatch.setenv('CAREER_RESEARCH_MODEL',model)
    with pytest.raises(ValueError,match='CAREER_RESEARCH_MODEL must be openai/gpt-6-luna'):
        SourceAPIs.from_environment(None)


@pytest.mark.parametrize('base,expected',[('', 'synthetic-career'),('https://openrouter.ai/api/v1/','synthetic-career'),
                                          ('https://api.openai.com/v1','synthetic-shared')])
def test_career_key_is_reused_only_for_an_openrouter_model_endpoint(monkeypatch,base,expected):
    clear(monkeypatch)
    monkeypatch.setenv('OPENROUTER_API_KEY','synthetic-shared')
    monkeypatch.setenv('CAREER_LLM_API_KEY','synthetic-career')
    if base:monkeypatch.setenv('CAREER_LLM_BASE_URL',base)
    assert SourceAPIs.from_environment(None).openrouter_key==expected


@pytest.mark.parametrize('name,value',[('CAREER_RESEARCH_MAX_TOOL_CALLS','0'),('CAREER_RESEARCH_TIMEOUT_SECONDS','21')])
def test_invalid_search_settings_fail_startup_without_echoing_values(monkeypatch,name,value):
    clear(monkeypatch)
    monkeypatch.setenv(name,value)
    with pytest.raises(ValueError) as error:SourceAPIs.from_environment(None)
    assert name in str(error.value)
