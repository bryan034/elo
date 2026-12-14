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
from elo_shared.persona import PIP_VOICE
from app.ai.adapter import AIAdapter
from app.ai.config import AISettings
from app.ai.contracts import AIInput, Message
from app.ai.errors import AIError
from app.ai.pip_route import PipRoute
from app.clients.decisions import DecisionsClient, DecisionsError
from app.confirmation.service import CvConfirmationService
from app.dev_sample import save_sample_goal
from app.domain.pip_pages import PAGES, help_reply
from app.main import create_app
from app.schemas.cv_confirmation import ConfirmCvGoal
from app.schemas.pip import DESTINATIONS, PipTarget
from app.workflows import pip_context, pip_route
from tests.pip_upstreams import CVS, Services, session, today, workspace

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
    return {'answers': [{'type': 'choice', 'name': 'message_kind', 'choice': choice, 'confidence': confidence, **extra}]}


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
        view, _, _, _ = asyncio.run(check(content))
        assert view.destination == DESTINATIONS[PipTarget.jobs] and view.reply == 'That’s on Search Jobs. Use the button below to go there.'
    view, _, _, _ = asyncio.run(check({'target': 'billing', 'reply': 'Let’s look at Premium.'}))
    assert view.destination.href == '/profile/billing' and view.reply == 'Let’s look at Premium.'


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
    assert system.startswith(PIP_VOICE) and all(f'{target.value}:' in system for target in PipTarget)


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
    assert payload['model'] == 'gpt-6-luna' and payload['prompt_cache_key'] == 'career-pip-decisions-v3'
    assert payload['input'] == [{'role': 'user', 'type': 'message', 'content': [{'type': 'input_json', 'data': {
        'latest_user_message': 'Apa yang boleh saya buat di sini?',
        'current_page': {'label': 'Calendar', 'summary': page.summary}}}]}]
    page_question, planning_question, plan_question = payload['questions']
    assert plan_question['name'] == 'plan_question'
    assert page_question['name'] == 'message_kind' and page_question['type'] == 'choice'
    assert [choice['value'] for choice in page_question['choices']] == ['page_help', 'other']
    assert planning_question['name'] == 'next_week_request' and planning_question['type'] == 'choice'
    assert [choice['value'] for choice in planning_question['choices']] == ['plan_next_week', 'other']


def test_the_home_offer_follows_live_facts(monkeypatch):
    decisions, _ = decisions_client(monkeypatch, answers('page_help'))
    body = ask(FakeAI(), 'What is this page?', Services(roadmaps=workspace([session('Practise SQL joins', today())])),
        decisions, path='/dashboard').json()
    assert body['offer']['text'] == 'Would you like me to open today’s sessions in your Roadmap, starting with “Practise SQL joins”?'
    assert body['offer']['action']['destination']['href'] == f'/roadmap?view=day&date={today()}'


@pytest.mark.parametrize('reply', [answers('other'), answers('page_help', 0.59),
    answers('page_help', 0.9, probabilities=[{'value': 'page_help', 'probability': 0.4}])])
def test_a_decided_other_message_keeps_the_model_reply(monkeypatch, reply):
    decisions, _ = decisions_client(monkeypatch, reply)
    ai = FakeAI(PipRoute(intent='page_help', target='skills_profile', reply='Upload it on Skills Profile.'))
    body = ask(ai, 'How do I upload a new CV?', decisions=decisions, path='/calendar').json()
    assert body['reply'] == 'Upload it on Skills Profile.' and body['offer'] is None
    assert body['destination']['target'] == 'skills_profile'


@pytest.mark.parametrize('reply', [None, 500, httpx.ConnectError('synthetic'), httpx.ReadTimeout('synthetic'), b'not json',
    b'x' * (256 * 1024 + 1), {'error': {'code': 'server_error', 'message': 'synthetic'}}, {'answers': []},
    answers('page_help', None), {'answers': [{'type': 'refusal', 'name': 'message_kind'}]}])
