import json

import httpx
import pytest

from app.ai.pip_route import PipRoute
from app.workflows import pip_adviser
from tests.pip_upstreams import Services, session, today, workspace
from tests.test_pip_route import AUTH, ROUTE, FakeAI, client

ASK = '/api/v1/roadmaps/planner/tasks/ask'
ANSWER = 'Start by comparing the two keys.'
SESSION = 'second-slot'
TASK = 'join-table'


class TaskPlanner(Services):
    def __init__(self, response=None, date=None):
        super().__init__(roadmaps=workspace([session('Compare keys', date or today(), id=SESSION, task_id=TASK)]))
        self.response = response or httpx.Response(200, json={'task_id': TASK, 'reply': ANSWER})

    def handle(self, request):
        if request.method == 'GET':
            return super().handle(request)
        self.requests.append(request)
        assert request.url.path == ASK and request.headers['authorization'] == AUTH['Authorization']
        return self.response

    def questions(self):
        return [json.loads(item.content) for item in self.requests if item.url.path == ASK]


def route(session_id):
    return FakeAI(PipRoute(target='roadmap_adviser_chat', reply='Unverified router answer.',
                           task_question={'session_id': session_id},
                           actions=[{'kind': 'complete_task', 'session_id': SESSION}]))


@pytest.mark.parametrize('path', ['/roadmap', '/dashboard'])
def test_pip_sends_task_questions_and_followups_to_the_task_planner_only(path):
    services = TaskPlanner()
    ai = route(SESSION)
    with client(ai, services) as http:
        ask = {'message': 'How do I complete Compare keys?', 'path': path}
        first = http.post(ROUTE, headers=AUTH, json=ask).json()
        assert first['reply'] == ANSWER and first['destination'] is None and first['actions'] == []
        follow = {'message': 'What about step two?', 'chat_id': first['chat']['id'], 'path': path}
        second = http.post(ROUTE, headers=AUTH, json=follow).json()
        assert second['reply'] == ANSWER and second['actions'] == []
        assert json.loads(ai.calls[-1][0].context)['last_task_session'] == SESSION
        turns = [{'role': 'user', 'content': ask['message']}]
        assert services.questions() == [
            {'task_id': TASK, 'messages': turns},
            {'task_id': TASK, 'messages': [*turns, {'role': 'pip', 'content': ANSWER}, {'role': 'user', 'content': follow['message']}]}]


@pytest.mark.parametrize('session_id', [None, TASK, 'unknown'])
def test_pip_asks_which_task_instead_of_guessing_or_writing(session_id):
    services = TaskPlanner()
    with client(route(session_id), services) as http:
        body = http.post(ROUTE, headers=AUTH, json={'message': 'What does this do?', 'path': '/roadmap'}).json()
        assert body['reply'] == pip_adviser.WHICH_TASK and body['actions'] == []
        assert not services.questions()


@pytest.mark.parametrize('response', [httpx.Response(404), httpx.Response(503),
    httpx.Response(200, json={'task_id': 'wrong', 'reply': 'Wrong task'}), httpx.Response(200, json={'task_id': TASK, 'reply': 7})])
def test_a_missing_or_invalid_answer_does_not_fall_back_to_a_router_guess(response):
    services = TaskPlanner(response)
    with client(route(SESSION), services) as http:
        body = http.post(ROUTE, headers=AUTH, json={'message': 'Explain Compare keys'}).json()
        assert body['reply'] == pip_adviser.TASK_UNAVAILABLE and body['actions'] == []


@pytest.mark.parametrize('subject', [f'{SESSION}:1900012345678', 'missing:1900012345678', None])
def test_reopened_task_chat_resolves_the_original_visible_session_even_outside_the_action_window(subject):
    ai = route(SESSION)
    services = TaskPlanner(date='2000-01-01')
    with client(ai, services) as http:
        turns = [{'role': 'user', 'content': 'What do I compare?'}, {'role': 'pip', 'content': 'Compare the keys.'}]
        record = {'kind': 'task', 'subject': subject, 'title': 'Ask Pip: Compare keys', 'messages': turns}
        chat = http.put('/api/v1/career/pip/records', headers=AUTH, json=record).json()
        body = http.post(ROUTE, headers=AUTH, json={'chat_id': chat['id'], 'message': 'Why?'}).json()
        assert ai.calls == [] and body['actions'] == [] and body['chat']['id'] == chat['id']
        if subject == f'{SESSION}:1900012345678':
            assert body['reply'] == ANSWER
            assert services.questions() == [{'task_id': TASK, 'messages': [*turns, {'role': 'user', 'content': 'Why?'}]}]
        else:
            assert body['reply'] == pip_adviser.TASK_UNAVAILABLE and not services.questions()


def test_only_task_conversation_is_forwarded_after_clarification():
    services = TaskPlanner()
    ai = FakeAI(PipRoute(target='jobs', reply='Here are your jobs.'))
    with client(ai, services) as http:
        started = http.post(ROUTE, headers=AUTH, json={'message': 'How many applications do I have?'}).json()
        chat_id = started['chat']['id']
        ai.output = route(None).output
        http.post(ROUTE, headers=AUTH, json={'chat_id': chat_id, 'message': 'How do I start this task?'})
        ai.output = route(SESSION).output
        http.post(ROUTE, headers=AUTH, json={'chat_id': chat_id, 'message': 'Compare keys'})
        assert services.questions() == [{'task_id': TASK, 'messages': [
            {'role': 'user', 'content': 'How do I start this task?'}, {'role': 'pip', 'content': pip_adviser.WHICH_TASK},
            {'role': 'user', 'content': 'Compare keys'}]}]
