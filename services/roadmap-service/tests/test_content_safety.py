"""Synthetic Decisions responses and owner-scoped Roadmap requests."""
import asyncio
import logging

import httpx
import pytest
from elo_shared.content_safety import EXPLICIT_CONTENT, LEGAL_ADVICE, safety_reply

from app.clients.decisions import DecisionsClient
from app.planning.curate import ASK_FOR_DETAILS
from app.schemas.checks import TaskAskDraft
from planner_fixtures import OWNER, draft
from test_planner_flow import H, PREFIX, Scripted, Sources, accepted, chat, client_for, read, request

ORDINARY = {'next_week_request': ('other', 1), 'curation_access': ('no_curation_request', 1)}
ROUTING = {'next_week_request': ('plan_next_week', 1), 'curation_access': ('outside_access', 1)}
REFUSAL = [{'name': 'next_week_request', 'type': 'refusal'}]


def data(payload):
    return payload['input'][0]['content'][0]['data']


@pytest.mark.parametrize('answers,category,source', [
    ({**ROUTING, EXPLICIT_CONTENT: 0.9}, EXPLICIT_CONTENT, 'decisions'),
    ({**ROUTING, LEGAL_ADVICE: 0.9}, LEGAL_ADVICE, 'decisions'),
    (REFUSAL, EXPLICIT_CONTENT, 'decisions_refusal'),
])
def test_safety_precedes_routing_in_one_call(decisions, answers, category, source, caplog):
    calls = decisions(answers)
    message = 'Synthetic request about next week.'
    with caplog.at_level(logging.INFO):
        verdict = asyncio.run(DecisionsClient(None).classify(
            {'latest_user_message': message, 'accessible_ranges': []}, chat=True))
    assert verdict.safety.blocked and (verdict.safety.category, verdict.safety.source) == (category, source)
    assert not verdict.plan_next_week and not verdict.outside_access
    [payload] = calls
    assert payload['prompt_cache_key'] == 'roadmap-pip-decisions-v2'
    assert {q['name'] for q in payload['questions']} == {
        'next_week_request', 'curation_access', EXPLICIT_CONTENT, LEGAL_ADVICE}
    assert 'content_safety_blocked service=roadmap' in caplog.text and message not in caplog.text


def test_invalid_predicates_keep_valid_routing_for_safe_messages(decisions):
    answers = [{'type': 'choice', 'name': 'next_week_request', 'choice': 'plan_next_week', 'confidence': 1}]
    decisions(answers, answers)
    client = DecisionsClient(None)
    allowed = asyncio.run(client.classify({'latest_user_message': 'Plan next week for law school.'}, chat=True))
    assert allowed.plan_next_week and not allowed.safety.blocked
    blocked = asyncio.run(client.classify({'latest_user_message': 'Can I sue my employer?'}, chat=True))
    assert blocked.safety.category == LEGAL_ADVICE and not blocked.plan_next_week


def test_unconfigured_checks_and_timeout_use_local_rules(monkeypatch):
    local = DecisionsClient(None)
    assert asyncio.run(local.classify({'latest_user_message': 'Find escort jobs.'}, chat=True)).safety.category == EXPLICIT_CONTENT
    assert not asyncio.run(local.check_safety('How do I become a lawyer?', surface='task_ask')).blocked
    assert not asyncio.run(local.check_safety('Practise penetration testing.', surface='task_ask')).blocked

    def timeout(request):
        raise httpx.ReadTimeout('Timed out', request=request)

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(timeout)) as http:
            client = DecisionsClient(http)
            verdict = await client.classify({'latest_user_message': 'Is my NDA enforceable?'}, chat=True)
            assert (verdict.safety.category, verdict.safety.source) == (LEGAL_ADVICE, 'fallback')
            grade = await client.check_safety_many('One', 'OnlyFans', 'Three', surface='task_check_grade')
            assert (grade.category, grade.source) == (EXPLICIT_CONTENT, 'fallback')

    monkeypatch.setenv('ROADMAP_DECISIONS_API_KEY', 'synthetic')
    asyncio.run(run())


class TaskModel(Scripted):
    async def generate(self, schema, instructions, context):
        if schema is TaskAskDraft:
            self.schemas.append(schema.__name__)
            self.contexts.append(context)
            return TaskAskDraft(reply='Try the first step.')
        return await super().generate(schema, instructions, context)