def test_the_model_intent_is_used_when_decisions_cannot_answer(monkeypatch, reply):
    decisions = decisions_client(monkeypatch, reply)[0] if reply is not None else None
    ai = FakeAI(PipRoute(intent='page_help', target=None, reply='Unused.'))
    body = ask(ai, 'What can I do here?', decisions=decisions, path='/calendar').json()
    assert len(ai.calls) == 1 and body['reply'] == help_reply(PAGES[PipTarget.calendar])
    assert body['offer'] and body['destination'] is None


def planning(choice, confidence=0.9, **extra):
    base = answers('other')
    return {'answers': [*base['answers'], {'type': 'choice', 'name': 'next_week_request', 'choice': choice,
        'confidence': confidence, **extra}]}


@pytest.mark.parametrize('message,path', [('Plan next week for me. I can only study on weekday evenings.', '/calendar'),
    ('Can you set up next week? Focus on SQL and keep Sundays free.', None)])
def test_an_explicit_next_week_request_points_to_the_roadmap_button_without_calling_anything(monkeypatch, message, path):
    decisions, _ = decisions_client(monkeypatch, planning('plan_next_week'))
    ai = FakeAI(PipRoute(target='roadmap_adviser_chat', reply='Unused.',
        actions=[{'kind': 'plan_task', 'request': 'next week', 'dates': []}]))
    services = Services()
    body = routed(ask(ai, message, services, decisions, **({'path': path} if path else {})))
    assert 'plan_next_week' not in body and body['offer'] is None and body['actions'] == []
    assert body['reply'] == pip_route.PLAN_NEXT_WEEK_REPLY and 'Plan next week button' in body['reply']
    assert body['destination'] == {'kind': 'page', 'target': 'roadmap', 'href': '/roadmap', 'label': 'Roadmap'}
    assert not ai.calls and [request for request in services.requests if request.method == 'POST'] == []


@pytest.mark.parametrize('confidence,planned', [(0.9, True), (0.89, False), (0.6, False)])
def test_next_week_needs_ninety_percent_confidence(monkeypatch, confidence, planned):
    decisions, _ = decisions_client(monkeypatch, planning('plan_next_week', confidence))
    ai = FakeAI(PipRoute(target=None, reply='Planned normally.'))
    body = routed(ask(ai, 'Plan next week for me', decisions=decisions, path='/dashboard'))
    assert (body['reply'] == pip_route.PLAN_NEXT_WEEK_REPLY) is planned
    assert len(ai.calls) == (0 if planned else 1)


@pytest.mark.parametrize('reply', [planning('other'), planning('plan_next_week', 0.59),
    planning('plan_next_week', 0.9, probabilities=[{'value': 'plan_next_week', 'probability': 0.4}]),
    answers('other'), {'answers': [*answers('other')['answers'], {'type': 'refusal', 'name': 'next_week_request'}]},
    planning('admin')])
def test_other_messages_and_unusable_planning_answers_keep_the_normal_route(monkeypatch, reply):
    decisions, _ = decisions_client(monkeypatch, reply)
    ai = FakeAI(PipRoute(target='roadmap_adviser_chat', reply='Open the Roadmap to plan.'))
    body = routed(ask(ai, 'How do I plan next week?', decisions=decisions, path='/dashboard'))
    assert body['reply'] == 'Open the Roadmap to plan.' and len(ai.calls) == 1


def test_the_response_has_no_plan_next_week_field():
    body = routed(ask(FakeAI(PipRoute(target='jobs', reply='Let’s find openings.')), 'Find me jobs'))
    assert 'plan_next_week' not in body


@pytest.mark.parametrize('reply,reason', [(500, 'http_status'), (httpx.ReadTimeout('synthetic'), 'timeout'),
    (httpx.ConnectError('synthetic'), 'transport'), (b'not json', 'json'), (b'x' * (256 * 1024 + 1), 'oversize'),
    ({'error': {'code': 'server_error', 'message': 'synthetic'}}, 'provider_error'), (answers('admin'), 'schema'),
    (answers('page_help', 1.5), 'schema'), ({'answers': [{'type': 'refusal', 'name': 'message_kind'}]}, 'refusal')])
