import asyncio
import json
from typing import get_args

import httpx
import pytest

from app.feedback.catalogue import DECISIONS_CASES
from app.feedback.decisions import ScreeningStopped, screen
from app.schemas.feedback_review import Screening


def answer():
    return {'model': 'gpt-6-luna', 'answers': [
        {'type': 'predicate', 'name': 'requires_restriction', 'probability': 0.02},
        {'type': 'predicate', 'name': 'troubleshooting_only', 'probability': 0.98},
    ], 'usage': {'input_tokens': 125, 'output_tokens': 0, 'total_tokens': 125, 'extra': 'private'}}


def cleared(case='notification'):
    return asyncio.run(screen(case, 'synthetic-only', transport=httpx.MockTransport(
        lambda _: httpx.Response(200, json=answer()))))


@pytest.mark.parametrize('case', ['notification', 'swipe', 'cv', 'linkedin', 'calendar'])
def test_one_fixed_openai_post_without_tools_conversation_or_personal_context(case, monkeypatch):
    monkeypatch.setenv('OPENAI_BASE_URL', 'https://untrusted.invalid')
    monkeypatch.setenv('CAREER_DECISIONS_BASE_URL', 'https://untrusted.invalid')
    seen = []

    def capture(request):
        assert request.method == 'POST' and str(request.url) == 'https://api.openai.com/v1/decisions'
        assert request.headers['authorization'] == 'Bearer synthetic-only'
        assert 'cookie' not in request.headers
        data = json.loads(request.content)
        area, text = DECISIONS_CASES[case]
        assert set(data) == {'model', 'input', 'questions'} and data['model'] == 'gpt-6-luna'
        assert data['input'] == [{'role': 'user', 'type': 'message', 'content': [
            {'type': 'input_json', 'data': {'area': area, 'report': text}},
        ]}]
        assert {q['name'] for q in data['questions']} == {'troubleshooting_only', 'requires_restriction'}
        assert all(q['type'] == 'predicate' for q in data['questions'])
        seen.append(data)
        return httpx.Response(200, json=answer())

    result = asyncio.run(screen(case, 'synthetic-only', transport=httpx.MockTransport(capture)))
    assert len(seen) == 1
    assert result.model_dump() == {'case': case, 'model': 'gpt-6-luna', 'troubleshooting_only': 0.98,
                                   'requires_restriction': 0.02, 'input_tokens': 125, 'output_tokens': 0}
    assert set(get_args(Screening.model_fields['case'].annotation)) == set(DECISIONS_CASES)


@pytest.mark.parametrize('case,key', [
    ('notification', ''), ('notification', 'fake\nbad'), ('notification', 'x' * 257),
    ('read_my_cv', 'synthetic-only'), ('https://test.invalid', 'synthetic-only'),
    ('I pressed × on one notification. It disappeared, then came back.', 'synthetic-only'),
])
def test_no_arbitrary_input_or_blank_key(case, key):
    def never(_):
        pytest.fail('No request allowed')

    with pytest.raises(ScreeningStopped):
        asyncio.run(screen(case, key, transport=httpx.MockTransport(never)))


@pytest.mark.parametrize('fault', [
    'risk', 'uncertain', 'ambiguous', 'refusal', 'missing', 'duplicate', 'renamed', 'wrong_type',
    'unexpected_action', 'true', 'nan', 'infinity', 'negative', 'high', 'string', 'malformed', 'body_size',
    'wrong_model', 'error', 'usage', 'duplicate_key', 'encoding', 'timeout', 'connection', 302, 401, 403, 429, 503,
])
def test_no_clearance_on_failure_ambiguous_or_unsafe_response(fault):
    seen = []

    def fake(request):
        seen.append(request.url.host)
        if isinstance(fault, int):
            return httpx.Response(fault, headers={'Location': 'https://untrusted.invalid'}, text='private')
        if fault == 'timeout':
            raise httpx.ReadTimeout('private')
        if fault == 'connection':
            raise httpx.ConnectError('private')
        if fault == 'body_size':
            return httpx.Response(200, content=b' ' * 16384 + json.dumps(answer()).encode())
        if fault == 'malformed':
            return httpx.Response(200, content=b'private')
        if fault == 'duplicate_key':
            return httpx.Response(200, content=b'{"answers":[],' + json.dumps(answer())[1:].encode())
        if fault == 'encoding':
            return httpx.Response(200, content=b'private', headers={'Content-Encoding': 'unexpected'})
        data = answer()
        results = data['answers']
        values = {'true': True, 'nan': float('nan'), 'infinity': float('inf'), 'negative': -1,
                  'high': 2.5, 'string': '1', 'uncertain': 0.94}
        if fault in values:
            results[1]['probability'] = values[fault]
        elif fault in ('risk', 'ambiguous'):
            results[0]['probability'] = 0.99 if fault == 'risk' else 0.06
        elif fault == 'refusal':
            results[1] = {'name': 'troubleshooting_only', 'type': 'refusal'}
        elif fault == 'missing':
            results.pop(0)
        elif fault == 'duplicate':
            results[0] = results[1].copy()
        elif fault == 'renamed':
            results[0]['name'] = 'some_other_check'
        elif fault == 'wrong_type':
            results[1]['type'] = 'choice'
        elif fault == 'unexpected_action':
            results[0]['tool_calls'] = ['private']
        elif fault == 'wrong_model':
            data['model'] = 'other'
        elif fault == 'usage':
            data['usage']['input_tokens'] = True
        elif fault == 'error':
            data['error'] = {'message': 'private'}
        return httpx.Response(200, content=json.dumps(data).encode())

    with pytest.raises(ScreeningStopped) as stop:
        asyncio.run(screen('notification', 'synthetic-only', transport=httpx.MockTransport(fake)))
    assert seen == ['api.openai.com']
    assert 'private' not in str(stop.value) and 'synthetic-only' not in str(stop.value)
