import json

import pytest

from app.ai.adapter import AIAdapter
from app.ai.config import AISettings
from app.ai.contracts import AIInput


def unlimited():
    return AISettings(enabled=True,model='synthetic',api_key='synthetic')


def test_retired_output_limits_are_ignored(monkeypatch):
    monkeypatch.setenv('AI_MAX_OUTPUT_TOKENS','128')
    monkeypatch.setenv('CAREER_LLM_TOKEN_PARAMETER','max_completion_tokens')
    settings=AISettings.from_env()
    assert settings.context_tokens is None
    for stage in ('role_summary','goal_summary','discovery_extract'):
        payload=AIAdapter(settings,None)._payload(AIInput(stage=stage,context='{}'))
        assert {'max_tokens','max_completion_tokens'}.isdisjoint(payload)


def test_unlimited_chat_keeps_the_full_conversation():
    history=[{'role':'user' if i%2==0 else 'assistant','content':f'Turn {i}'+' career detail'*280} for i in range(29)]
    payload=AIAdapter(unlimited(),None)._payload(AIInput(stage='career_guidance',context='{}',conversation=history))
    assert json.loads(payload['messages'][1]['content'])['conversation']==history