def test_blocked_chat_pair_is_visible_but_never_used_for_follow_ups(decisions):
    calls = decisions(ORDINARY, {**ROUTING, LEGAL_ADVICE: 1}, REFUSAL, ORDINARY)
    model = TaskModel([draft()], chats=[{'reply': 'Start with the API exercise.'}])
    with client_for(model, Sources('free')) as client:
        state = chat(client, accepted(client), 'What should I do first?')
        previous = state['messages'][-1]['content']
        store = client.app.state.store
        before = store.load(OWNER)
        generated = list(model.schemas)
        for message, category in [('Interpret this clause for me.', LEGAL_ADVICE), ('Another request.', EXPLICIT_CONTENT)]:
            state = chat(client, state, message)
            assert state['operation']['status'] == 'succeeded'
            assert [m['content'] for m in state['messages'][-2:]] == [message, safety_reply(category)]
            assert all('_exclude_from_model' not in m for m in state['messages'])
            saved = store.load(OWNER)
            assert all(m['_exclude_from_model'] for m in saved['messages'][-2:])
            assert saved['planner'] == before['planner'] and model.schemas == generated
        task_id = state['planner']['active']['editable_tasks'][0]['id']
        model.chats.append({'reply': 'Let’s see.', 'task_question': {'task_id': task_id}})
        follow_up = 'Explain the API task.'
        state = chat(client, state, follow_up)
        assert state['messages'][-1]['content'] == 'Try the first step.'
        assert [data(call)['previous_assistant_message'] for call in calls] == [None, previous, previous, previous]
        for schema in ('ChatTurn', 'TaskAskDraft'):
            messages = model.sent(schema)[-1]['messages']
            assert [m['content'] for m in messages] == ['What should I do first?', previous, follow_up]


def test_unconfigured_chat_blocks_before_planning_and_allows_a_legal_career_question():
    model = Scripted(chats=[{'reply': 'Practise research skills.'}])
    with client_for(model) as client:
        state = chat(client, read(client), 'Find me OnlyFans work.')
        assert state['messages'][-1]['content'] == safety_reply(EXPLICIT_CONTENT) and not model.schemas
        state = chat(client, state, 'How can I prepare for a paralegal interview?')
        assert state['operation']['status'] == 'succeeded'
        assert model.schemas == ['ChatTurn'] and len(model.contexts[0]['messages']) == 1


def test_blocked_message_cannot_supply_a_later_manual_task(decisions):
    decisions(REFUSAL, {**ORDINARY, 'curation_access': ('outside_access', 1)})
    action = {'kind': 'add', 'title': 'Draft a letter', 'description': 'Review the clause', 'date': '2030-02-15'}
    model = Scripted([draft()], chats=[{'reply': 'Checking.', 'task_actions': [action]}])
    with client_for(model, Sources('free')) as client:
        state = accepted(client)
        tasks = state['planner']['active']['editable_tasks']
        state = chat(client, state, 'Draft a letter. Review the clause.')
        state = chat(client, state, 'Add it on 15 February.')
        assert state['messages'][-1]['content'].endswith(ASK_FOR_DETAILS)
        assert state['planner']['active']['editable_tasks'] == tasks


@pytest.mark.parametrize('tier', ['free', 'premium'])
def test_task_routes_block_before_generation_without_writing(decisions, tier):
    calls = decisions({'curation_access': ('outside_access', 1), LEGAL_ADVICE: 1},
                      [{'type': 'refusal'}], {EXPLICIT_CONTENT: 1}, {})
    model = TaskModel([draft()])
    with client_for(model, Sources(tier)) as client:
        state = accepted(client)
        before = client.app.state.store.load(OWNER)
        generated = list(model.schemas)
        task_id = state['planner']['active']['editable_tasks'][0]['id']
        curation = request(client, '/tasks/curate', state, request='Interpret this clause.', dates=['2030-01-09'])
        assert curation.status_code == 422
        assert curation.json() == {'detail': safety_reply(LEGAL_ADVICE), 'code': 'content_blocked'}
        first = {q['name'] for q in calls[0]['questions']}
        assert first == {EXPLICIT_CONTENT, LEGAL_ADVICE} | ({'curation_access'} if tier == 'free' else set())
        messages = [{'role': 'pip', 'content': 'An earlier answer.'}, {'role': 'user', 'content': 'New question.'}]
        ask = client.post(PREFIX+'/tasks/ask', headers=H, json={'task_id': task_id, 'messages': messages})
        assert ask.status_code == 200 and ask.json() == {'task_id': task_id, 'reply': safety_reply(EXPLICIT_CONTENT)}
        assert data(calls[1]) == {'latest_user_message': 'New question.'}
        answers = [{'question': f'Question {n}?', 'answer': f'Response {n}'} for n in range(3)]
        grade = client.post(PREFIX+'/tasks/check/grade', headers=H, json={'task_id': task_id, 'answers': answers})
        assert grade.status_code == 422
        assert grade.json() == {'detail': safety_reply(EXPLICIT_CONTENT), 'code': 'content_blocked'}
        assert all(a['answer'] in data(calls[2])['latest_user_message'] for a in answers)
        assert len(calls) == 3 and model.schemas == generated
        assert client.app.state.store.load(OWNER) == before
        messages.extend([{'role': 'pip', 'content': ask.json()['reply']}, {'role': 'user', 'content': 'What is an API?'}])
        allowed = client.post(PREFIX+'/tasks/ask', headers=H, json={'task_id': task_id, 'messages': messages})
        assert allowed.status_code == 200 and allowed.json()['reply'] == 'Try the first step.'
        assert model.schemas == [*generated, 'TaskAskDraft']
        assert model.sent('TaskAskDraft')[-1]['messages'] == [messages[0], messages[-1]]
