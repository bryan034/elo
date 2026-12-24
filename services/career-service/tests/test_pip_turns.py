import json
import os
from copy import deepcopy
from uuid import uuid4

import httpx
import pytest
from pymongo import MongoClient
from pymongo.errors import AutoReconnect

from app.ai.pip_route import PipRoute
from tests.pip_upstreams import Services, today
from tests.test_pip_route import AUTH, ROUTE, FakeAI, client

CHATS = '/api/v1/career/pip/chats'
MESSAGE = 'Add 20 minutes to review database joins today at 6 pm.'


class SessionService(Services):
    def __init__(self):
        super().__init__()
        self.bodies = deepcopy(self.bodies)
        self.writes = []

    def handle(self, request):
        if request.url.path.endswith('/sessions/add'):
            body = json.loads(request.content)
            state = self.bodies['roadmaps']
            if body['expected_version'] != state['version']:
                return httpx.Response(409)
            self.writes.append(body['mutation_id'])
            state['version'] += 1
            return httpx.Response(200, json=state)
        return super().handle(request)


@pytest.fixture(params=['memory', 'mongo'])
def database(request):
    if request.param == 'memory':
        yield None
        return
    uri = os.getenv('MONGODB_TEST_URI')
    if not uri:
        pytest.skip('Requires disposable MongoDB')
    with MongoClient(uri, serverSelectionTimeoutMS=3000) as mongo:
        db = mongo['elo_pip_turn_test_' + uuid4().hex]
        try:
            yield db
        finally:
            mongo.drop_database(db.name)


def action():
    return FakeAI(PipRoute(target=None, reply='I will try to add that task.', actions=[
        {'kind': 'add_task', 'title': 'Review database joins', 'date': today(),
         'duration_minutes': 20, 'start_time': '18:00'}]))


@pytest.mark.parametrize('legacy', [True, False])
def test_transcript_failure_does_not_repeat_accepted_action(database, monkeypatch, legacy):
    targets, ai = SessionService(), action()
    post = {'message': MESSAGE}
    if not legacy:
        post['turn_id'] = str(uuid4())
    with client(ai, targets, database=database) as http:
        def interrupted(*args):
            raise AutoReconnect('synthetic conversation save failed')

        with monkeypatch.context() as patch:
            patch.setattr(http.app.state.pip_chats, 'create', interrupted)
            assert http.post(ROUTE, json=post, headers=AUTH).status_code == 503
        assert len(targets.writes) == 1
        answer = http.post(ROUTE, json=post, headers=AUTH)
        assert answer.status_code == 200
        assert answer.json()['actions'][0]['status'] == 'done'
        assert len(targets.writes) == len(ai.calls) == 1
        assert len(http.get(CHATS, headers=AUTH).json()['chats']) == 1
        if not legacy:
            assert http.post(ROUTE, json=post, headers=AUTH).json() == answer.json()
            assert len(targets.writes) == len(ai.calls) == 1


def test_retry_after_append_acknowledgement_loss_and_id_conflict(database, monkeypatch):
    targets, ai = SessionService(), action()
    with client(ai, targets, database=database) as http:
        first = http.post(ROUTE, json={'message': MESSAGE, 'turn_id': str(uuid4())}, headers=AUTH).json()
        chat_id = first['chat']['id']
        post = {'message': MESSAGE, 'turn_id': str(uuid4()), 'chat_id': chat_id}
        store = http.app.state.pip_chats
        append = store.append

        def interrupted(*args):
            append(*args)
            raise AutoReconnect('synthetic acknowledgement lost')

        with monkeypatch.context() as patch:
            patch.setattr(store, 'append', interrupted)
            assert http.post(ROUTE, json=post, headers=AUTH).status_code == 503
        retry = http.post(ROUTE, json=post, headers=AUTH)
        assert retry.status_code == 200
        assert http.post(ROUTE, json=post, headers=AUTH).json() == retry.json()
        assert http.post(ROUTE, json={**post, 'message': 'Different message'}, headers=AUTH).status_code == 409
        assert len(set(targets.writes)) == len(targets.writes) == len(ai.calls) == 2
        assert len(http.get(f'{CHATS}/{chat_id}', headers=AUTH).json()['messages']) == 4
        assert http.delete(f'{CHATS}/{chat_id}', headers=AUTH).status_code == 204
        if database is not None:
            assert not database.career_pip_turns.find_one({'result': {'$exists': True}})


def test_unconfirmed_receipt_does_not_redispatch(database, monkeypatch):
    targets = SessionService()
    post = {'message': MESSAGE, 'turn_id': str(uuid4())}
    with client(action(), targets, database=database) as http:
        def interrupted(*args):
            raise AutoReconnect('synthetic receipt write error')

        with monkeypatch.context() as patch:
            patch.setattr(http.app.state.pip_chats.turns, 'save', interrupted)
            assert http.post(ROUTE, json=post, headers=AUTH).status_code == 503
        assert http.post(ROUTE, json=post, headers=AUTH).status_code == 409
        assert len(targets.writes) == 1
