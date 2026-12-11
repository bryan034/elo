"""Saved Pip chats: titles, appending, ownership, listing and expiry (synthetic data)."""
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace as NS
from uuid import uuid4
import httpx
import pytest
from fastapi.testclient import TestClient
from pymongo import MongoClient
from app.ai.errors import AIError
from app.ai.pip_route import PipRoute
from app.domain.pip_title import chat_title, derived_title
from app.main import create_app
from app.repositories.pip_chats import MAX_CHATS, MAX_MESSAGES, RETENTION, chat_message
from tests.pip_upstreams import Services

OWNER = '11111111-1111-4111-8111-111111111111'
OTHER = '22222222-2222-4222-8222-222222222222'
BASE = '/api/v1/career/pip'
AUTH = {'Authorization': 'Bearer owner'}
OTHER_AUTH = {'Authorization': 'Bearer other'}


def profile(request):
    owner = OTHER if request.headers.get('authorization') == OTHER_AUTH['Authorization'] else OWNER
    return httpx.Response(200, json={'id': owner, 'email_verified': True} if request.url.path.endswith('/session') else {'onboarding_complete': True})


class FakeAI:
    def __init__(self):
        self.output, self.error, self.calls = PipRoute(target='roadmap_adviser_chat', reply='Let’s replan it.', title='Replan week 1'), None, 0
        self.requests = []

    async def generate(self, request, operation, **kwargs):
        self.calls += 1
        self.requests.append(request)
        if self.error: raise self.error
        return NS(data=self.output)


@pytest.fixture(params=['memory', 'mongodb'])
def database(request):
    if request.param == 'memory':
        yield None
        return
    uri = os.getenv('MONGODB_TEST_URI')
    if not uri: pytest.skip('Set MONGODB_TEST_URI to a disposable MongoDB.')
    client = MongoClient(uri, serverSelectionTimeoutMS=3000)
    name = 'elo_pip_test_' + uuid4().hex
    try:
        yield client[name]
    finally:
        client.drop_database(name); client.close()


@pytest.fixture
def pip(database):
    ai = FakeAI()
    upstream = httpx.AsyncClient(base_url='http://profile.test', transport=httpx.MockTransport(profile))
    app = create_app(ai=ai, profile_client=upstream, database=database, **Services().clients())
    with TestClient(app) as http:
        yield NS(http=http, ai=ai, store=app.state.pip_chats, database=database)


def send(pip, message, chat_id=None, headers=AUTH):
    body = {'message': message} if chat_id is None else {'message': message, 'chat_id': chat_id}
    return pip.http.post(BASE + '/route', json=body, headers=headers)


def chats(pip, headers=AUTH):
    return pip.http.get(BASE + '/chats', headers=headers).json()['chats']


def read(pip, chat_id, headers=AUTH):
    return pip.http.get(f'{BASE}/chats/{chat_id}', headers=headers)


def moment(value):
    return datetime.fromisoformat(value)


def seed(pip, title, at, owner=OWNER):
    return pip.store.create(owner, title, [chat_message('user', title, at)])['_id']


def recently(**ago):
    value = datetime.now(timezone.utc) - timedelta(**ago)
    return value.replace(microsecond=0)


def test_a_first_message_creates_a_chat_with_the_model_title(pip):
    body = send(pip, 'replan my week 1').json()
    summary = body.pop('chat')
    assert body['destination']['target'] == 'roadmap_adviser_chat'
    assert summary['title'] == 'Replan week 1' and moment(summary['created_at']) == moment(summary['updated_at'])
    saved = read(pip, summary['id']).json()
    assert {key: saved[key] for key in summary} == summary
    assert [(item['role'], item['content'], item['destination']) for item in saved['messages']] == [
        ('user', 'replan my week 1', None), ('pip', 'Let’s replan it.', body['destination'])]
    assert len({item['id'] for item in saved['messages']}) == 2
    assert chats(pip) == [summary] and pip.ai.calls == 1


def test_the_model_title_is_cleaned_and_capped(pip):
    pip.ai.output = PipRoute(target='jobs', reply='Here are jobs.', title='  Find\n data   analyst ' + 'openings ' * 20)
    title = send(pip, 'jobs please').json()['chat']['title']
    assert title.startswith('Find data analyst openings') and len(title) <= 60 and title.endswith('openings')


@pytest.mark.parametrize('output,error', [(None, AIError('unavailable', True)),
    (PipRoute(target='skills_profile', reply='Let’s look.'), None), (PipRoute(target=None, reply='Not sure.', title='   '), None)])
def test_a_missing_model_title_comes_from_the_message(pip, output, error):
    pip.ai.output, pip.ai.error = output, error
    assert send(pip, 'How do I improve my SQL?').json()['chat']['title'] == 'Improve SQL'
    assert pip.ai.calls == 1


