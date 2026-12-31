import asyncio
import json

import httpx
import pytest

from app.feedback.agent import RunStopped
from app.feedback.catalogue import EARLIER, PRESETS
from app.feedback.live import live_investigation


def call(call_id, name, **args):
    return {'id': call_id, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(args)}}


def envelope(message):
    choice = {'finish_reason': 'tool_calls' if 'tool_calls' in message else 'stop',
              'message': {'role': 'assistant', 'reasoning_content': 'never replay this', **message}}
    return httpx.Response(200, json={'choices': [choice], 'usage': {
        'prompt_tokens': 123, 'completion_tokens': 45, 'custom_private_data': 'ignored'}})


def test_flash_protocol_only_sends_the_bundled_case_and_curated_facts():
    area = 'notifications'
    terms = ['delete', 'return']
    requests = []
    calls = [
        call('f1', 'search_similar_feedback', area=area, terms=terms, days=30),
        call('f2', 'search_issues', area=area, terms=terms),
        call('f3', 'lookup_product_behavior', area=area, topic='restore'),
    ]
    exact = [call('f4', 'get_issue', issue_id='DEMO-17')]

    async def fake(request):
        assert str(request.url) == 'https://api.deepseek.com/chat/completions'
        assert request.method == 'POST'
        assert request.headers['authorization'] == 'Bearer synthetic-key'
        data = json.loads(request.content)
        assert data['thinking'] == {'type': 'disabled'} and data['model'] == 'deepseek-flash'
        assert len(data['tools']) == 4
        assert data['max_tokens'] == 1000
        assert json.loads(data['messages'][1]['content']) == {'area': area, 'text': PRESETS[0][1]}
        assert all(item not in request.content.decode() for _, item in EARLIER)
        assert 'never replay this' not in str(data)
        requests.append(data)
        if len(requests) == 1:
            return envelope({'content': None, 'tool_calls': calls})
        if len(requests) == 2:
            assert data['messages'][2]['tool_calls'] == calls
            observations = data['messages'][3:]
            assert [m['tool_call_id'] for m in observations] == ['f1', 'f2', 'f3']
            assert json.loads(observations[0]['content'])['count'] == 2
            return envelope({'tool_calls': exact})
        assert data['messages'][-2]['tool_calls'] == exact
        assert data['messages'][-1]['tool_call_id'] == 'f4'
        assert json.loads(data['messages'][-1]['content'])['revision'] == 1
        return envelope({'content': json.dumps({
            'area': area, 'category': 'restore', 'action': 'link_issue', 'severity': 'medium',
            'evidence_ids': ['report', 'similar', 'issues', 'fact:restore', 'DEMO-17'],
            'uncertainty': 'unverified', 'missing_information': 'none',
            'target': 'DEMO-17', 'target_revision': 1,
        })})

    result = asyncio.run(live_investigation('synthetic-key', transport=httpx.MockTransport(fake)))
    assert len(requests) == 3 and result['proposal']['target'] == 'DEMO-17'
    assert result['trace'][0]['usage'] == {'prompt_tokens': 123, 'completion_tokens': 45}
    assert all(value not in str(result) for value in ('synthetic-key', 'never replay this', 'custom_private_data'))


@pytest.mark.parametrize('status', [
    401, 429, 503, 302, 'timeout', 'malformed', 'oversize', 'no tools', 'embedded error', 'wrong role',
])
def test_live_failures_are_bounded_and_never_switch_providers(status):
    calls = []

    def fail(request):
        calls.append(request.url.host)
        if status == 'timeout':
            raise httpx.ReadTimeout('private error')
        if status in ('malformed', 'oversize'):
            return httpx.Response(200, content=b'private error' * (6000 if status == 'oversize' else 1))
        if status in ('embedded error', 'wrong role'):
            response = envelope({'tool_calls': [call('unexpected', 'search_issues', area='notifications',
                                                      terms=['delete', 'return'])]}).json()
            if status == 'embedded error':
                response['error'] = {'message': 'private error'}
            else:
                response['choices'][0]['message']['role'] = 'user'
            return httpx.Response(200, json=response)
        if status == 'no tools':
            return envelope({'content': json.dumps({
                'area': 'notifications', 'category': 'restore', 'action': 'clarify', 'severity': 'medium',
                'evidence_ids': ['report'], 'uncertainty': 'insufficient', 'missing_information': 'reproduction',
                'target': None, 'target_revision': None,
            })})
        return httpx.Response(status, text='private error', headers={'Location': 'https://example.test'})

    with pytest.raises(RunStopped) as stopped:
        asyncio.run(live_investigation('synthetic-key', transport=httpx.MockTransport(fail)))
    assert calls == ['api.deepseek.com']
    assert 'private error' not in str(stopped.value)
    if status == 401:
        assert stopped.value.reason == 'Provider authentication failed'
    if status == 429:
        assert stopped.value.reason == 'Provider rate limited'
    if status == 'no tools':
        assert 'no successful tool calls' in stopped.value.reason
