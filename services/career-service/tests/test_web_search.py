"""OpenAI native web search through the Responses API (synthetic transports only)."""
import asyncio
import json
import httpx
import pytest
from app.clients import search_sources
from app.clients.search_sources import SourceAPIs, SourceRateLimit, SearchBackendError, cited_line, completion_shape
from app.repositories.goals import GoalError
from app.schemas.analysis import ResearchContext
from tests.web_search import citation, response

SG=ResearchContext(role='Analyst',field='Data',location='Singapore')
ANSWER=('- The process has three interview rounds, including an SQL assessment ([example.test](https://example.test/a)).\n'
        '- Candidates report a behavioural interview with a hiring manager ([example.test](https://example.test/b)).')
MODEL='gpt-6-luna'


def answer(text=ANSWER,annotations=None,**kwargs):
    if annotations is None:
        first=text.index('([example.test](https://example.test/a))')
        second=text.index('([example.test](https://example.test/b))')
        annotations=[citation('https://example.test/a','Interview report',first,first+40),
                     citation('https://example.test/b','Second report',second,second+40),
                     citation('http://127.0.0.1/private',None,0,1)]
    return response(text,annotations,**kwargs)


def transport(reply,calls):
    def handler(request):
        calls.append(request)
        assert request.url.host=='api.openai.com'
        return reply(request) if callable(reply) else reply
    return httpx.MockTransport(handler)


def sources_for(reply,*,calls=None,api_key='synthetic-openai',search_model=MODEL,**kwargs):
    calls=[] if calls is None else calls
    async def run():
        async with httpx.AsyncClient(transport=transport(reply,calls)) as client:
            api=SourceAPIs(client,api_key=api_key,search_model=search_model,**kwargs)
            return await api.collect_query(SG,'Analyst Singapore interview'),calls
    return asyncio.run(run())


def test_request_uses_the_native_web_search_tool_and_keeps_cited_public_sources():
    seen=[]
    def reply(request):
        seen.append(json.loads(request.content))
        assert request.url.path=='/v1/responses'
        assert request.headers['Authorization']=='Bearer synthetic-openai'
        return httpx.Response(200,json=answer())
    sources,calls=sources_for(reply,max_tool_calls=2)
    assert len(calls)==1
    body=seen[0]
    assert body['model']==MODEL and 0 < body['max_output_tokens'] < 20_000
    assert body['max_tool_calls']==2 and body['store'] is False
    assert body['reasoning']=={'effort':'none'}
    assert body['tools']==[{'type':'web_search','user_location':{'type':'approximate','country':'SG','timezone':'Asia/Singapore'}}]
    assert body['instructions']==search_sources.SEARCH_PROMPT and body['input']=='Search query: Analyst Singapore interview'
    assert {'messages','provider','plugins','extra_body'}.isdisjoint(body)
    assert {s.url for s in sources}=={'https://example.test/a','https://example.test/b'}
    first=next(s for s in sources if s.url=='https://example.test/a')
    second=next(s for s in sources if s.url=='https://example.test/b')
    assert first.evidence.startswith(search_sources.SUMMARY_LABEL)
    assert 'three interview rounds' in first.evidence and 'https://' not in first.evidence and '](' not in first.evidence
    assert first.title=='Interview report' and first.source_id.startswith('openai-')
    assert 'behavioural interview with a hiring manager' in second.evidence and second.title=='Second report'


def test_search_outside_singapore_sends_no_location():
    seen=[]
    async def run():
        async with httpx.AsyncClient(transport=transport(lambda r:seen.append(json.loads(r.content)) or httpx.Response(200,json=answer()),[])) as client:
            await SourceAPIs(client,api_key='k',search_model=MODEL).collect_question_query(SG,'query')
    asyncio.run(run())
    assert seen[0]['tools']==[{'type':'web_search'}]


def test_output_text_parts_join_with_their_citations_re_offset():
    first='- One round ([a](https://example.test/a)).'
    second='- Two rounds ([b](https://example.test/b)).'
    payload=response()
    payload['output'][1]['content']=[
        {'type':'output_text','text':first,'annotations':[citation('https://example.test/a','A',first.index('('),len(first)-1)]},
        {'type':'output_text','text':second,'annotations':[citation('https://example.test/b','B',second.index('('),len(second)-1)]}]
    message=completion_shape(payload)['choices'][0]['message']
    assert message['content']==first+'\n'+second
    note=message['annotations'][1]
    assert cited_line(message['content'],note['start_index'],note['end_index'])=='Two rounds .'


def test_an_incomplete_response_is_reported_as_truncated():
    assert completion_shape(response('x',[],status='incomplete'))['choices'][0]['finish_reason']=='length'


@pytest.mark.parametrize('reply,reason',[
    (httpx.Response(404),'unavailable'),
    (httpx.Response(429,json={'error':{'code':'insufficient_quota'}}),'quota'),
    (httpx.Response(403),'access'),
    (httpx.Response(503),'unavailable'),
    (httpx.Response(200,content=b'not json'),'invalid_response'),
    (httpx.Response(200,json={'status':'failed','error':{'code':'server_error'},'output':[]}),'invalid_response'),
])
def test_failures_report_the_provider_error_after_one_request(reply,reason):
    calls=[]
    with pytest.raises(SearchBackendError) as error:sources_for(reply,calls=calls)
    assert error.value.reason==reason
    assert len(calls)==1
    if reply.status_code==503:
        assert 'temporarily unavailable' in str(error.value).casefold()


def test_response_has_a_total_deadline():
    async def slow(request):
        await asyncio.sleep(1)
        return httpx.Response(200,json=answer())
    calls=[]
    with pytest.raises(SearchBackendError) as error:sources_for(slow,calls=calls,search_timeout=0.05)
    assert error.value.reason=='timeout' and len(calls)==1