def test_a_null_target_keeps_the_model_title(pip):
    pip.ai.output = PipRoute(target=None, reply='Pick one.', title='Check the weather')
    body = send(pip, 'What is the weather like?').json()
    assert body['destination'] is None and body['chat']['title'] == 'Check the weather'
    assert read(pip, body['chat']['id']).json()['messages'][1]['destination'] is None


@pytest.mark.parametrize('message,title', [('replan my week 1', 'Replan week 1'), ('how do I improve my SQL?', 'Improve SQL'),
    ('Please can you help me update my CV.', 'Update CV'), ('I want to learn Python', 'Learn Python'),
    ('I’d like to find jobs', 'Find jobs'), ('Helpful mentors', 'Helpful mentors'), ('please', 'Please'), ('???', '???'),
    ('a' * 80, 'A' + 'a' * 59), ('explain ' + 'data ' * 20, 'Explain' + ' data' * 10)])
def test_derived_titles(message, title):
    assert derived_title(message) == title
    assert chat_title(None, message) == title


def test_a_follow_up_is_appended_and_keeps_the_title(pip):
    first = send(pip, 'replan my week 1').json()['chat']
    pip.ai.output = PipRoute(target='jobs', reply='Here are jobs.', title='Find jobs')
    second = send(pip, 'now find me jobs', first['id']).json()['chat']
    assert second['id'] == first['id'] and second['title'] == 'Replan week 1' and second['created_at'] == first['created_at']
    assert moment(second['updated_at']) >= moment(first['updated_at'])
    messages = read(pip, first['id']).json()['messages']
    assert [item['content'] for item in messages] == ['replan my week 1', 'Let’s replan it.', 'now find me jobs', 'Here are jobs.']
    assert messages[3]['destination']['target'] == 'jobs'
    assert len(chats(pip)) == 1


def test_a_null_chat_id_starts_a_new_chat(pip):
    first = send(pip, 'replan my week 1').json()['chat']
    second = pip.http.post(BASE + '/route', json={'message': 'replan my week 1', 'chat_id': None}, headers=AUTH).json()['chat']
    assert first['id'] != second['id'] and len(chats(pip)) == 2


def test_another_account_cannot_read_or_append_to_a_chat(pip):
    chat_id = send(pip, 'replan my week 1').json()['chat']['id']
    for response in (read(pip, chat_id, OTHER_AUTH), send(pip, 'mine now', chat_id, OTHER_AUTH), read(pip, 'missing'), send(pip, 'hello', 'missing')):
        assert response.status_code == 404 and response.json()['code'] == 'not_found'
    assert chats(pip, OTHER_AUTH) == [] and pip.ai.calls == 1
    assert len(read(pip, chat_id).json()['messages']) == 2


@pytest.mark.parametrize('path', ['/chats', '/chats/anything'])
def test_chats_require_a_signed_in_user(pip, path):
    assert pip.http.get(BASE + path).status_code == 401


def test_chats_list_newest_first_and_at_most_fifty(pip):
    ids = [seed(pip, f'Chat {number}', recently(minutes=100 - number)) for number in range(MAX_CHATS + 2)]
    seed(pip, 'Someone else', recently(), OTHER)
    listed = chats(pip)
    assert [item['id'] for item in listed] == ids[::-1][:MAX_CHATS]
    send(pip, 'back to this one', ids[0])
    assert chats(pip)[0]['id'] == ids[0]


def test_an_expired_chat_is_hidden_and_cannot_be_continued(pip):
    expired = seed(pip, 'Old', datetime.now(timezone.utc) - RETENTION - timedelta(minutes=1))
    live = seed(pip, 'Recent', datetime.now(timezone.utc) - RETENTION + timedelta(minutes=5))
    assert RETENTION == timedelta(days=90)
    assert [item['id'] for item in chats(pip)] == [live]
    assert read(pip, expired).status_code == 404
    assert send(pip, 'continue', expired).status_code == 404 and pip.ai.calls == 0


def test_each_message_restarts_the_retention_period(pip):
    chat_id = seed(pip, 'Nearly gone', recently(days=89))
    before = pip.store.get(OWNER, chat_id)['expires_at']
    send(pip, 'still using this', chat_id)
    row = pip.store.get(OWNER, chat_id)
    assert row['expires_at'] == row['updated_at'] + RETENTION and row['expires_at'] - before > timedelta(days=88)


def test_a_long_chat_keeps_its_latest_messages(pip):
    at = recently(minutes=1)
    chat_id = pip.store.create(OWNER, 'Long', [chat_message('user', str(number), at) for number in range(MAX_MESSAGES)])['_id']
    send(pip, 'one more', chat_id)
    messages = read(pip, chat_id).json()['messages']
    assert len(messages) == MAX_MESSAGES and messages[0]['content'] == '2' and messages[-2]['content'] == 'one more'


