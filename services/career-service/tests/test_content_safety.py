"""Synthetic Decisions responses and Career API calls. Persistence checks use disposable MongoDB."""
import asyncio
import json
import logging
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import httpx
import pytest
from elo_shared.content_safety import ALLOW, EXPLICIT_CONTENT, LEGAL_ADVICE, SAFE_CHAT_TITLE, safety_reply

from app.ai.pip_route import PipRoute
from app.api.v1 import workspace
from app.clients.decisions import DecisionsClient, DecisionsError, check_career_safety
from app.repositories.goals import now
from app.workflows import pip_actions, pip_adviser, pip_route
from tests import test_discovery as discovery, test_goal_flow as exploration, test_pip_route as pip
from tests import test_workspace as goals
from tests.api_views import goal_content
from tests.test_discovery import flow as discovery_flow
from tests.test_goal_flow import flow as exploration_flow
from tests.test_workspace import flow as workspace_flow


def predicates(explicit=0.01, legal=0.01):
    return [
        {'name': 'explicit_content', 'type': 'predicate', 'probability': explicit},
        {'name': 'legal_advice', 'type': 'predicate', 'probability': legal},
    ]


@pytest.mark.parametrize('answers,category,source', [
    ([{'name': 'message_kind', 'type': 'refusal'}], EXPLICIT_CONTENT, 'decisions_refusal'),
    ([*predicates(), {'name': 'plan_question', 'type': 'refusal'}], EXPLICIT_CONTENT, 'decisions_refusal'),
    (predicates(explicit=0.6), EXPLICIT_CONTENT, 'decisions'),
    (predicates(legal=0.75), LEGAL_ADVICE, 'decisions'),
])
def test_block_precedes_routing_even_when_choices_are_missing(monkeypatch, answers, category, source):
    decisions, seen = pip.decisions_client(monkeypatch, {'answers': answers})
    verdict = asyncio.run(decisions.classify('Can you help?'))
    assert not verdict.page_help and not verdict.plan_next_week and verdict.plan_question == 'other'
    assert verdict.safety.blocked and verdict.safety.category == category and verdict.safety.source == source
    safety = asyncio.run(decisions.check_safety('Can you help?', surface='discovery', context={'stage': 'start'}))
    assert safety == verdict.safety
    payload = json.loads(seen[-1].content)
    assert payload['prompt_cache_key'] == 'career-safety-v1'
    assert [q['name'] for q in payload['questions']] == ['explicit_content', 'legal_advice']
    assert payload['input'][0]['content'][0]['data'] == {
        'latest_user_message': 'Can you help?', 'context': {'stage': 'start'}}


@pytest.mark.parametrize('failure', [None, httpx.ReadTimeout('synthetic'), 503, {'answers': []}])
def test_fallback_on_unconfigured_or_failed_decisions(monkeypatch, caplog, failure):
    decisions, seen = pip.decisions_client(monkeypatch, failure)
    if failure is None:
        decisions.api_key = ''
    caplog.set_level(logging.INFO, logger='uvicorn.error.pip_decisions')
    assert asyncio.run(decisions.check_safety('  ', surface='discovery')) == ALLOW and not seen
    message = 'Can I sue my employer?'
    verdict = asyncio.run(decisions.classify(message))
    assert verdict.safety.blocked and verdict.safety.category == LEGAL_ADVICE
    assert verdict.safety.source == 'fallback'
    safety = asyncio.run(decisions.check_safety('OnlyFans', surface='discovery'))
    assert safety.blocked and safety.category == EXPLICIT_CONTENT and safety.source == 'fallback'
    assert 'service=career surface=discovery category=explicit_content source=fallback' in caplog.text
    assert message not in caplog.text and 'OnlyFans' not in caplog.text and 'fixture-decisions-secret' not in caplog.text
    if failure is None:
        assert not seen
    else:
        assert 'career_safety_failed surface=discovery reason=' in caplog.text
    with pytest.raises(DecisionsError):
        asyncio.run(decisions.classify('Help with my career'))


def test_bad_safety_schema_preserves_valid_choices_but_still_checks_locally(monkeypatch):
    reply = {'answers': [{'type': 'choice', 'name': 'message_kind', 'choice': 'page_help', 'confidence': 1},
                         *predicates(legal='invalid')]}
    decisions, _ = pip.decisions_client(monkeypatch, reply)
    safe = asyncio.run(decisions.classify('What is this page?'))
    assert safe.page_help and not safe.safety.blocked
    blocked = asyncio.run(decisions.classify('What is this page? Is my NDA enforceable?'))
    assert not blocked.page_help and blocked.safety.category == LEGAL_ADVICE


