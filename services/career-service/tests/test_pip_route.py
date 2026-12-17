"""Pip's workspace helper: page guides, live facts, whitelisted destinations and the keyword fallback (synthetic data)."""
import asyncio
import json
import os
from types import SimpleNamespace as NS
from uuid import uuid4
import httpx
import pytest
from fastapi.testclient import TestClient
from pymongo import MongoClient
from elo_shared.persona import CHAT_FORMAT, PIP_VOICE
from app.ai.adapter import AIAdapter
from app.ai.config import AISettings
from app.ai.contracts import AIInput, Message
from app.ai.errors import AIError
from app.ai.pip_route import PipRoute
from app.clients.decisions import DecisionsClient, DecisionsError
from app.confirmation.service import CvConfirmationService
from app.dev_sample import save_sample_goal
from app.repositories.pip_chats import PipChatNotFound
from app.domain.pip_pages import PAGES, help_reply
from app.main import create_app
from app.schemas.cv_confirmation import ConfirmCvGoal
from app.schemas.pip import DESTINATIONS, PipTarget
from app.workflows import pip_context, pip_route
from tests.pip_upstreams import Services, session, today, workspace

OWNER = '11111111-1111-4111-8111-111111111111'
ROUTE = '/api/v1/career/pip/route'
AUTH = {'Authorization': 'Bearer synthetic'}
WHITELIST = {'/dashboard', '/career-goal', '/career-goal/interview', '/career-goal/role', '/cv', '/roadmap', '/jobs', '/chats-socials',
    '/chats-socials?tab=discover', '/chats-socials?tab=connections', '/chats-socials?tab=messages',
    '/chats-socials?tab=coffee', '/chats-socials?tab=saved', '/chats-socials/apply', '/chats-socials?tab=expert',
    '/calendar', '/profile', '/settings', '/profile/billing', '/career-goal/chat', '/career-goal/discovery',
    '/career-goal/job-description', '/profile/edit', '/profile/buy-week', '/settings/roadmap', '/reviews'}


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


def client(ai=None, services=None, **options):
    return TestClient(create_app(ai=ai, profile_client=httpx.AsyncClient(base_url='http://profile.test', transport=httpx.MockTransport(profile)),
        **(services or Services()).clients(), **options))


def ask(ai, message, services=None, decisions=None, **body):
    with client(ai, services, decisions_client=decisions) as http:
        return http.post(ROUTE, json={'message': message, **body}, headers=AUTH)


def answers(choice, confidence=0.9, **extra):
    return {'answers': [
        {'type': 'choice', 'name': 'message_kind', 'choice': choice, 'confidence': confidence, **extra},
        {'type': 'predicate', 'name': 'explicit_content', 'probability': 0.01},
        {'type': 'predicate', 'name': 'legal_advice', 'probability': 0.01},
    ]}


def decisions_client(monkeypatch, reply):
    """A configured Decisions client whose provider returns `reply`: a body, a status, bytes or an exception."""
    monkeypatch.setenv('CAREER_DECISIONS_API_KEY', 'fixture-decisions-secret')
    seen = []

    def handler(request):
        seen.append(request)
        if isinstance(reply, Exception):
            raise reply
        if isinstance(reply, int):
            return httpx.Response(reply)
        return httpx.Response(200, content=reply) if isinstance(reply, bytes) else httpx.Response(200, json=reply)

    return DecisionsClient(httpx.AsyncClient(transport=httpx.MockTransport(handler))), seen


def sent_context(ai):
    return json.loads(ai.calls[0][0].context)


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


@pytest.mark.parametrize('target,kind,href', [('career_goal_chat', 'chat', '/career-goal/chat'), ('roadmap_adviser_chat', 'page', '/roadmap'),
    ('jobs', 'page', '/jobs'), ('about_the_role', 'page', '/career-goal/role')])
def test_model_routes_to_each_kind_with_whitelisted_links(target, kind, href):
    ai = FakeAI(PipRoute(target=target, reply='Here is the right place for that.'))
    response = ask(ai, '  I need some help with my plans  ')
    assert response.status_code == 200
    assert routed(response) == {'reply': 'Here is the right place for that.', 'offer': None, 'actions': [],
        'destination': {'kind': kind, 'target': target, 'href': href, 'label': DESTINATIONS[PipTarget(target)].label}}
    request, operation = ai.calls[0]
    assert request.stage == operation.stage == 'pip_route' and operation.owner == OWNER
    assert request.conversation == [Message(role='user', content='I need some help with my plans')]
    context = sent_context(ai)
    assert context['current_page'] is None and [page['target'] for page in context['pages']] == [page.value for page in PAGES]


