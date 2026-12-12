import asyncio
import json

import httpx
import pytest

from app.clients.decisions import MAX_RESPONSE_BYTES, OPENAI_BASE_URL, DecisionsClient, DecisionsVerdict


def classify(monkeypatch, response):
    monkeypatch.setenv('ROADMAP_DECISIONS_API_KEY','synthetic')
    data={'latest_user_message':'Plan next week','accessible_ranges':[]}

    def handler(request):
        assert request.method=='POST' and str(request.url)==OPENAI_BASE_URL+'/decisions'
        assert request.headers['authorization']=='Bearer synthetic'
        body=json.loads(request.content)
        assert body['model']=='gpt-6-luna' and request.extensions['timeout']['read']==5
        assert body['input'][0]['content']==[{'type':'input_json','data':data}]
        assert [(q['type'],q['name']) for q in body['questions']]==[('choice','next_week_request'),('choice','curation_access')]
        if isinstance(response,Exception):
            raise response
        return response

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await DecisionsClient(client).classify(data,chat=True)
    return asyncio.run(run())


@pytest.mark.parametrize('week,access,expected',[
    (0.9,0.6,DecisionsVerdict(True,True)),
    (0.89,0.59,DecisionsVerdict()),
    (True,0.8,DecisionsVerdict(False,True)),
    (0.94,1.1,DecisionsVerdict(True,False)),
])
def test_decisions_checks_each_answer_and_uses_the_lower_score(monkeypatch,week,access,expected):
    answers=[{'type':'choice','name':'curation_access','choice':'outside_access','confidence':access},
             {'type':'choice','name':'next_week_request','choice':'plan_next_week','confidence':1,
              'probabilities':[{'value':'plan_next_week','probability':week}]}]
    assert classify(monkeypatch,httpx.Response(200,json={'answers':answers}))==expected


@pytest.mark.parametrize('response',[
    httpx.Response(200,json={'answers':[{'name':'next_week_request','type':'refusal'}]}),
    httpx.Response(200,json={'answers':[{'name':'next_week_request','type':'choice','choice':'plan_next_week','confidence':1}]*2}),
    httpx.Response(200,json={'error':{'code':429}}),
    httpx.Response(200,content=b'{'),
    httpx.Response(200,content=b' '*MAX_RESPONSE_BYTES+b'{}'),
    httpx.Response(503),
    httpx.ReadTimeout('Timed out'),
    httpx.ConnectError('Offline'),
])
def test_unusable_decisions_return_no_verdict(monkeypatch,response):
    assert classify(monkeypatch,response)==DecisionsVerdict()


@pytest.mark.parametrize('name,value',[
    ('BASE_URL','http://example.test'),('BASE_URL','https://user:password@example.test'),
    ('BASE_URL','https://example.test?key=bad'),('BASE_URL','https://example.test#bad'),
    ('BASE_URL','https://example.test:invalid'),('TIMEOUT_SECONDS','0'),('TIMEOUT_SECONDS','16'),('TIMEOUT_SECONDS','1.2'),
])
def test_provider_configuration_is_validated(monkeypatch,name,value):
    monkeypatch.setenv('ROADMAP_DECISIONS_'+name,value)
    with pytest.raises(RuntimeError,match='ROADMAP_DECISIONS_'+name):
        DecisionsClient(None)


def test_unconfigured_client_skips_http_and_reuses_only_an_openai_key(monkeypatch):
    monkeypatch.setenv('ROADMAP_LLM_API_KEY','synthetic-llm')
    monkeypatch.setenv('ROADMAP_LLM_BASE_URL','https://openrouter.ai/api/v1')
    client=DecisionsClient(None)
    assert not client.configured
    assert asyncio.run(client.classify({'latest_user_message':'hello'},chat=True))==DecisionsVerdict()
    monkeypatch.setenv('ROADMAP_LLM_BASE_URL',OPENAI_BASE_URL+'/')
    assert DecisionsClient(None).api_key=='synthetic-llm'
    monkeypatch.setenv('ROADMAP_DECISIONS_BASE_URL','https://example.test/v1')
    assert not DecisionsClient(None).configured
    monkeypatch.setenv('ROADMAP_DECISIONS_API_KEY','synthetic-direct')
    assert DecisionsClient(None).api_key=='synthetic-direct'