def test_decisions_failures_are_classified(monkeypatch, reply, reason):
    decisions, _ = decisions_client(monkeypatch, reply)
    with pytest.raises(DecisionsError) as error:
        asyncio.run(decisions.classify('What is this?', {'label': 'Calendar', 'summary': 'Study calendar.'}))
    assert error.value.reason == reason


@pytest.mark.parametrize('environment,key', [
    ({}, ''),
    ({'CAREER_LLM_API_KEY': 'router-key'}, ''),
    ({'CAREER_RESEARCH_API_KEY': 'research-key'}, 'research-key'),
    ({'CAREER_LLM_BASE_URL': 'https://api.openai.com/v1', 'CAREER_LLM_API_KEY': 'openai-key'}, 'openai-key'),
    ({'CAREER_RESEARCH_API_KEY': 'research-key', 'CAREER_DECISIONS_API_KEY': 'own-key'}, 'own-key'),
    ({'CAREER_RESEARCH_API_KEY': 'research-key', 'CAREER_DECISIONS_BASE_URL': 'https://proxy.test/v1'}, '')])
def test_decisions_reuses_only_an_openai_key(monkeypatch, environment, key):
    for name, value in environment.items():
        monkeypatch.setenv(name, value)
    decisions = DecisionsClient(None)
    assert decisions.api_key == key and decisions.configured == bool(key) and decisions.timeout_seconds == 5


@pytest.mark.parametrize('name,value', [('CAREER_DECISIONS_BASE_URL', 'http://api.openai.com/v1'),
    ('CAREER_DECISIONS_BASE_URL', 'https://user:secret@api.openai.com/v1'), ('CAREER_DECISIONS_BASE_URL', 'https://api.openai.com/v1?x=1'),
    ('CAREER_DECISIONS_TIMEOUT_SECONDS', '0'), ('CAREER_DECISIONS_TIMEOUT_SECONDS', '16'), ('CAREER_DECISIONS_TIMEOUT_SECONDS', 'soon')])
def test_invalid_decisions_settings_are_refused(monkeypatch, name, value):
    monkeypatch.setenv(name, value)
    with pytest.raises(RuntimeError, match=name):
        DecisionsClient(None)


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


def test_pip_uses_the_active_cv_review_in_the_reply_and_saved_chat(monkeypatch):
    reviewed = {**CVS['cvs'][0], 'effective_version': 7, 'profile_reviewed_effective_version': 7}
    services = Services(cv={**CVS, 'cvs': [{**CVS['cvs'][0], 'id': 'other'}, reviewed]})
    ai = FakeAI(PipRoute(intent='cv_review', target=None, reply='Your CV is saved, but its review is still pending.'))
    decisions, _ = decisions_client(monkeypatch, answers('page_help'))
    with client(ai, services, decisions_client=decisions) as http:
        message = 'Where can I see the skills you pulled from my CV and review how you rated them?'
        body = http.post(ROUTE, json={'message': message, 'path': '/cv'}, headers=AUTH).json()
        assert 'review is complete' in body['reply'] and 'pending' not in body['reply']
        assert 'Skills Profile' in body['reply'] and 'View details' in body['reply']
        assert body['destination'] is None and not body['actions']
        saved = http.get(f'/api/v1/career/pip/chats/{body["chat"]["id"]}', headers=AUTH).json()
        assert saved['messages'][-1]['content'] == body['reply']
    assert 'review is complete' in sent_context(ai)['live']


def test_skills_profile_still_answers_individual_skill_questions():
    ai = FakeAI(PipRoute(target=None, reply='Practise joining the two tables on customer ID.'))
    body = routed(ask(ai, 'How can I improve my SQL?', path='/cv'))
    assert body['reply'] == ai.output.reply and body['destination'] is None


