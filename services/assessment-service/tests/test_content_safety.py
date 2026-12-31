"""Skills Helper safety with synthetic providers and in-memory conversations."""
import asyncio
import json
import logging
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from elo_shared.content_safety import EXPLICIT_CONTENT, LEGAL_ADVICE, safety_reply
from elo_shared.runtime import MemoryStore

from app.decisions import DecisionsClient
from app.main import create_app
from tests.test_assessment import H, Sources, finish
from tests.test_skill_profile import Adviser, MemoryChats, _chat, _history

OPENAI = 'https://api.openai.com/v1'


def predicates(explicit=0, legal=0):
    return [{'type': 'predicate', 'name': EXPLICIT_CONTENT, 'probability': explicit},
            {'type': 'predicate', 'name': LEGAL_ADVICE, 'probability': legal}]


def test_defaults_and_explicit_provider_settings(monkeypatch):
    client = DecisionsClient(None)
    assert (client.model, client.base_url, client.timeout_seconds) == ('gpt-6-luna', OPENAI, 5)
    assert not client.configured
    monkeypatch.setenv('ASSESSMENT_DECISIONS_MODEL', ' synthetic-model ')
    monkeypatch.setenv('ASSESSMENT_DECISIONS_BASE_URL', 'https://decisions.example.org/v1/')
    monkeypatch.setenv('ASSESSMENT_DECISIONS_API_KEY', ' synthetic-decisions ')
    monkeypatch.setenv('ASSESSMENT_DECISIONS_TIMEOUT_SECONDS', '15')
    client = DecisionsClient(None)
    assert (client.model, client.base_url, client.timeout_seconds) == ('synthetic-model', 'https://decisions.example.org/v1', 15)
    assert client.api_key == 'synthetic-decisions'


@pytest.mark.parametrize('decisions_url,model_url,reuse', [
    (OPENAI, OPENAI, True),
    (OPENAI + '/', 'https://API.OPENAI.COM:443/v1/', True),
    (OPENAI, 'https://openrouter.ai/api/v1', False),
    (OPENAI, 'https://api.openai.com/v1?other', False),
    ('https://api.openai.com.example.org/v1', OPENAI, False),
    ('https://api.openai.com:444/v1', OPENAI, False),
    (OPENAI + '//', OPENAI, False),
])
def test_key_reuse_requires_two_exact_openai_urls(monkeypatch, decisions_url, model_url, reuse):
    monkeypatch.setenv('ASSESSMENT_LLM_BASE_URL', model_url)
    monkeypatch.setenv('ASSESSMENT_LLM_API_KEY', 'synthetic-llm')
    monkeypatch.setenv('ASSESSMENT_DECISIONS_BASE_URL', decisions_url)
    monkeypatch.setenv('ASSESSMENT_DECISIONS_API_KEY', ' ')
    assert DecisionsClient(None).api_key == ('synthetic-llm' if reuse else '')
    monkeypatch.setenv('ASSESSMENT_DECISIONS_API_KEY', 'synthetic-dedicated')
    assert DecisionsClient(None).api_key == 'synthetic-dedicated'


@pytest.mark.parametrize('name,invalid', [
    ('TIMEOUT_SECONDS', '0'), ('TIMEOUT_SECONDS', '16'), ('TIMEOUT_SECONDS', '1.5'),
    ('BASE_URL', 'http://api.openai.com/v1'), ('BASE_URL', 'https://user:synthetic@example.org/v1'),
    ('BASE_URL', OPENAI + '?q=1'), ('BASE_URL', OPENAI + '#fragment'), ('BASE_URL', 'https://example.org:bad/v1'),
])
def test_invalid_settings_fail_without_echoing_credentials(monkeypatch, name, invalid):
    setting = 'ASSESSMENT_DECISIONS_' + name
    monkeypatch.setenv(setting, invalid)
    with pytest.raises(RuntimeError, match=setting) as failure:
        DecisionsClient(None)
    assert 'synthetic' not in str(failure.value)