def test_missing_safety_method_falls_back_across_fields():
    app = SimpleNamespace(state=SimpleNamespace(decisions=SimpleNamespace()))
    result = asyncio.run(check_career_safety(app, 'Analyst', None, 'Sex work', surface='goal_edit'))
    assert result.blocked and result.category == EXPLICIT_CONTENT


@pytest.mark.parametrize('message', [
    'How can I become a lawyer or a paralegal in Singapore?',
    'How do I prepare for a legal counsel interview?',
    'Which skills do I need for penetration testing?',
])
def test_legitimate_careers_reach_pip_without_decisions(message):
    ai = pip.FakeAI(PipRoute(target=None, reply='Here are some options.'))
    assert pip.ask(ai, message).json()['reply'] == 'Here are some options.'
    assert len(ai.calls) == 1


@pytest.mark.parametrize('message,path', [
    ('Plan next week', '/roadmap'),
    ('Find an expert', '/chats-socials'),
    ('What can I do here?', '/chats-socials'),
])
def test_pip_block_wins_over_shortcuts_and_is_omitted_from_follow_up(monkeypatch, message, path):
    choices = [item for item in pip.planning('plan_next_week')['answers'] if item['type'] == 'choice']
    answers = [*choices, *predicates(legal=0.98)]
    decisions, seen = pip.decisions_client(monkeypatch, {'answers': answers})
    ai = pip.FakeAI(PipRoute(target=None, reply='Consider law school.'))
    with pip.client(ai, decisions_client=decisions) as client:
        with monkeypatch.context() as patch:
            for module, name in ((pip_route, 'model_route'), (pip_actions, 'run'), (pip_adviser, 'ask'),
                                 (pip_adviser, 'task_answer'), (pip_adviser, 'continue_task')):
                patch.setattr(module, name, AsyncMock(side_effect=AssertionError(name)))
            response = client.post(pip.ROUTE, headers=pip.AUTH, json={'message': message, 'path': path})
        assert response.status_code == 200, response.text
        result = response.json()
        assert result['reply'] == safety_reply(LEGAL_ADVICE) and result['chat']['title'] == SAFE_CHAT_TITLE
        assert result['destination'] is None and result['offer'] is None and result['actions'] == []
        assert not ai.calls and len(seen) == 1
        chat_id = result['chat']['id']
        stored = client.app.state.pip_chats.get(pip.OWNER, chat_id)['messages']
        assert [m['content'] for m in stored] == [message, safety_reply(LEGAL_ADVICE)]
        assert all(m['_exclude_from_model'] for m in stored)
        transcript = client.get(f'/api/v1/career/pip/chats/{chat_id}', headers=pip.AUTH).json()
        assert [m['content'] for m in transcript['messages']] == [m['content'] for m in stored]
        assert all('_exclude_from_model' not in m for m in transcript['messages'])
        answers[:] = pip.answers('other')['answers']
        follow_up = 'How do I become a lawyer?'
        response = client.post(pip.ROUTE, headers=pip.AUTH, json={'message': follow_up, 'chat_id': chat_id})
        assert response.json()['reply'] == 'Consider law school.'
        assert [m.content for m in ai.calls[0][0].conversation] == [follow_up]


def test_task_continuation_gets_standalone_check_and_preserves_safe_history(monkeypatch):
    reply = {'answers': [{'type': 'refusal'}]}
    decisions, seen = pip.decisions_client(monkeypatch, reply)
    continuation = AsyncMock(return_value='Try a join.')
    monkeypatch.setattr(pip_adviser, 'continue_task', continuation)
    with pip.client(pip.FakeAI(), decisions_client=decisions) as client:
        record = client.put('/api/v1/career/pip/records', headers=pip.AUTH, json={
            'kind': 'task', 'title': 'SQL practice', 'subject': 'session:123',
            'messages': [{'role': 'user', 'content': 'Help with SQL'}, {'role': 'pip', 'content': 'Which topic?'}]})
        chat_id = record.json()['id']
        result = client.post(pip.ROUTE, headers=pip.AUTH, json={'message': 'Help me', 'chat_id': chat_id}).json()
        assert result['reply'] == safety_reply(EXPLICIT_CONTENT) and result['chat']['title'] == 'SQL practice'
        continuation.assert_not_called()
        assert json.loads(seen[0].content)['prompt_cache_key'] == 'career-safety-v1'
        reply['answers'] = predicates()
        result = client.post(pip.ROUTE, headers=pip.AUTH, json={'message': 'Joins', 'chat_id': chat_id}).json()
        assert result['reply'] == 'Try a join.' and len(seen) == 2
        history = continuation.await_args.args[3]
        assert [m['content'] for m in history] == ['Help with SQL', 'Which topic?']