@pytest.mark.parametrize('error', [AIError('unavailable', True), AIError('not_configured'), AIError('rate_limited', True)])
def test_model_failure_uses_the_keyword_fallback(error):
    response = ask(FakeAI(error=error), 'I want to plan my study roadmap')
    assert response.status_code == 200
    assert routed(response) == {'reply': 'That’s on Roadmap. Use the button below to go there.', 'offer': None,
        'actions': [],
        'destination': DESTINATIONS[PipTarget.roadmap_adviser_chat].model_dump(mode='json')}


def test_unconfigured_model_still_routes():
    with client() as http:
        response = http.post(ROUTE, json={'message': 'How much does Premium cost?'}, headers=AUTH)
    assert response.status_code == 200 and response.json()['destination']['target'] == 'billing'


def test_a_slow_model_is_awaited():
    response = ask(FakeAI(PipRoute(target='jobs', reply='Here are jobs.'), delay=0.05), 'Update my CV')
    assert response.json()['destination']['target'] == 'jobs'


def test_no_match_or_null_model_target_returns_no_destination():
    for ai, reply in ((FakeAI(error=AIError('unavailable', True)), pip_route.NO_MATCH),
            (FakeAI(PipRoute(target=None, reply='You have one session left today.')), 'You have one session left today.')):
        body = routed(ask(ai, 'What is the weather like?'))
        assert body == {'reply': reply, 'destination': None, 'offer': None, 'actions': []}


@pytest.mark.parametrize('message,target', [('Book a coffee chat with an expert', 'expert_coffee'), ('I am not sure what career suits me', 'career_discovery_chat'),
    ('Change my career goal', 'career_goal_chat'), ('Show my calendar', 'calendar'), ('Change my password', 'profile'), ('How is my progress?', 'dashboard'),
    ('What skills am I missing?', 'skills_profile'), ('What is the salary?', 'about_the_role'), ('Open settings', 'settings'),
    ('replan my week 1', 'roadmap_adviser_chat'), ('Re-plan this week', 'roadmap_adviser_chat'), ('Can I reschedule week 2?', 'roadmap_adviser_chat'),
    ('Buy an extra week so I can replan', 'billing')])
def test_keyword_fallback_targets(message, target):
    assert pip_route.keyword_route(message).destination.target == target


def test_destinations_come_only_from_the_whitelist():
    assert set(DESTINATIONS) == set(PipTarget)
    assert {d.href for d in DESTINATIONS.values()} == WHITELIST
    assert {d.kind for d in DESTINATIONS.values() if d.href.startswith(('/career-goal/chat', '/career-goal/discovery'))} == {'chat'}
    assert 'href' not in PipRoute.model_json_schema()['properties']


def test_prompt_uses_pip_voice_and_names_every_target():
    payload = AIAdapter(AISettings(), None)._payload(AIInput(stage='pip_route', conversation=[Message(role='user', content='Help')]))
    system = payload['messages'][0]['content']
    assert system.startswith(PIP_VOICE + CHAT_FORMAT) and 'no\nmarkdown' not in system and all(f'{target.value}:' in system for target in PipTarget)


def test_deleting_a_saved_chat_removes_it_and_refuses_other_owners(monkeypatch):
    decisions, _ = decisions_client(monkeypatch, answers('page_help'))
    with client(FakeAI(PipRoute(target='jobs', reply='Unused.')), decisions_client=decisions) as http:
        chat_id = http.post(ROUTE, json={'message': 'What can I do here?', 'path': '/calendar'}, headers=AUTH).json()['chat']['id']
        store = http.app.state.pip_chats
        with pytest.raises(PipChatNotFound):
            store.delete('22222222-2222-4222-8222-222222222222', chat_id)
        assert http.delete(f'/api/v1/career/pip/chats/{chat_id}', headers=AUTH).status_code == 204
        assert http.get(f'/api/v1/career/pip/chats/{chat_id}', headers=AUTH).status_code == 404
        assert http.get('/api/v1/career/pip/chats', headers=AUTH).json()['chats'] == []
        assert http.delete(f'/api/v1/career/pip/chats/{chat_id}', headers=AUTH).status_code == 404


