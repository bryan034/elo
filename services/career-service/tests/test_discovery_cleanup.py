"""A saved career goal removes every other discovery chat and stops its research."""
import asyncio
import threading
import time
import pytest
from bson import ObjectId
from app.repositories.goals import now
from tests.test_discovery import OWNER, confirm, flow, headers, start, wait

DISCOVERIES = '/api/v1/career/discoveries'


def until(condition, message):
    for _ in range(400):
        if condition():return
        time.sleep(.01)
    pytest.fail(message)


def legacy_chat(db, **values):
    identifier = str(ObjectId()); stamp = now()
    db.research_contexts.insert_one({'_id': identifier, 'kind': 'career_discovery', 'owner': OWNER, 'version': 1, 'status': 'conversation',
        'decision': None, 'messages': [{'role': 'user', 'content': 'Hi'}], 'receipts': [], 'created_at': stamp, 'updated_at': stamp, **values})
    return identifier


def blocked_first_plan(ai):
    release = threading.Event(); plans = []
    async def hook(request, _data):
        if request.stage != 'discovery_plan':return
        plans.append(request)
        if len(plans) == 1:
            while not release.is_set():await asyncio.sleep(.01)
    ai.hook = hook
    return release, plans


@pytest.mark.parametrize('flow', ['free', 'premium'], indirect=True)
def test_a_discovery_goal_removes_legacy_chats_and_cancels_their_research(flow):
    client, db, ai, _ = flow
    release, plans = blocked_first_plan(ai)
    suggested = start(flow, choose=False)
    idle = legacy_chat(db)
    stamp = now()
    stuck = legacy_chat(db, status='researching', run='legacy-run', lease=None, lease_until=stamp, next_attempt_at=stamp,
        scope={'field': 'Software Engineering', 'area': 'Software Engineering'}, account_type='premium', publication_selection_version=0)
    client.get(f"{DISCOVERIES}/{stuck}", headers=headers())
    until(lambda: len(plans) == 1, 'the legacy research did not start')
    saved = wait(flow, confirm(flow, suggested, 'Software Engineering'))
    assert saved['stage'] == 'career_goal_updated'
    for removed in (idle, stuck):
        assert client.get(f"{DISCOVERIES}/{removed}", headers=headers()).status_code == 404
    assert client.get(DISCOVERIES + '/current', headers=headers()).json()['session']['id'] == saved['id']
    until(lambda: stuck not in client.app.state.discovery.tasks, 'the removed research kept running')
    calls = len(ai.calls); release.set(); time.sleep(.2)
    assert len(ai.calls) == calls
    assert db.research_contexts.count_documents({'owner': OWNER, 'kind': 'career_discovery'}) == 1


def test_removed_list_publish_and_research_routes_are_gone(flow):
    client = flow[0]
    row = start(flow, choose=False)
    assert client.get(DISCOVERIES, headers=headers()).status_code == 405
    for path in ('publish', 'research'):
        response = client.post(f"{DISCOVERIES}/{row['id']}/{path}", headers=headers(), json={'expected_version': row['version']})
        assert response.status_code == 404


def test_premium_restart_opens_a_chat_that_a_repeated_cleanup_keeps(flow):
    client, db, _, _ = flow
    old = wait(flow, start(flow))
    goal = client.get('/api/v1/career/goals/current', headers=headers()).json()
    fresh = client.post(DISCOVERIES + '/restart', headers=headers(),
        json={'confirmed': True, 'goal_id': goal['goal']['_id'], 'expected_selection_version': goal['selection_version']})
    assert fresh.status_code == 200, fresh.text
    client.app.state.goal_store.clear_discoveries(OWNER)
    kept = {row['_id'] for row in db.research_contexts.find({'owner': OWNER, 'kind': 'career_discovery'})}
    assert kept == {fresh.json()['session']['id']} and old['id'] not in kept


@pytest.mark.parametrize('flow', ['free'], indirect=True)
def test_a_free_account_with_a_goal_keeps_its_chat_but_cannot_research_another_direction(flow):
    saved = wait(flow, start(flow))
    reopened = flow[0].post(DISCOVERIES, headers=headers(), json={'consent': True})
    assert reopened.status_code == 200 and reopened.json()['session']['id'] == saved['id']
    blocked = flow[0].post(f"{DISCOVERIES}/{saved['id']}/directions/confirm", headers=headers(),
        json={'expected_version': saved['version'], 'area': 'Backend Engineering'})
    assert blocked.status_code == 429 and blocked.json()['code'] == 'career_monthly_allowance'
    goal = flow[0].get('/api/v1/career/goals/current', headers=headers()).json()
    restarted = flow[0].post(DISCOVERIES + '/restart', headers=headers(),
        json={'confirmed': True, 'goal_id': goal['goal']['_id'], 'expected_selection_version': goal['selection_version']})
    assert restarted.status_code == 200
    suggested = start(flow, choose=False)
    assert suggested['id'] == restarted.json()['session']['id'] and suggested['stage'] == 'awaiting_direction'
    blocked = flow[0].post(f"{DISCOVERIES}/{suggested['id']}/directions/confirm", headers=headers(),
        json={'expected_version': suggested['version'], 'area': 'Software Engineering'})
    assert blocked.status_code == 429 and blocked.json()['code'] == 'career_monthly_allowance'