@pytest.mark.parametrize('source,expected', [
    (CVS, 'needs review'),
    ({**CVS, 'cvs': [{**CVS['cvs'][0], 'profile_reviewed_effective_version': None}]}, 'needs review'),
    ({**CVS, 'cvs': [{**CVS['cvs'][0], 'status': 'processing'}]}, 'couldn’t confirm'),
    ({**CVS, 'selection': {'cv_id': None}}, 'couldn’t confirm'),
    ({'cvs': [], 'selection': {'cv_id': None}}, 'Upload a CV'),
    (503, 'couldn’t confirm'),
])
def test_cv_review_status_never_assumes_a_completed_review(source, expected):
    ai = FakeAI(PipRoute(intent='cv_review', target='skills_profile', reply='Your review is complete.'))
    body = routed(ask(ai, 'Has my CV been reviewed?', Services(cv=source), path='/dashboard'))
    assert expected in body['reply'] and 'review is complete' not in body['reply']
    assert body['destination'] == DESTINATIONS[PipTarget.skills_profile].model_dump(mode='json')


@pytest.mark.parametrize('failure', [500, 401, httpx.ConnectError('synthetic'), {'unexpected': True}])
def test_a_failed_read_leaves_its_facts_unknown(failure):
    ai = FakeAI(PipRoute(target=None, reply='Here is what I know.'))
    response = ask(ai, 'How am I doing?', Services(roadmaps=failure))
    assert response.status_code == 200 and response.json()['reply'] == 'Here is what I know.'
    live = sent_context(ai)['live']
    assert 'Roadmap: unknown' in live and 'CV: saved.' in live and 'Job applications tracked' in live


def facts_for(services, goal_store=None, time_zone=None):
    state = NS(goal_store=goal_store, cv=services.clients()['cv_client'], roadmap=services.clients()['roadmap_client'],
        jobs=services.clients()['jobs_client'])
    request = NS(app=NS(state=state), headers={'authorization': AUTH['Authorization']})
    return asyncio.run(pip_context.gather_facts(request, OWNER, 'premium', time_zone))


def test_gathered_facts_describe_the_account(monkeypatch):
    goal = NS(role='Data Analyst', company='Synthetic Pte Ltd', skills=[NS(name='SQL')])
    monkeypatch.setattr(pip_context, 'CvConfirmationService', lambda store: NS(view=lambda owner: {'confirmed': False}))
    facts, live = facts_for(Services(), NS(current=lambda owner: {'goal': goal}))
    assert facts.has_goal is True and 'Career goal: Data Analyst at Synthetic Pte Ltd. Confirmed for the CV review: no.' in live
    assert (facts.has_cv, facts.cv_review_needed, facts.unrated_skills) == (True, True, 2)
    assert (facts.has_roadmap, facts.open_sessions_today, facts.next_session_today, facts.missed_sessions) == (
        True, 1, 'Practise SQL joins', 1)
    assert (facts.open_applications, facts.is_premium, facts.today.isoformat()) == (1, True, today())
    assert 'Goal skills: SQL.' in live and 'Plan: Premium.' in live


def test_gathered_facts_for_a_new_account(monkeypatch):
    monkeypatch.setattr(pip_context, 'CvConfirmationService', lambda store: NS(view=lambda owner: {'confirmed': False}))
    services = Services(cv={'cvs': [], 'selection': {'cv_id': None}}, roadmaps=workspace(active=False), jobs={'items': []})
    facts, live = facts_for(services, NS(current=lambda owner: {'goal': None}))
    assert (facts.has_goal, facts.has_cv, facts.has_roadmap, facts.open_applications) == (False, False, False, 0)
    assert facts.open_sessions_today is None and 'Roadmap: none created yet.' in live


@pytest.mark.parametrize('time_zone,expected', [('Pacific/Auckland', 'Pacific/Auckland'), (None, 'Asia/Singapore'),
    ('Mars/Olympus', 'Asia/Singapore'), ('../etc/passwd', 'Asia/Singapore'), ('Asia', 'Asia/Singapore')])
def test_today_follows_a_valid_time_zone_only(time_zone, expected):
    services = Services()
    _, live = facts_for(services, time_zone=time_zone)
    assert f'({expected}).' in live
    assert [request.url.params['time_zone'] for request in services.requests if 'roadmaps' in request.url.path] == [expected]


