"""Pip's workspace routing: whitelisted destinations, model output validation and the keyword fallback (synthetic data)."""
import asyncio
import json
from types import SimpleNamespace as NS
import httpx
import pytest
from fastapi.testclient import TestClient
from elo_shared.persona import PIP_VOICE
from app.ai.adapter import AIAdapter
from app.ai.config import AISettings
from app.ai.contracts import AIInput, Message
from app.ai.errors import AIError
from app.ai.pip_route import PipRoute
from app.main import create_app
from app.schemas.pip import DESTINATIONS, PipTarget
from app.workflows import pip_route

OWNER = '11111111-1111-4111-8111-111111111111'
ROUTE = '/api/v1/career/pip/route'
AUTH = {'Authorization': 'Bearer synthetic'}
WHITELIST = {'/dashboard', '/career-goal', '/career-goal/interview', '/career-goal/role', '/cv', '/roadmap', '/jobs', '/chats-socials',
    '/calendar', '/profile', '/settings', '/profile/billing', '/career-goal/chat', '/career-goal/discovery', '/roadmap?chat=1'}


def profile(request):
    if not request.headers.get('authorization'):
        return httpx.Response(401)
    return httpx.Response(200, json={'id': OWNER, 'email_verified': True} if request.url.path.endswith('/session') else {'onboarding_complete': True})


class FakeAI:
    def __init__(self, output=None, error=None, delay=0):
        self.output, self.error, self.delay, self.calls = output, error, delay, []

    async def generate(self, request, operation, **kwargs):
        self.calls.append((request, operation))
        if self.delay: await asyncio.sleep(self.delay)
        if self.error: raise self.error
        return NS(data=self.output)


def client(ai=None):
    return TestClient(create_app(ai=ai, profile_client=httpx.AsyncClient(base_url='http://profile.test', transport=httpx.MockTransport(profile))))


def ask(ai, message):
    with client(ai) as http:
        return http.post(ROUTE, json={'message': message}, headers=AUTH)


def routed(response):
    body = response.json()
    assert body.pop('chat')['id']
    return body


def test_route_requires_a_signed_in_user():
    with client(FakeAI(PipRoute(target='jobs', reply='Let’s find openings.'))) as http:
        assert http.post(ROUTE, json={'message': 'Find me jobs'}).status_code == 401


@pytest.mark.parametrize('body', [{'message': ''}, {'message': '   '}, {'message': 'x' * 1001}, {}, {'message': 'Jobs', 'href': '/admin'}])
def test_invalid_messages_are_rejected(body):
    ai = FakeAI(PipRoute(target='jobs', reply='Let’s find openings.'))
    with client(ai) as http:
        assert http.post(ROUTE, json=body, headers=AUTH).status_code == 422
    assert not ai.calls


@pytest.mark.parametrize('target,kind,href', [('career_goal_chat', 'chat', '/career-goal/chat'), ('roadmap_adviser_chat', 'chat', '/roadmap?chat=1'),
    ('jobs', 'page', '/jobs'), ('about_the_role', 'page', '/career-goal/role')])
def test_model_routes_to_each_kind_with_whitelisted_links(target, kind, href):
    ai = FakeAI(PipRoute(target=target, reply='Here is the right place for that.'))
    response = ask(ai, '  I need some help with my plans  ')
    assert response.status_code == 200
    assert routed(response) == {'reply': 'Here is the right place for that.',
        'destination': {'kind': kind, 'target': target, 'href': href, 'label': DESTINATIONS[PipTarget(target)].label}}
    request, operation = ai.calls[0]
    assert request.stage == operation.stage == 'pip_route' and operation.owner == OWNER
    assert request.conversation == [Message(role='user', content='I need some help with my plans')] and not request.context


def test_unknown_model_target_falls_back_to_keywords():
    response = ask(FakeAI(NS(target='admin_panel', reply='Opening /admin for you.')), 'Help me prepare for my interview')
    assert response.json()['destination']['target'] == 'interview_preparation'
    assert response.json()['destination']['href'] == '/career-goal/interview' and '/admin' not in response.text