@pytest.mark.parametrize('database', ['mongodb'], indirect=True)
def test_mongodb_expires_chats_with_a_ttl_index(pip):
    indexes = pip.database.career_pip_chats.index_information()
    assert any(index['key'] == [('expires_at', 1)] and index['expireAfterSeconds'] == 0 for index in indexes.values())


def test_contract_matches_the_pip_routes():
    saved = json.loads((Path(__file__).resolve().parents[3] / 'contracts/api/career.yaml').read_text())
    current = create_app().openapi()
    paths = [path for path in current['paths'] if path.startswith(BASE)]
    assert len(paths) == 4
    for path in paths:
        assert saved['paths'][path] == current['paths'][path]
    for name in current['components']['schemas']:
        if name.startswith('Pip'):
            assert saved['components']['schemas'][name] == current['components']['schemas'][name]


def record(pip, headers=AUTH, **body):
    return pip.http.put(BASE + '/records', json=body, headers=headers)


def test_chats_on_other_screens_are_listed_once_each_with_their_page(pip):
    first = record(pip, kind='skill', subject='C++ design', title='C++ design · Skill rating').json()
    again = record(pip, kind='skill', subject='C++ design', title='C++ design · Practice').json()
    record(pip, kind='goal_refine', title='Refine goal: Analyst')
    record(pip, kind='cv_review', subject='cv-1', title='CV review: synthetic.pdf')
    assert again['id'] == first['id']
    assert {(chat['title'], chat['href']) for chat in chats(pip)} == {
        ('C++ design · Practice', '/cv?rate=C%2B%2B+design'),
        ('Refine goal: Analyst', '/career-goal/chat?refine=1'),
        ('CV review: synthetic.pdf', '/cv?review=cv-1')}
    assert chats(pip, OTHER_AUTH) == []


def test_a_recorded_quiz_keeps_its_transcript(pip):
    turns = [{'role': 'pip', 'content': 'What is a baseline?'}, {'role': 'user', 'content': 'A reference model.'}]
    chat = record(pip, kind='quiz', subject='task-1', title='Check yourself: Baselines', messages=turns).json()
    record(pip, kind='quiz', subject='task-1', title='Check yourself: Baselines')
    assert chat['href'] is None
    assert [(item['role'], item['content']) for item in read(pip, chat['id']).json()['messages']] == [
        ('pip', 'What is a baseline?'), ('user', 'A reference model.')]
    assert read(pip, chat['id'], OTHER_AUTH).status_code == 404


@pytest.mark.parametrize('kind,href,turns', [('roadmap', '/roadmap', []), ('goal', '/career-goal/chat', []),
    ('quiz', None, [{'role': 'pip', 'content': 'What is a baseline?'}])])
def test_a_chat_from_another_screen_can_be_continued(pip, kind, href, turns):
    chat = record(pip, kind=kind, subject='synthetic', title='Synthetic chat', messages=turns).json()
    pip.ai.output = PipRoute(target='jobs', reply='Here are jobs.', title='Find jobs')
    for number, message in enumerate(('find me jobs', 'and more')):
        body = send(pip, message, chat['id']).json()
        assert {key: body['chat'][key] for key in ('id', 'kind', 'href', 'title')} == {
            'id': chat['id'], 'kind': kind, 'href': href, 'title': 'Synthetic chat'}
        assert [turn.content for turn in pip.ai.requests[number].conversation] == [
            *[turn['content'] for turn in turns], *['find me jobs', 'Here are jobs.'][:number * 2], message]
    assert [item['content'] for item in read(pip, chat['id']).json()['messages']] == [
        *[turn['content'] for turn in turns], 'find me jobs', 'Here are jobs.', 'and more', 'Here are jobs.']
    assert send(pip, 'mine now', chat['id'], OTHER_AUTH).status_code == 404
    assert len(chats(pip)) == 1


def test_recording_a_chat_again_keeps_the_turns_added_in_the_side_chat(pip):
    turns = [{'role': 'user', 'content': 'yes'}, {'role': 'pip', 'content': 'What is a baseline?'}]
    chat = record(pip, kind='roadmap', title='Roadmap planning', messages=turns).json()
    pip.ai.output = PipRoute(target=None, reply='Noted.', title=None)
    send(pip, 'make it lighter', chat['id'])
    record(pip, kind='roadmap', title='Roadmap planning', messages=[*turns, {'role': 'user', 'content': 'yes'}])
    assert [item['content'] for item in read(pip, chat['id']).json()['messages']] == [
        'yes', 'What is a baseline?', 'make it lighter', 'Noted.', 'yes']


def test_a_record_cannot_pose_as_a_helper_chat(pip):
    assert record(pip, kind='helper', title='Synthetic').status_code == 422