def test_a_page_help_question_gets_the_fixed_guide_and_the_next_offer(monkeypatch):
    decisions, seen = decisions_client(monkeypatch, answers('page_help'))
    ai = FakeAI(PipRoute(target='jobs', reply='Unused.'))
    with client(ai, decisions_client=decisions) as http:
        body = http.post(ROUTE, json={'message': 'Apa yang boleh saya buat di sini?', 'path': '/calendar?view=week'}, headers=AUTH).json()
        saved = http.get(f'/api/v1/career/pip/chats/{body["chat"]["id"]}', headers=AUTH).json()['messages']
    page = PAGES[PipTarget.calendar]
    assert len(ai.calls) == 1 and body['reply'] == help_reply(page) and body['destination'] is None and body['actions'] == []
    assert body['offer']['text'] == 'Would you like me to help you replan your missed sessions?'
    assert body['offer']['action']['destination']['target'] == 'roadmap_adviser_chat'
    assert body['offer']['action']['handoff'] == 'Help me replan the sessions I missed.'
    assert body['chat']['title'] == 'What I can do on Calendar'
    assert [(item['role'], item['content'], item['destination'] and item['destination']['target']) for item in saved] == [
        ('user', 'Apa yang boleh saya buat di sini?', None), ('pip', help_reply(page), None),
        ('pip', body['offer']['text'], 'roadmap_adviser_chat')]
    request, = seen
    payload = json.loads(request.content)
    assert str(request.url) == 'https://api.openai.com/v1/decisions'
    assert request.headers['authorization'] == 'Bearer fixture-decisions-secret'
    assert payload['model'] == 'gpt-6-luna' and payload['prompt_cache_key'] == 'career-pip-decisions-v4'
    assert payload['input'] == [{'role': 'user', 'type': 'message', 'content': [{'type': 'input_json', 'data': {
        'latest_user_message': 'Apa yang boleh saya buat di sini?',
        'current_page': {'label': 'Calendar', 'summary': page.summary}}}]}]
    page_question, planning_question, plan_question, explicit, legal = payload['questions']
    assert [(item['name'], item['type']) for item in (explicit, legal)] == [
        ('explicit_content', 'predicate'), ('legal_advice', 'predicate')]
    assert plan_question['name'] == 'plan_question'
    assert page_question['name'] == 'message_kind' and page_question['type'] == 'choice'
    assert [choice['value'] for choice in page_question['choices']] == ['page_help', 'other']
    assert planning_question['name'] == 'next_week_request' and planning_question['type'] == 'choice'
    assert [choice['value'] for choice in planning_question['choices']] == ['plan_next_week', 'other']


def planning(choice, confidence=0.9, **extra):
    base = answers('other')
    return {'answers': [*base['answers'], {'type': 'choice', 'name': 'next_week_request', 'choice': choice,
        'confidence': confidence, **extra}]}


def test_the_model_sees_live_data_read_with_the_owner_token():
    services, ai = Services(), FakeAI(PipRoute(target=None, reply='You have one session today.'))
    assert ask(ai, 'What is on today?', services, path='/jobs', time_zone='Asia/Singapore').status_code == 200
    live = sent_context(ai)['live']
    for expected in ('Plan: Free.', 'CV: saved. Selected CV still needs review: yes.', 'Missed sessions: 1.',
            '19:00 Practise SQL joins (45 min, to do)', 'SQL 2 of 3', 'Goal skills without a level yet: 2.',
            'Data Analyst at Synthetic Pte Ltd (applied, follow up 2027-01-05)', 'Career goal: unknown'):
        assert expected in live
    assert 'secret-id' not in live and 'Closed role' not in live and 'synthetic' not in live and len(live) <= 2500
    assert {request.url.path for request in services.requests} == {
        '/api/v1/cv', '/api/v1/roadmaps/workspace', '/api/v1/jobs/applications'}
    assert all(request.headers['authorization'] == AUTH['Authorization'] for request in services.requests)
    zones = [request.url.params['time_zone'] for request in services.requests if 'roadmaps' in request.url.path]
    assert zones == ['Asia/Singapore']


def facts_for(services, goal_store=None, time_zone=None):
    state = NS(goal_store=goal_store, cv=services.clients()['cv_client'], roadmap=services.clients()['roadmap_client'],
        jobs=services.clients()['jobs_client'])
    request = NS(app=NS(state=state), headers={'authorization': AUTH['Authorization']})
    return asyncio.run(pip_context.gather_facts(request, OWNER, 'premium', time_zone))


def test_networking_shows_the_upgrade_dialog_for_free_but_application_and_inbox_stay_available(monkeypatch):
    decisions, calls = decisions_client(monkeypatch, answers('other'))
    ai = FakeAI(PipRoute(target='jobs', reply='Unused.'))
    with client(ai, decisions_client=decisions) as http:
        for question, target in [
            ('Why is networking locked?', 'network_premium'),
            ('Find an expert', 'network_premium'),
            ('How do I become an expert?', 'expert_application'),
            ('Open my expert inbox', 'expert_inbox'),
            ('Where are my messages?', 'expert_messages'),
        ]:
            view = http.post(ROUTE, json={'message': question, 'path': '/chats-socials'}, headers=AUTH).json()
            assert view['destination'] == DESTINATIONS[PipTarget(target)].model_dump(mode='json')
            assert view['actions'] == []
            saved = http.get(f'/api/v1/career/pip/chats/{view["chat"]["id"]}', headers=AUTH).json()['messages']
            assert saved[-1]['destination'] == view['destination']
    assert len(calls) == 5 and not ai.calls
    assert all({'explicit_content', 'legal_advice'} <= {q['name'] for q in json.loads(call.content)['questions']}
               for call in calls)