@pytest.mark.parametrize('ai', [FakeAI(PipRoute(target='calendar', reply='It is on this page.')), FakeAI(error=AIError('unavailable', True))])
def test_the_current_page_is_never_offered_as_a_destination(ai):
    body = ask(ai, 'Show my calendar', path='/calendar/').json()
    assert body['destination'] is None and 'button' not in body['reply']


def test_the_last_turns_of_the_chat_are_sent_to_the_model():
    ai = FakeAI(PipRoute(target='jobs', reply='Here are jobs.'))
    with client(ai) as http:
        chat_id = None
        for number in range(5):
            chat_id = http.post(ROUTE, json={'message': f'Question {number}', 'chat_id': chat_id}, headers=AUTH).json()['chat']['id']
    conversation = ai.calls[-1][0].conversation
    assert [(turn.role, turn.content) for turn in conversation] == [
        ('user', 'Question 1'), ('assistant', 'Here are jobs.'), ('user', 'Question 2'), ('assistant', 'Here are jobs.'),
        ('user', 'Question 3'), ('assistant', 'Here are jobs.'), ('user', 'Question 4')]


@pytest.mark.parametrize('path,current', [('/calendar?token=private-query', 'calendar'), ('/admin/private-query', None),
    ('private-query', None), (None, None)])
def test_only_the_known_page_guide_reaches_the_prompt(monkeypatch, path, current):
    decisions, seen = decisions_client(monkeypatch, answers('other'))
    ai = FakeAI(PipRoute(target='jobs', reply='Here are jobs.'))
    assert ask(ai, 'Find jobs', decisions=decisions, path=path).status_code == 200
    page = sent_context(ai)['current_page']
    assert (page and page['target']) == current
    assert 'private-query' not in ai.calls[0][0].model_dump_json()
    assert len(seen) == 1 and all(b'private-query' not in request.content for request in seen)


def test_the_provider_receives_the_context_as_nested_json():
    payload = AIAdapter(AISettings(), None)._payload(AIInput(stage='pip_route',
        conversation=[Message(role='user', content='Help')], context=json.dumps({'live': 'Plan: Free.'})))
    assert json.loads(payload['messages'][1]['content'])['context'] == {'live': 'Plan: Free.'}


def test_the_saved_goal_and_its_confirmation_are_read_from_career_storage():
    uri = os.getenv('MONGODB_TEST_URI')
    if not uri: pytest.skip('Set MONGODB_TEST_URI to a disposable MongoDB.')
    mongo = MongoClient(uri, tz_aware=True, serverSelectionTimeoutMS=3000)
    name = 'elo_pip_goal_test_' + uuid4().hex
    ai = FakeAI(PipRoute(target=None, reply='Noted.'))
    try:
        with client(ai, database=mongo[name]) as http:
            def live():
                assert http.post(ROUTE, json={'message': 'What is my goal?'}, headers=AUTH).status_code == 200
                return json.loads(ai.calls[-1][0].context)['live']

            assert 'Career goal: none saved.' in live()
            store = http.app.state.goal_store
            goal = save_sample_goal(store, OWNER)['goal']
            assert f'Career goal: {goal.role}' in live() and 'Confirmed for the CV review: no.' in live()
            service = CvConfirmationService(store)
            view = service.view(OWNER)
            service.confirm(OWNER, ConfirmCvGoal(expected_goal_id=view['goal_id'], expected_goal_version=view['goal_version'],
                expected_selection_version=view['selection_version'], mutation_id=str(uuid4())))
            assert 'Confirmed for the CV review: yes.' in live()
            assert goal.id not in live()
    finally:
        mongo.drop_database(name); mongo.close()


