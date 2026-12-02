import asyncio
import json

import httpx
import pytest
from pydantic import BaseModel

from elo_shared import runtime
from elo_shared.model_sdk import effort_parameter, reasoning_effort


class OutlineDraft(BaseModel):
    ok: bool = True


class ChatTurn(BaseModel):
    ok: bool = True


def test_reasoning_effort_reads_first_nonblank_and_rejects_unknown(monkeypatch):
    monkeypatch.delenv('A', raising=False)
    monkeypatch.setenv('B', ' Medium ')
    assert reasoning_effort('A', 'B') == 'medium'
    assert reasoning_effort('A') is None
    monkeypatch.setenv('A', 'turbo')
    with pytest.raises(ValueError):
        reasoning_effort('A')
    assert effort_parameter(None) == {} and effort_parameter('low') == {'reasoning_effort': 'low'}


def sent_efforts(monkeypatch, schema):
    monkeypatch.setenv('ROADMAP_LLM_API_KEY', 'synthetic')
    monkeypatch.setenv('ROADMAP_LLM_REASONING_EFFORT', 'low')
    monkeypatch.setenv('ROADMAP_GENERATION_REASONING_EFFORT', 'medium')
    sent = []

    class Response:
        status_code = 200
        headers = {}

        async def aiter_bytes(self):
            yield json.dumps({'choices': [{'finish_reason': 'stop', 'message': {'content': '{"ok": true}'}}]}).encode()

    class Context:
        async def __aenter__(self):
            return Response()

        async def __aexit__(self, *_):
            return False

    def fake(client, base_url, key, timeout, payload, telemetry=None):
        sent.append(payload)
        return Context()

    monkeypatch.setattr(runtime, 'async_model_response', fake)
    model = runtime.Model(httpx.AsyncClient(), 'ROADMAP')
    asyncio.run(model.generate(schema, 'x', {}))
    return sent[0].get('reasoning_effort')


def test_roadmap_generation_uses_medium_and_other_calls_low(monkeypatch):
    assert sent_efforts(monkeypatch, OutlineDraft) == 'medium'
    assert sent_efforts(monkeypatch, ChatTurn) == 'low'