def test_provider_output_with_an_invalid_target_or_href_is_rejected_then_falls_back():
    async def check(content):
        def handler(request):
            return httpx.Response(200, json={'choices': [{'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': json.dumps(content)}}]})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            adapter = AIAdapter(AISettings(enabled=True, model='fixture-model', api_key='fixture-only-secret'), http)
            return await pip_route.route(NS(app=NS(state=NS(ai=adapter))), OWNER, 'Which jobs are open right now?')
    for content in ({'target': 'admin_panel', 'reply': 'Opening it.'}, {'target': 'jobs', 'reply': 'Opening it.', 'href': 'https://evil.test'}):
        view, _ = asyncio.run(check(content))
        assert view.destination == DESTINATIONS[PipTarget.jobs] and view.reply == 'I’ll take you to Search Jobs.'
    view, _ = asyncio.run(check({'target': 'billing', 'reply': 'Let’s look at Premium.'}))
    assert view.destination.href == '/profile/billing' and view.reply == 'Let’s look at Premium.'


@pytest.mark.parametrize('error', [AIError('unavailable', True), AIError('not_configured'), AIError('rate_limited', True)])
def test_model_failure_uses_the_keyword_fallback(error):
    response = ask(FakeAI(error=error), 'I want to plan my study roadmap')
    assert response.status_code == 200
    assert routed(response) == {'reply': 'Let’s continue in your roadmap chat.', 'destination': DESTINATIONS[PipTarget.roadmap_adviser_chat].model_dump(mode='json')}


def test_unconfigured_model_still_routes():
    with client() as http:
        response = http.post(ROUTE, json={'message': 'How much does Premium cost?'}, headers=AUTH)
    assert response.status_code == 200 and response.json()['destination']['target'] == 'billing'


def test_a_slow_model_is_awaited():
    response = ask(FakeAI(PipRoute(target='jobs', reply='Here are jobs.'), delay=0.05), 'Update my CV')
    assert response.json()['destination']['target'] == 'jobs'


def test_no_match_or_null_model_target_returns_no_destination():
    for ai in (FakeAI(error=AIError('unavailable', True)), FakeAI(PipRoute(target=None, reply='Not sure.'))):
        body = routed(ask(ai, 'What is the weather like?'))
        assert body == {'reply': pip_route.NO_MATCH, 'destination': None}


@pytest.mark.parametrize('message,target', [('Book a coffee chat with an expert', 'chats_socials'), ('I am not sure what career suits me', 'career_discovery_chat'),
    ('Change my career goal', 'career_goal_chat'), ('Show my calendar', 'calendar'), ('Change my password', 'profile'), ('How is my progress?', 'dashboard'),
    ('What skills am I missing?', 'skills_profile'), ('What is the salary?', 'about_the_role'), ('Open settings', 'settings'),
    ('replan my week 1', 'roadmap_adviser_chat'), ('Re-plan this week', 'roadmap_adviser_chat'), ('Can I reschedule week 2?', 'roadmap_adviser_chat'),
    ('Buy an extra week so I can replan', 'billing')])
def test_keyword_fallback_targets(message, target):
    assert pip_route.keyword_route(message).destination.target == target


def test_destinations_come_only_from_the_whitelist():
    assert set(DESTINATIONS) == set(PipTarget)
    assert {d.href for d in DESTINATIONS.values()} == WHITELIST
    assert {d.kind for d in DESTINATIONS.values() if d.href.startswith(('/career-goal/chat', '/career-goal/discovery', '/roadmap?'))} == {'chat'}
    assert 'href' not in PipRoute.model_json_schema()['properties']


def test_prompt_uses_pip_voice_and_names_every_target():
    payload = AIAdapter(AISettings(), None)._payload(AIInput(stage='pip_route', conversation=[Message(role='user', content='Help')]))
    system = payload['messages'][0]['content']
    assert system.startswith(PIP_VOICE) and all(f'{target.value}:' in system for target in PipTarget)