def test_plan_overviews_are_fixed_and_only_the_free_invitation_accepts_yes(monkeypatch):
    reply = answers('other')
    choice = {'type': 'choice', 'name': 'plan_question', 'choice': 'free', 'confidence': 1}
    reply['answers'].append(choice)
    decisions, _ = decisions_client(monkeypatch, reply)
    ai = FakeAI(PipRoute(target=None, reply='Normal reply.'))
    with client(ai, decisions_client=decisions) as http:
        def send(message, kind, chat_id=None):
            choice['choice'] = kind
            return http.post(ROUTE, json={'message': message, 'chat_id': chat_id, 'path': '/profile/billing'}, headers=AUTH).json()

        free = send('What do I get for free?', 'free')
        chat_id = free['chat']['id']
        assert free['reply'].endswith('Would you like to find out what additional features unlock with Premium?')
        assert 'two starter weeks' in free['reply'] and 'three Check yourself quizzes' in free['reply']
        premium = send('Absolutely', 'affirmative', chat_id)
        assert 'SGD 7.99' in premium['reply'] and 'unlimited' in premium['reply']
        assert send('What comes with the paid plan?', 'premium')['reply'] == premium['reply']
        assert send('What is included on Free?', 'free')['reply'] == free['reply']
        comparison = send('Compare the plans', 'comparison')
        assert comparison['reply'] == free['reply'].split('\n\n')[0] + '\n\n' + premium['reply']
        saved = http.get(f'/api/v1/career/pip/chats/{chat_id}', headers=AUTH).json()['messages']
        for item, turn in zip((free, premium), saved[1::2], strict=True):
            assert item['actions'] == [] and item['offer'] is None
            assert item['destination'] == turn['destination'] == {'kind': 'page', 'target': 'upgrade_premium',
                'label': 'Upgrade to Premium', 'href': '/profile/billing'}
        assert not ai.calls
        assert send('Yes', 'affirmative', chat_id)['reply'] == 'Normal reply.'
        assert send('Sure', 'affirmative')['reply'] == 'Normal reply.'


def test_plan_detail_uses_current_terms_and_cannot_run_actions(monkeypatch):
    reply = answers('other')
    reply['answers'].append({'type': 'choice', 'name': 'plan_question', 'choice': 'detail', 'confidence': 1})
    decisions, _ = decisions_client(monkeypatch, reply)
    ai = FakeAI(PipRoute(target='roadmap_adviser_chat', reply='You can keep up to three CVs on Premium.',
        actions=[{'kind': 'plan_task', 'request': 'next week'}]))
    body = routed(ask(ai, 'How many CVs does Premium allow?', decisions=decisions, path='/roadmap'))
    assert body['actions'] == [] and body['destination']['target'] == 'upgrade_premium'
    assert body['reply'] == ai.output.reply
    facts = sent_context(ai)['plan_facts']
    assert 'up to three CVs' in facts and 'SGD 1.99' in facts and 'Singapore calendar months' in facts


def test_routing_model_can_identify_free_and_yes_still_works_without_decisions():
    ai = FakeAI(PipRoute(intent='free', target=None, reply='Variable copy.'))
    with client(ai) as http:
        free = http.post(ROUTE, json={'message': 'What is in Free?'}, headers=AUTH).json()
        assert 'two starter weeks' in free['reply']
        answer = http.post(ROUTE, json={'message': 'Yes!', 'chat_id': free['chat']['id']}, headers=AUTH).json()
        assert 'SGD 7.99' in answer['reply'] and answer['destination']['target'] == 'upgrade_premium'
        assert len(ai.calls) == 1


