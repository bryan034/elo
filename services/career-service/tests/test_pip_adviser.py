"""Pip passing a Roadmap-page message to the Roadmap adviser and answering with what it saved (synthetic data)."""
import json
import httpx
import pytest
from fastapi.testclient import TestClient
from app.ai.errors import AIError
from app.ai.pip_route import PipRoute
from app.main import create_app
from app.schemas.pip import DESTINATIONS, MAX_REPLY_CHARS, PipTarget
from app.workflows import pip_adviser
from tests.pip_upstreams import Services, workspace
from app.workflows import pip_route
from tests.test_pip_route import AUTH, ROUTE, FakeAI, decisions_client, planning, profile

ADVISER = DESTINATIONS[PipTarget.roadmap_adviser_chat].model_dump(mode='json')
MESSAGES = '/api/v1/roadmaps/messages'
ANSWER = 'I’ve replanned this week around your Thursday shift.'


class Adviser(Services):
    def __init__(self, *states, answer=ANSWER, reject=None):
        super().__init__()
        self.states, self.answer, self.reject, self.sent = list(states or ('running', 'succeeded')), answer, reject, []

    def handle(self, request):
        path = request.url.path
        if path == MESSAGES:
            self.requests.append(request)
            if isinstance(self.reject, Exception):
                raise self.reject
            if self.reject:
                return httpx.Response(self.reject[0], json={'detail': self.reject[1], 'code': 'conflict'})
            self.sent.append(json.loads(request.content))
            return httpx.Response(202, json={'version': 8, 'operation': self.operation('pending')})
        if path == '/api/v1/roadmaps/progress':
            self.requests.append(request)
            if not self.sent:
                return httpx.Response(200, json={'version': 7, 'operation': None})
            state = self.states.pop(0) if len(self.states) > 1 else self.states[0]
            if isinstance(state, Exception):
                raise state
            return httpx.Response(200, json={'version': 9, 'operation': self.operation(state)})
        if path == '/api/v1/roadmaps/workspace' and self.sent and self.answer:
            self.requests.append(request)
            key = self.sent[0]['mutation_id']
            return httpx.Response(200, json={**workspace(), 'messages': [
                {'id': key, 'role': 'user', 'content': self.sent[0]['message']},
                {'id': f'{key}:reply', 'role': 'assistant', 'content': self.answer}]})
        if path == '/api/v1/roadmaps/workspace':
            self.requests.append(request)
            return httpx.Response(200, json={**workspace(), 'messages': []})
        return super().handle(request)

    def operation(self, state):
        if state == 'another':
            return {'id': 'next-window', 'status': 'running', 'stage': 'preparing'}
        error = {'error': {'detail': 'The model is unavailable.', 'code': 'model'}} if state == 'failed' else {}
        return {'id': self.sent[0]['mutation_id'], 'status': state, 'stage': 'preparing', **error}


@pytest.fixture(autouse=True)
def quick_polls(monkeypatch):
    monkeypatch.setattr(pip_adviser, 'POLL_SECONDS', 0.001)


def planner(**values):
    return PipRoute(target='roadmap_adviser_chat', reply='The planner can do that.', **values)


def ask(services, ai=None, path='/roadmap?view=week', message='Replan this week', decisions=None):
    upstream = httpx.AsyncClient(base_url='http://profile.test', transport=httpx.MockTransport(profile))
    app = create_app(ai=ai or FakeAI(planner()), profile_client=upstream, decisions_client=decisions, **services.clients())
    with TestClient(app) as http:
        response = http.post(ROUTE, json={'message': message, 'path': path}, headers=AUTH)
        assert response.status_code == 200
        body = response.json()
        saved = http.get(f'/api/v1/career/pip/chats/{body["chat"]["id"]}', headers=AUTH).json()['messages']
    return body, saved


@pytest.mark.parametrize('states', [('running', 'succeeded'), (httpx.ReadTimeout('synthetic'), 'succeeded'), ('another',)])
def test_the_adviser_answers_a_planning_message_sent_from_the_roadmap(states):
    services = Adviser(*states)
    body, saved = ask(services)
    assert body['reply'] == ANSWER and body['destination'] == ADVISER and body['actions'] == [] and body['offer'] is None
    sent, = services.sent
    assert sent == {'expected_version': 7, 'mutation_id': sent['mutation_id'], 'message': 'Replan this week'}
    assert [(item['role'], item['content'], item['destination']) for item in saved] == [
        ('user', 'Replan this week', None), ('pip', ANSWER, ADVISER)]
    posted, = [request for request in services.requests if request.url.path == MESSAGES]
    assert posted.headers['authorization'] == AUTH['Authorization']


