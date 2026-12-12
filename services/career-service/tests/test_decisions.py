import asyncio
import json

import httpx
import pytest

from app.clients.decisions import DecisionsClient, DecisionsVerdict


def choice(name, value, confidence=0.9, **extra):
    return {'type': 'choice', 'name': name, 'choice': value, 'confidence': confidence, **extra}


@pytest.fixture
def classify(monkeypatch):
    monkeypatch.setenv('CAREER_DECISIONS_API_KEY', 'synthetic-decisions-key')

    def run(message, answers):
        requests = []

        def respond(request):
            requests.append(json.loads(request.content))
            return httpx.Response(200, json={'answers': answers})

        async def request():
            async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as http:
                return await DecisionsClient(http).classify(message)

        verdict = asyncio.run(request())
        payload, = requests
        return verdict, payload

    return run


@pytest.mark.parametrize('message,plan_question', [
    ('What do I get with Free?', 'free'),
    ('What comes with the paid version?', 'premium'),
    ('How do Free and Premium compare?', 'comparison'),
    ('How many roadmap weeks does Premium include?', 'detail'),
    ('Sure', 'affirmative'),
    ('Can we use my free time to study?', 'other'),
])
def test_subscription_choice_is_requested_and_returned(classify, message, plan_question):
    verdict, payload = classify(message, [choice('message_kind', 'other'), choice('next_week_request', 'other'),
        choice('plan_question', plan_question)])

    assert verdict == DecisionsVerdict(False, False, plan_question)
    assert payload['prompt_cache_key'] == 'career-pip-decisions-v3'
    assert [question['name'] for question in payload['questions']] == ['message_kind', 'next_week_request', 'plan_question']
    subscription_question = payload['questions'][2]
    assert subscription_question['type'] == 'choice'
    assert [item['value'] for item in subscription_question['choices']] == [
        'free', 'premium', 'comparison', 'detail', 'affirmative', 'other',
    ]


@pytest.mark.parametrize('subscription_answers', [
    [],
    [choice('plan_question', 'premium', 0.89)],
    [choice('plan_question', 'premium', probabilities=[{'value': 'premium', 'probability': 0.89}])],
    [choice('plan_question', 'premium', None)],
    [choice('plan_question', 'unknown')],
    [choice('plan_question', 'free'), choice('plan_question', 'premium')],
    [{'type': 'refusal', 'name': 'plan_question'}],
])
def test_unusable_subscription_choice_preserves_existing_decisions(classify, subscription_answers):
    verdict, _ = classify('Synthetic message', [choice('message_kind', 'page_help', 0.6),
        choice('next_week_request', 'plan_next_week'), *subscription_answers])

    assert verdict == DecisionsVerdict(True, True)