@pytest.mark.parametrize('message,target', [
    ('How do I become an expert?', 'expert_application'),
    ('Apply as a mentor', 'expert_application'),
    ('Check my expert application', 'expert_application'),
    ('How do I host a coffee chat?', 'expert_application'),
    ('How do I verify my work email?', 'expert_application'),
    ('Where is my expert inbox?', 'expert_inbox'),
    ('How do I change my availability?', 'expert_inbox'),
    ('Where are my messages?', 'expert_messages'),
    ('How do I send an expert a message?', 'expert_messages'),
    ('Open my connections', 'expert_connections'),
    ('How do I save an expert?', 'expert_saved'),
    ('Book a coffee chat about interview preparation', 'expert_coffee'),
    ('Who should I talk to?', 'expert_matches'),
    ('Find an expert for my interview', 'expert_matches'),
    ('Recommend experts for my career goal', 'expert_matches'),
    ('Change my career goal to see different experts', 'career_goal'),
])
def test_explicit_network_requests_use_safe_targets_without_model_actions(message, target):
    facts = pip_route.PipFacts(has_goal=True, is_premium=True)
    view, _, actions, handoff = asyncio.run(pip_route.route(None, OWNER, message, page=PAGES[PipTarget.chats_socials], facts=facts))
    assert view.destination == DESTINATIONS[PipTarget(target)]
    assert not actions and handoff is None


@pytest.mark.parametrize('message,target', [
    ('Find jobs', 'jobs'), ('My saved jobs', 'jobs'), ('Open my job applications', 'jobs'),
    ('How do I improve my skills?', 'skills_profile'), ('Book an interview', 'interview_preparation'),
])
def test_general_questions_on_the_network_page_still_route_to_other_features(message, target):
    page = PAGES[PipTarget.chats_socials]
    body = routed(ask(FakeAI(error=AIError('unavailable', True)), message, path=page.paths[0]))
    assert body['destination']['target'] == target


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
    assert not calls and not ai.calls


def test_network_suggestions_always_ignore_job_or_study_actions_from_the_model():
    services = Services()
    ai = FakeAI(PipRoute(target='expert_messages', reply='Sent a message to an expert.', actions=[
        {'kind': 'application_status', 'application_id': 'application-secret-id', 'status': 'withdrawn'},
    ]))
    body = routed(ask(ai, 'Pick up the conversation.', services))
    assert len(ai.calls) == 1
    assert body['destination']['href'] == '/chats-socials?tab=messages'
    assert body['actions'] == [] and 'Sent a message' not in body['reply']
    assert all(request.method == 'GET' for request in services.requests)


def test_network_page_help_works_offline_and_matches_plan_and_goal():
    network = PAGES[PipTarget.chats_socials]
    for page, premium, goal, target in [
        (network, False, False, 'network_premium'),
        (network, True, False, 'career_goal'),
        (network, True, True, 'expert_matches'),
        (PAGES[PipTarget.expert_application], False, False, 'chats_socials'),
    ]:
        facts = pip_route.PipFacts(has_goal=goal, is_premium=premium)
        view, _, actions, handoff = asyncio.run(pip_route.route(None, OWNER, 'What can I do on this page?', page=page, facts=facts))
        assert view.reply == help_reply(page) and 'invite' not in view.reply and 'interview' not in view.reply
        assert view.offer.action.destination.target == target
        assert not actions and handoff is None
    view, _, _, _ = asyncio.run(pip_route.route(None, OWNER, 'Who should I talk to?',
        facts=pip_route.PipFacts(has_goal=False, is_premium=True)))
    assert view.destination.target == 'career_goal'


@pytest.mark.parametrize('message,path,target', [
    ('Find networking jobs', '/jobs', 'jobs'),
    ('Explain the networking fundamentals task', '/roadmap', 'roadmap'),
    ('How do I cancel my Premium subscription for networking?', '/profile', 'billing'),
    ('Open my saved career goal', '/chats-socials', 'career_goal'),
    ('Update my application status for the job I just applied for', '/chats-socials', 'jobs'),
    ('How do I become an expert at Python?', '/dashboard', 'skills_profile'),
    ('Who should I talk to about a refund?', '/profile', 'billing'),
    ('Add a task to contact a mentor', '/dashboard', 'roadmap'),
])
def test_ambiguous_words_never_override_the_existing_classifier(monkeypatch, message, path, target):
    decisions, calls = decisions_client(monkeypatch, answers('other'))
    ai = FakeAI(PipRoute(target=target, reply='The requested help.'))
    body = routed(ask(ai, message, decisions=decisions, path=path))
    assert len(calls) == len(ai.calls) == 1
    assert body['reply'] == 'The requested help.'