def test_close_releases_the_sdk_client():
    async def run():
        async with httpx.AsyncClient(transport=transport(httpx.Response(200,json=answer()),[])) as client:
            api=SourceAPIs(client,api_key='o',search_model=MODEL)
            await api.collect_query(SG,'query')
            sdk=api.sdk
            await api.aclose()
            assert api.sdk is None and sdk._client.is_closed and not client.is_closed
            await api.aclose()
    asyncio.run(run())


def test_transport_timeout_reports_one_failed_request():
    def timeout(request):raise httpx.ReadTimeout('synthetic',request=request)
    calls=[]
    with pytest.raises(SearchBackendError) as error:sources_for(timeout,calls=calls)
    assert error.value.reason=='timeout' and len(calls)==1


def test_rate_limits_stay_resumable():
    calls=[]
    with pytest.raises(SourceRateLimit) as error:
        sources_for(httpx.Response(429,headers={'retry-after':'9'}),calls=calls)
    assert error.value.retry_after==9 and len(calls)==1 and error.value.provider=='openai'


def test_answers_without_citations_return_no_sources():
    sources,calls=sources_for(httpx.Response(200,json=answer(text='Nothing.',annotations=[])))
    assert sources==[] and len(calls)==1


def test_missing_key_reports_unconfigured_search():
    calls=[]
    with pytest.raises(GoalError,match='CAREER_RESEARCH_API_KEY'):
        sources_for(httpx.Response(500),api_key='',calls=calls)
    assert calls==[]


def test_configured_url_cap_limits_results():
    sources,_=sources_for(httpx.Response(200,json=answer()),max_urls=1)
    assert len(sources)==1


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
    for name in ('CAREER_RESEARCH_MODEL','CAREER_RESEARCH_API_KEY','OPENROUTER_API_KEY',
                 'CAREER_LLM_API_KEY','CAREER_LLM_BASE_URL','CAREER_LLM_MODEL',
                 'CAREER_RESEARCH_MAX_TOOL_CALLS','CAREER_RESEARCH_TIMEOUT_SECONDS','CAREER_RESEARCH_REASONING_EFFORT'):
        monkeypatch.delenv(name,raising=False)


def test_environment_loads_configured_search_settings(monkeypatch):
    clear(monkeypatch)
    monkeypatch.setenv('CAREER_RESEARCH_API_KEY','synthetic-research')
    monkeypatch.setenv('CAREER_RESEARCH_MODEL','gpt-6-luna-mini')
    monkeypatch.setenv('CAREER_RESEARCH_REASONING_EFFORT','low')
    monkeypatch.setenv('CAREER_RESEARCH_MAX_TOOL_CALLS','4')
    monkeypatch.setenv('CAREER_RESEARCH_TIMEOUT_SECONDS','15')
    api=SourceAPIs.from_environment(None)
    assert api.api_key=='synthetic-research'
    assert (api.search_model,api.max_tool_calls,api.search_timeout)==('gpt-6-luna-mini',4,15)
    assert api.provider=='openai'
    assert api.search_payload('system','user','ALL',max_tool_calls=1)['reasoning']=={'effort':'low'}


@pytest.mark.parametrize('research_model',[None,''])
def test_environment_defaults_to_luna_independently_of_the_career_model(monkeypatch,research_model):
    clear(monkeypatch)
    monkeypatch.setenv('CAREER_RESEARCH_API_KEY','synthetic-research')
    monkeypatch.setenv('CAREER_LLM_MODEL','@preset/synthetic-career')
    if research_model is not None:monkeypatch.setenv('CAREER_RESEARCH_MODEL',research_model)
    api=SourceAPIs.from_environment(None)
    assert (api.search_model,api.max_tool_calls,api.search_timeout)==(MODEL,3,15)
    assert api.configured


@pytest.mark.parametrize('model',['openai/gpt-6-luna','@preset/example',MODEL+':online'])
def test_environment_rejects_provider_prefixed_model_ids(monkeypatch,model):
    clear(monkeypatch)
    monkeypatch.setenv('CAREER_RESEARCH_MODEL',model)
    with pytest.raises(ValueError,match='CAREER_RESEARCH_MODEL must be an OpenAI model ID'):
        SourceAPIs.from_environment(None)


@pytest.mark.parametrize('base,research,expected',[
    ('https://api.openai.com/v1','','synthetic-career'),
    ('https://api.openai.com/v1/','synthetic-research','synthetic-research'),
    ('https://openrouter.ai/api/v1','',''),
    ('https://openrouter.ai/api/v1','synthetic-research','synthetic-research')])
def test_career_key_is_reused_only_for_an_openai_model_endpoint(monkeypatch,base,research,expected):
    clear(monkeypatch)
    monkeypatch.setenv('OPENROUTER_API_KEY','synthetic-shared')
    monkeypatch.setenv('CAREER_LLM_API_KEY','synthetic-career')
    monkeypatch.setenv('CAREER_LLM_BASE_URL',base)
    if research:monkeypatch.setenv('CAREER_RESEARCH_API_KEY',research)
    assert SourceAPIs.from_environment(None).api_key==expected


@pytest.mark.parametrize('name,value',[('CAREER_RESEARCH_MAX_TOOL_CALLS','0'),('CAREER_RESEARCH_TIMEOUT_SECONDS','21')])
def test_invalid_search_settings_fail_startup_without_echoing_values(monkeypatch,name,value):
    clear(monkeypatch)
    monkeypatch.setenv(name,value)
    with pytest.raises(ValueError) as error:SourceAPIs.from_environment(None)
    assert name in str(error.value)