def test_discovery_refusal_is_atomic_replayable_and_excluded_from_model(discovery_flow, monkeypatch):
    client, db, ai, sources = discovery_flow
    row = discovery.start(discovery_flow, 'I enjoy problem solving', choose=False)
    assert row['directions'] and row['decision']['memory']['interests']
    ai.calls.clear()
    sources.grounding.clear()
    reply = {'answers': predicates(legal=0.95)}
    client.app.state.decisions, seen = pip.decisions_client(monkeypatch, reply)
    launch = Mock()
    monkeypatch.setattr(client.app.state.discovery, 'launch', launch)
    key = str(uuid4())
    message = 'Hello'
    before = db.research_contexts.find_one({'_id': row['id']})
    checkpoints = db.career_checkpoints.count_documents({})
    blocked = discovery.send(discovery_flow, row, message, key)
    assert blocked['version'] == row['version'] + 1
    assert blocked['messages'] == [*row['messages'], {'role': 'user', 'content': message},
                                   {'role': 'assistant', 'content': safety_reply(LEGAL_ADVICE)}]
    assert discovery.current(discovery_flow) == blocked
    assert discovery.send(discovery_flow, row, message, key) == blocked
    for retry_key, text in ((key, 'Changed'), (str(uuid4()), message)):
        stale = client.post(f"{discovery.BASE}/{row['id']}/messages", headers=discovery.headers(key=retry_key),
                            json={'expected_version': row['version'], 'message': text})
        assert stale.status_code == 409
    assert len(seen) == 1 and not ai.calls and not sources.calls and not sources.grounding
    launch.assert_not_called()
    assert db.career_checkpoints.count_documents({}) == checkpoints
    after = db.research_contexts.find_one({'_id': row['id']})
    assert all(m['_exclude_from_model'] for m in after['messages'][-2:])
    assert len(after['receipts']) == len(before['receipts']) + 1
    for field in ('decision', 'scope', 'directions', 'stage', 'status'):
        assert before.get(field) == after.get(field)
    reply['answers'] = predicates()
    follow_up = 'Question: What about roles in legal technology?'
    discovery.send(discovery_flow, blocked, follow_up)
    request, _ = ai.contexts[-1]
    assert [m.content for m in request.conversation] == [*(m['content'] for m in row['messages']), follow_up]


def test_discovery_block_does_not_wake_waiting_research(discovery_flow, monkeypatch):
    client, db, ai, sources = discovery_flow
    row = client.post(discovery.BASE, headers=discovery.headers(), json={'consent': True}).json()['session']
    db.research_contexts.update_one({'_id': row['id']}, {'$set': {
        'status': 'waiting', 'next_attempt_at': now() + timedelta(hours=1)}})
    launch = Mock()
    monkeypatch.setattr(client.app.state.discovery, 'launch', launch)
    key = str(uuid4())
    for _ in range(2):
        result = discovery.send(discovery_flow, row, 'Is my contract enforceable?', key)
        assert result['status'] == 'waiting' and result['decision'] is None
        assert result['messages'][-1]['content'] == safety_reply(LEGAL_ADVICE)
    launch.assert_not_called()
    assert not ai.calls and not sources.grounding and not sources.calls


def test_discovery_rechecks_version_after_safety(discovery_flow, monkeypatch):
    client, db, ai, sources = discovery_flow
    row = client.post(discovery.BASE, headers=discovery.headers(), json={'consent': True}).json()['session']

    async def concurrent_change(text, **kwargs):
        db.research_contexts.update_one({'_id': row['id']}, {'$inc': {'version': 1}})
        return await DecisionsClient(None).check_safety(text, **kwargs)

    monkeypatch.setattr(client.app.state.decisions, 'check_safety', concurrent_change)
    response = client.post(f"{discovery.BASE}/{row['id']}/messages", headers=discovery.headers(),
                           json={'expected_version': row['version'], 'message': 'OnlyFans'})
    assert response.status_code == 409
    saved = db.research_contexts.find_one({'_id': row['id']})
    assert not saved['messages'] and not saved['receipts'] and not ai.calls and not sources.calls