def test_local_filter_leaves_saved_conversation_unchanged_and_allows_career_and_technical_questions():
    model, chats = Adviser(), MemoryChats()
    with TestClient(create_app(MemoryStore(), Sources(), model, chats)) as client:
        http = client.app.state.decisions.client
        assert not http.is_closed
        client.post('/api/v1/assessments', headers=H, json={
            'mutation_id': str(uuid4()), 'expected_version': 0, 'allow_partial': True})
        assert finish(client)['operation']['status'] == 'succeeded'
        question = 'Can Python help me become a paralegal?'
        allowed = _chat(client, 'Python', question).json()
        assert allowed['reply'] == 'Synthetic reply.'
        assert allowed['saved'] is True
        before = _history(client, 'Python')
        for message, category in [('Explain OnlyFans jobs.', EXPLICIT_CONTENT), ('Is my NDA enforceable?', LEGAL_ADVICE)]:
            response = _chat(client, 'Python', message)
            assert response.status_code == 200
            assert response.json() == {'reply': safety_reply(category), 'evidence': None}
            assert _history(client, 'Python') == before and len(model.chats) == 1
        follow_up = 'How can I learn penetration testing?'
        assert _chat(client, 'Python', follow_up).json()['reply'] == 'Synthetic reply.'
        assert [turn['text'] for turn in model.chats[-1]['conversation']] == [question, 'Synthetic reply.', follow_up]
    assert http.is_closed


def test_decisions_blocks_before_model_or_evaluation_readiness(monkeypatch, caplog):
    monkeypatch.setenv('ASSESSMENT_DECISIONS_API_KEY', 'synthetic-decisions')
    model, chats = Adviser(), MemoryChats()
    model.configured = False
    responses = iter([predicates(explicit=1), predicates(legal=1), [{'type': 'refusal'}], predicates()])
    requests = []

    def provider(request):
        requests.append(request)
        return httpx.Response(200, json={'answers': next(responses)})

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as http:
            decisions = DecisionsClient(http)
            with TestClient(create_app(MemoryStore(), Sources(), model, chats, decisions=decisions)) as client:
                for category in [EXPLICIT_CONTENT, LEGAL_ADVICE, EXPLICIT_CONTENT]:
                    response = _chat(client, 'Python', 'Synthetic message from user@example.org.')
                    assert response.status_code == 200
                    assert response.json() == {'reply': safety_reply(category), 'evidence': None}
                assert _chat(client, 'Python', 'How do I learn Python?').status_code == 503
                assert not chats.rows and not model.chats

    with caplog.at_level(logging.INFO):
        asyncio.run(run())
    assert len(requests) == 4
    first = requests[0]
    assert first.method == 'POST' and str(first.url) == OPENAI + '/decisions'
    assert first.headers['Authorization'] == 'Bearer synthetic-decisions'
    payload = json.loads(first.content)
    assert payload['input'][0]['content'][0]['data'] == {'latest_user_message': 'Synthetic message from [EMAIL].'}
    assert {q['name'] for q in payload['questions']} == {EXPLICIT_CONTENT, LEGAL_ADVICE}
    assert 'service=assessment surface=skill_chat category=explicit_content source=decisions_refusal' in caplog.text
    assert 'Synthetic message' not in caplog.text and 'user@example.org' not in caplog.text
    assert 'synthetic-decisions' not in caplog.text
    usage = [json.loads(r.message.removeprefix('model_usage ')) for r in caplog.records if r.message.startswith('model_usage ')]
    assert len(usage) == 4 and all(event['stage'] == 'skill_chat_safety' for event in usage)


@pytest.mark.parametrize('failure', ['timeout', 'malformed', 'provider_error', 'redirect'])
def test_unavailable_decisions_falls_back_to_local_rules(monkeypatch, failure):
    monkeypatch.setenv('ASSESSMENT_DECISIONS_API_KEY', 'synthetic')

    def provider(request):
        if failure == 'timeout':
            raise httpx.ReadTimeout('Timeout', request=request)
        if failure == 'malformed':
            return httpx.Response(200, json={'answers': predicates()[:1]})
        if failure == 'provider_error':
            return httpx.Response(200, json={'error': {'code': 503}, 'answers': predicates()})
        return httpx.Response(302, headers={'Location': 'https://elsewhere.example.org'})

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(provider), follow_redirects=True) as http:
            client = DecisionsClient(http)
            verdict = await client.check_safety('Can I sue my employer?')
            assert (verdict.category, verdict.source) == (LEGAL_ADVICE, 'fallback')
            assert not (await client.check_safety('How can I prepare for law school?')).blocked

    asyncio.run(run())