@pytest.mark.parametrize('path', ['/roadmap', '/roadmap?view=week'])
def test_a_next_week_request_on_the_roadmap_points_to_the_button_on_the_page_without_the_adviser(monkeypatch, path):
    decisions, _ = decisions_client(monkeypatch, planning('plan_next_week'))
    services, ai = Adviser(), FakeAI(planner())
    body, saved = ask(services, ai, path, 'Plan next week for me', decisions)
    assert body['reply'] == pip_route.PLAN_NEXT_WEEK_ON_ROADMAP_REPLY and body['destination'] is None
    assert 'on this page' in body['reply'] and 'plan_next_week' not in body
    assert services.sent == [] and not ai.calls
    assert [request for request in services.requests if request.method == 'POST'] == []
    assert [(item['role'], item['content'], item['destination']) for item in saved] == [
        ('user', 'Plan next week for me', None), ('pip', pip_route.PLAN_NEXT_WEEK_ON_ROADMAP_REPLY, None)]


@pytest.mark.parametrize('reject,reply', [
    ((409, 'Complete your selected CV and extracted Career goal first.'),
        'The Roadmap planner couldn’t take that on: Complete your selected CV and extracted Career goal first.'),
    ((409, 'Finish or retry the current operation before starting another.'),
        'The Roadmap planner couldn’t take that on: Finish or retry the current operation before starting another.'),
    ((500, None), 'The Roadmap planner couldn’t take that on. Check your Roadmap before asking again.'),
    (httpx.ConnectError('synthetic'), pip_adviser.UNCONFIRMED), (httpx.ReadTimeout('synthetic'), pip_adviser.UNCONFIRMED)])
def test_a_refused_or_unsent_message_is_explained(reject, reply):
    body, saved = ask(Adviser(reject=reject))
    assert body['reply'] == reply and saved[-1]['content'] == reply and body['destination'] == ADVISER


@pytest.mark.parametrize('services,reply', [
    (Adviser('failed'), 'The Roadmap planner couldn’t finish that: The model is unavailable.'),
    (Adviser('succeeded', answer=None), pip_adviser.UNCONFIRMED)])
def test_only_a_saved_answer_is_reported(services, reply):
    assert ask(services)[0]['reply'] == reply


@pytest.mark.parametrize('state', ['running', httpx.ConnectError('synthetic')])
def test_the_wait_for_the_adviser_is_bounded(monkeypatch, state):
    monkeypatch.setattr(pip_adviser, 'WAIT_SECONDS', 0.05)
    assert ask(Adviser(state))[0]['reply'] == pip_adviser.STILL_WORKING


def test_an_unreadable_roadmap_sends_nothing():
    services = Services(roadmaps=500)
    assert ask(services)[0]['reply'] == pip_adviser.UNREACHABLE
    assert all(request.url.path != MESSAGES for request in services.requests)


def test_a_long_answer_keeps_its_closing_question():
    question = 'Which days and times do you usually study?'
    reply = ask(Adviser(answer='Noted. ' * 400 + '\n\n' + question))[0]['reply']
    assert len(reply) <= MAX_REPLY_CHARS and reply.startswith('Noted.') and reply.endswith(f'…\n\n{question}')
    assert len(pip_adviser.fitted('x' * 4000)) == MAX_REPLY_CHARS


@pytest.mark.parametrize('path', ['/dashboard', '/calendar', '/settings/roadmap', None])
def test_other_pages_only_link_to_the_roadmap(path):
    services = Adviser()
    body, _ = ask(services, path=path)
    assert body['reply'] == 'The planner can do that.' and body['destination'] == ADVISER
    assert services.sent == []


@pytest.mark.parametrize('ai', [FakeAI(error=AIError('unavailable', True)), FakeAI(PipRoute(target=None, reply='Noted.')),
    FakeAI(planner(actions=[{'kind': 'add_task', 'title': 'Revise SQL'}]))])
def test_the_roadmap_page_sends_nothing_without_a_planning_choice(ai):
    services = Adviser()
    body, _ = ask(services, ai)
    assert services.sent == [] and body['destination'] is None
    assert 'button' not in body['reply']