def test_workspace_chat_checks_before_budget_or_edit(workspace_flow, monkeypatch):
    client, db, ai, sources = workspace_flow
    assert goals.ingest(workspace_flow).status_code == 202
    current = goals.wait(workspace_flow)
    ai.calls.clear()
    sources.calls.clear()
    client.app.state.decisions, seen = pip.decisions_client(monkeypatch, {'answers': predicates(legal=0.95)})
    before = db.career_goals.find_one({'user_id': goals.OWNER, 'record_type': 'goal'})
    monkeypatch.setattr(workspace, 'research_budget', Mock(side_effect=AssertionError('research budget')))
    for mode in ('question', 'refine'):
        response = client.post(goals.BASE + '/messages', headers=goals.headers(), json={
            'session_id': current['session_id'], 'expected_version': current['revision'],
            'mode': mode, 'message': 'Does this agreement bind me?'})
        assert response.status_code == 200, response.text
        result = response.json()
        assert result['reply'] == safety_reply(LEGAL_ADVICE) and result['proposed_skills'] is None
        assert not result['edit_status'] and not result['workspace']
    assert len(seen) == 2 and not ai.calls and not sources.calls
    assert db.career_goals.find_one({'_id': before['_id']}) == before


def test_jd_block_precedes_input_claim_and_job_identification(workspace_flow, monkeypatch):
    client, db, ai, sources = workspace_flow
    client.app.state.decisions, seen = pip.decisions_client(monkeypatch, {'answers': [{'type': 'refusal'}]})
    response = goals.ingest(workspace_flow, 'Job advert for a synthetic role')
    assert response.status_code == 422 and response.json()['detail'] == safety_reply(EXPLICIT_CONTENT)
    assert len(seen) == 1 and not ai.calls and not sources.calls
    assert db.career_goals.count_documents({}) == 0
    assert db.career_state.find_one({'_id': goals.OWNER}) is None


def test_manual_edit_checks_all_fields_in_one_request_and_does_not_save(workspace_flow, monkeypatch):
    client, db, ai, sources = workspace_flow
    assert goals.ingest(workspace_flow).status_code == 202
    current = goals.wait(workspace_flow)
    ai.calls.clear()
    sources.calls.clear()
    client.app.state.decisions, seen = pip.decisions_client(monkeypatch, {'answers': predicates(explicit=0.91)})
    before = db.career_goals.find_one({'user_id': goals.OWNER, 'record_type': 'goal'})
    content = goal_content(current['current']['goal'])
    content.update(role='Specialist', field='Sales', company='Synthetic', summary='Updated goal')
    content['skills'][0].update(name='Presentations', context='Sales pitches', evidence='Explain a solution')
    response = client.patch(goals.BASE + '/review', headers=goals.headers(), json={
        'session_id': current['session_id'], 'expected_version': current['revision'], 'content': content})
    assert response.status_code == 422 and response.json()['detail'] == safety_reply(EXPLICIT_CONTENT)
    request, = seen
    data = json.loads(request.content)['input'][0]['content'][0]['data']
    for value in ('Specialist', 'Sales', 'Synthetic', 'Updated goal', 'Presentations', 'Sales pitches', 'Explain a solution'):
        assert value in data['latest_user_message'].splitlines()
    assert not ai.calls and not sources.calls
    assert db.career_goals.find_one({'_id': before['_id']}) == before


def test_exploration_block_does_not_advance_and_skip_does_not_screen(exploration_flow, monkeypatch):
    client, db, ai, _ = exploration_flow
    draft = exploration.start(client)
    client.app.state.decisions, seen = pip.decisions_client(monkeypatch, httpx.ReadTimeout('synthetic'))
    before = db.career_goals.find_one({'record_type': 'exploration_draft'})
    response = exploration.turn(client, draft, answer='Can I sue my employer?')
    assert response.status_code == 422 and response.json()['detail'] == safety_reply(LEGAL_ADVICE)
    assert not ai.inputs and db.career_goals.find_one({'_id': before['_id']}) == before
    skipped = exploration.turn(client, draft, answer=None, skip=True)
    assert skipped.status_code == 200 and skipped.json()['version'] == draft['version'] + 1
    assert len(seen) == len(ai.inputs) == 1
