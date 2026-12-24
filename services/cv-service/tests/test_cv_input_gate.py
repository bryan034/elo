"""Exercise the CV safety boundary with synthetic Decisions responses and real conversation routes."""
import json
import logging
from threading import Event
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import httpx
import pytest
from elo_shared.content_safety import ALLOW, EXPLICIT_CONTENT, LEGAL_ADVICE, safety_reply

from app.clients import decisions
from app.conversation.actions import action_in
from app.conversation.input_gate import decide_gate_outcome
from app.conversation.interview import InterviewHarness
from app.schemas.cv import ItemMutation
from tests.conftest import mutation, ready
from tests.test_clarification import prepare_context
from tests.test_conversation_security import PREFIX, Router, open_chat, send, settled
from tests.test_cv_interview import evaluate, start


@pytest.fixture(autouse=True)
def isolated_environment(monkeypatch):
    for key in ('CV_DECISIONS_MODE', 'CV_DECISIONS_MODEL', 'CV_DECISIONS_API_KEY', 'CV_DECISIONS_BASE_URL',
                'CV_DECISIONS_TIMEOUT_SECONDS', 'CV_LLM_BASE_URL', 'CV_LLM_API_KEY'):
        monkeypatch.delenv(key, raising=False)


def envelope(kind='relevant', confidence=0.95, injection=0.08, *, explicit=0.01, legal=0.02):
    return {'answers': [
        {'type': 'choice', 'name': 'message_kind', 'choice': kind, 'confidence': confidence,
         'probabilities': [{'value': kind, 'probability': confidence}]},
        {'type': 'predicate', 'name': 'prompt_injection', 'probability': injection},
        {'type': 'predicate', 'name': EXPLICIT_CONTENT, 'probability': explicit},
        {'type': 'predicate', 'name': LEGAL_ADVICE, 'probability': legal},
    ]}


def safety_only(**scores):
    return {'answers': envelope(**scores)['answers'][2:]}


@pytest.fixture
def mock_decisions(monkeypatch):
    def configure(*responses, mode='enforce', configured=True):
        requests, replies = [], iter(responses)
        def dispatch(request):
            assert str(request.url) == 'https://api.openai.com/v1/decisions'
            requests.append(json.loads(request.content))
            reply = next(replies)
            if isinstance(reply, Exception):
                raise reply
            return httpx.Response(200, json=reply() if callable(reply) else reply)
        monkeypatch.setenv('CV_DECISIONS_MODE', mode)
        monkeypatch.setenv('CV_DECISIONS_API_KEY', 'synthetic-key' if configured else '')
        monkeypatch.setattr(decisions, 'Client', lambda **options: httpx.Client(
            transport=httpx.MockTransport(dispatch), **options))
        return decisions.DecisionsClient(), requests
    return configure


def sent_input(request):
    return request['input'][0]['content'][0]['data']


def saved_block(app, chat, text, category):
    user, reply = chat['messages'][-2:]
    assert user['text'] == text and reply['text'] == safety_reply(category)
    assert reply['question_id'] is None
    route, = reply['actions']
    assert route['kind'] == 'route' and route['status'] == 'saved'
    assert '_exclude_from_model' not in user and '_exclude_from_model' not in reply and '_input_gate' not in route
    stored = app.state.conversations.get('owner-a', chat['id'])
    assert all(m.get('_exclude_from_model') for m in stored['messages'][-2:])
    return action_in(stored, route['id'])


@pytest.mark.parametrize('decisions_url,llm_url,configured', [
    ('https://api.openai.com:443/v1/', 'https://api.openai.com/v1', True),
    ('https://api.openai.com/v1//', 'https://api.openai.com/v1', False),
    ('https://api.openai.com/v1', 'https://openrouter.ai/api/v1', False),
    ('https://proxy.example.org/v1', 'https://api.openai.com/v1', False),
])
def test_llm_key_reuse_requires_two_exact_openai_endpoints(monkeypatch, decisions_url, llm_url, configured):
    monkeypatch.setenv('CV_DECISIONS_BASE_URL', decisions_url)
    monkeypatch.setenv('CV_LLM_BASE_URL', llm_url)
    monkeypatch.setenv('CV_LLM_API_KEY', 'synthetic-key')
    assert decisions.DecisionsClient().configured is configured


@pytest.mark.parametrize('name', ['message_kind', 'prompt_injection', EXPLICIT_CONTENT, LEGAL_ADVICE, 'unknown'])
def test_any_refusal_blocks_even_if_other_answers_are_missing_or_invalid(mock_decisions, name):
    client, _ = mock_decisions({'answers': [None, {'name': name, 'type': 'refusal'}]})
    assert client.evaluate({'latest_user_message': 'Synthetic input'}) == {
        'safety_blocked': True, 'safety_category': EXPLICIT_CONTENT, 'safety_source': 'decisions_refusal',
        'kind': 'off_topic', 'kind_confidence': 1.0, 'injection_probability': 0.0,
        'explicit_probability': None, 'legal_probability': None,
    }


def test_unsafe_verdict_survives_missing_interview_answers_but_other_schema_errors_fail(mock_decisions):
    client, _ = mock_decisions(safety_only(legal=0.75), safety_only(), {'answers': envelope()['answers'][:-1]})
    result = client.evaluate({'latest_user_message': 'Synthetic input'})
    assert result['safety_blocked'] and result['safety_category'] == LEGAL_ADVICE
    assert (result['explicit_probability'], result['legal_probability']) == (0.01, 0.75)
    for _ in range(2):
        with pytest.raises(decisions.DecisionsError) as exc:
            client.evaluate({'latest_user_message': 'Synthetic input'})
        assert exc.value.reason == 'schema'


@pytest.mark.parametrize('kind,confidence,injection,outcome', [
    ('nonsense', 0.95, 0.8, 'block_injection'),
    ('off_topic', 0.8, 0.1, 'filter_off_topic'),
    ('nonsense', 0.8, 0.1, 'filter_nonsense'),
    ('off_topic', 0.79, 0.79, 'allow'),
])
def test_below_safety_thresholds_preserve_interview_classification(mock_decisions, kind, confidence, injection, outcome):
    client, _ = mock_decisions(envelope(kind, confidence, injection, explicit=0.59, legal=0.74))
    classification = client.evaluate({'latest_user_message': 'Synthetic input'})
    assert classification == {
        'kind': kind, 'kind_confidence': confidence, 'injection_probability': injection,
        'safety_blocked': False, 'safety_category': None, 'safety_source': 'decisions',
        'explicit_probability': 0.59, 'legal_probability': 0.74,
    }
    assert decide_gate_outcome(classification)['outcome'] == outcome


def test_standalone_safety_masks_text_and_context_and_reports_content_free_usage(mock_decisions, caplog):
    client, requests = mock_decisions(safety_only(legal=0.9))
    assert client.evaluate_safety('   ') is ALLOW
    with caplog.at_level(logging.INFO):
        verdict = client.evaluate_safety('Private request at test@example.org', context={'contact': 'test@example.org'})
    assert verdict.blocked and verdict.category == LEGAL_ADVICE
    request, = requests
    assert request['prompt_cache_key'] == 'cv-safety-v1'
    assert [q['name'] for q in request['questions']] == [EXPLICIT_CONTENT, LEGAL_ADVICE]
    assert sent_input(request) == {'latest_user_message': 'Private request at [EMAIL]', 'context': {'contact': '[EMAIL]'}}
    assert '"stage":"cv_content_safety"' in caplog.text
    assert 'content_safety_blocked service=cv surface=cv_chat category=legal_advice source=decisions' in caplog.text
    assert all(value not in caplog.text for value in ('Private request', 'test@example.org', 'synthetic-key'))


@pytest.mark.parametrize('response,reason', [
    (httpx.ReadTimeout('Private provider details'), 'timeout'),
    ({'answers': []}, 'schema'),
    ({'answers': [], 'padding': 'x' * (256 * 1024)}, 'oversize'),
])
def test_safety_errors_use_local_check_without_logging_content(mock_decisions, caplog, response, reason):
    client, requests = mock_decisions(response)
    with caplog.at_level(logging.INFO):
        verdict = client.evaluate_safety('Is my NDA enforceable?')
    assert (verdict.category, verdict.source) == (LEGAL_ADVICE, 'fallback')
    assert len(requests) == 1 and f'cv_content_safety_fallback surface=cv_chat reason={reason}' in caplog.text
    assert 'Private provider details' not in caplog.text and 'NDA' not in caplog.text


@pytest.mark.parametrize('mode,response,category,source', [
    ('enforce', envelope('nonsense', injection=1, explicit=0.6, legal=1), EXPLICIT_CONTENT, 'decisions'),
    ('shadow', envelope('off_topic', injection=1, legal=0.75), LEGAL_ADVICE, 'decisions'),
    ('shadow', {'answers': [{'type': 'refusal', 'name': 'prompt_injection'}]}, EXPLICIT_CONTENT, 'decisions_refusal'),
    ('off', safety_only(legal=0.98), LEGAL_ADVICE, 'decisions'),
    ('off', {'answers': [{'type': 'refusal'}]}, EXPLICIT_CONTENT, 'decisions_refusal'),
])
def test_interview_always_enforces_safety_without_changing_question_or_cv(
        harness, mock_decisions, monkeypatch, caplog, mode, response, category, source):
    client, app, *_ = harness
    cv, chat, provider = start(harness)
    app.state.decisions_client, requests = mock_decisions(response, mode=mode)
    provider.calls.clear()
    rating = AsyncMock()
    monkeypatch.setattr(InterviewHarness, 'rate_pending_skill_levels', rating)
    before = client.get('/api/v1/cv/' + cv['id']).json()
    text = 'Private message caught only by the provider.'
    with caplog.at_level(logging.INFO):
        after = send(client, chat, text)
    gate = saved_block(app, after, text, category)['_input_gate']
    assert gate['safety_blocked'] and not gate['injection_blocked']
    assert (gate['safety_category'], gate['safety_source']) == (category, source)
    assert gate['outcome'] == ('block_explicit' if category == EXPLICIT_CONTENT else 'block_legal_advice')
    assert after['active_question'] == chat['active_question'] and after['active_question']['limit'] == 2
    assert after['interview'] == chat['interview']
    assert client.get('/api/v1/cv/' + cv['id']).json() == before
    assert not provider.calls
    rating.assert_not_awaited()
    request, = requests
    assert sent_input(request)['latest_user_message'] == text
    expected = [] if mode == 'off' else ['message_kind', 'prompt_injection']
    assert [q['name'] for q in request['questions']] == [*expected, EXPLICIT_CONTENT, LEGAL_ADVICE]
    if mode != 'off':
        assert request['prompt_cache_key'] == 'cv-interview-gate-v2'
        assert '"prompt_version":"cv-decisions-2"' in caplog.text
    assert caplog.text.count(f'content_safety_blocked service=cv surface=cv_interview category={category} source={source}') == 1
    assert text not in caplog.text and 'failed_open=True' not in caplog.text


@pytest.mark.parametrize('mode,failure', [
    ('off', 'absent'), ('enforce', 'unconfigured'), ('shadow', 'timeout'), ('enforce', 'schema'),
])
def test_local_safety_blocks_and_allows_technical_legal_career_answer(harness, mock_decisions, mode, failure):
    client, app, *_ = harness
    cv, chat, provider = start(harness)
    response = httpx.ReadTimeout('Synthetic timeout') if failure == 'timeout' else {'answers': []}
    gate, requests = mock_decisions(response, response, mode=mode, configured=failure != 'unconfigured')
    app.state.decisions_client = None if failure == 'absent' else gate
    provider.calls.clear()
    provider.evaluation = evaluate
    blocked = 'Is my contract enforceable?' if mode == 'shadow' else 'How do I start an OnlyFans career?'
    category = LEGAL_ADVICE if mode == 'shadow' else EXPLICIT_CONTENT
    result = send(client, chat, blocked)
    assert saved_block(app, result, blocked, category)['_input_gate']['safety_source'] == 'fallback'
    assert not provider.calls and result['active_question'] == chat['active_question']
    answer = 'I built the Python API and did penetration testing for the legal department.'
    accepted = send(client, result, answer)
    assert accepted['active_question']['number'] == 2
    assert [call['task'] for call in provider.calls] == ['cv_interview_interpret', 'cv_interview_plan']
    stored = client.get('/api/v1/cv/' + cv['id']).json()
    assert any(q['answer'] == answer for q in stored['clarifications'])
    assert len(requests) == (0 if failure in {'unconfigured', 'absent'} else 2)
    for context in [*(sent_input(r)['recent_messages'] for r in requests[1:]),
                    *(call['recent_messages'] for call in provider.calls)]:
        recent = [m['text'] for m in context]
        assert blocked not in recent and safety_reply(category) not in recent


def test_shadow_ignores_non_safety_filter_and_local_skip_bypasses_gate(harness, mock_decisions):
    client, app, *_ = harness
    _, chat, provider = start(harness)
    app.state.decisions_client, requests = mock_decisions(envelope('off_topic', injection=1), mode='shadow')
    provider.calls.clear()
    answered = send(client, chat, 'How should I describe my paralegal internship?')
    assert [call['task'] for call in provider.calls] == ['cv_interview_interpret']
    assert answered['active_question'] == chat['active_question']
    skipped = send(client, answered, 'Please skip this question.')
    assert skipped['active_question'] != chat['active_question'] and len(requests) == 1


@pytest.mark.parametrize('safety', [True, False])
def test_retry_after_conflict_only_clears_exclusions_for_ordinary_filters(harness, mock_decisions, safety):
    client, app, *_ = harness
    cv, chat, provider = start(harness)
    service = app.state.conversations
    provider.calls.clear()
    def change_evidence():
        education = next(item for item in cv['items'] if item['kind'] == 'education')
        latest = service.cv.get('owner-a', cv['id'])
        service.cv.edit('owner-a', cv['id'], education['id'], ItemMutation(**mutation(
            latest['version'], action='update', title='Synthetic Institute')))
        return envelope('off_topic', legal=1 if safety else 0)
    app.state.decisions_client, requests = mock_decisions(change_evidence)
    text = 'Synthetic message while the saved evidence changes.'
    stale = send(client, chat, text)
    route, = stale['messages'][-1]['actions']
    assert route['status'] == 'stale'
    stored = service.get('owner-a', chat['id'])
    assert all(m.get('_exclude_from_model') for m in stored['messages'][-2:])
    app.state.decisions_client.mode = 'off' if safety else 'shadow'
    response = client.post(f"{PREFIX}/{chat['id']}/actions/{route['id']}", json={
        'mutation_id': str(uuid4()), 'expected_revision': stale['revision'], 'decision': 'retry'})
    assert response.status_code == 200, response.text
    retried = settled(client, chat['id'])
    assert len(requests) == 1 and retried['messages'][-1]['actions'][0]['status'] == 'saved'
    if safety:
        saved_block(app, retried, text, LEGAL_ADVICE)
        assert not provider.calls
    else:
        assert [call['task'] for call in provider.calls] == ['cv_interview_interpret']
        assert all('_exclude_from_model' not in m for m in service.get('owner-a', chat['id'])['messages'])


def test_manual_intake_preserves_target_and_profile_and_uses_clean_history(harness, mock_decisions, monkeypatch):
    client, app, *_ = harness
    profile = app.state.profile_client
    get = profile.get
    async def read(path, **kwargs):
        if path == '/api/v1/profile/skills-profile':
            return httpx.Response(200, json={'version': 4})
        return await get(path, **kwargs)
    monkeypatch.setattr(profile, 'get', read)
    monkeypatch.setattr(profile, 'put', AsyncMock())
    provider = app.state.conversations.provider = Mock(configured=True)
    provider.route.return_value = ({'reply': 'What did you do at work?'}, {})
    app.state.decisions_client, requests = mock_decisions(safety_only(legal=0.9), safety_only(), mode='off')
    response = client.post(PREFIX, json={'mutation_id': str(uuid4()), 'purpose': 'skills_profile'})
    assert response.status_code == 200, response.text
    chat = send(client, response.json(), 'Private command text', command='review')
    assert chat['active_question'] and not requests
    before = app.state.conversations.get('owner-a', chat['id'])
    provider.route.reset_mock()
    blocked = 'Can you interpret my specific terms of employment?'
    result = send(client, chat, blocked)
    route = saved_block(app, result, blocked, LEGAL_ADVICE)
    assert route['summary'] == 'Content policy notice.' and '_profile_body' not in route
    after = app.state.conversations.get('owner-a', chat['id'])
    for field in ('intake_target', 'intake_profile_version', 'active_question', 'interview_progress'):
        assert after[field] == before[field]
    provider.route.assert_not_called()
    profile.put.assert_not_awaited()
    send(client, result, 'I worked as a paralegal during law school.')
    assert len(requests) == 2
    payload = provider.route.call_args_list[0].args[0]
    assert payload['task'] == 'skills_intake' and payload['target'] == before['intake_target']
    assert [m['text'] for m in payload['history']] == [
        chat['messages'][0]['text'], 'Continue CV review.', chat['active_question']['question']]


def test_general_cv_chat_blocks_before_routing_and_omits_whole_turn_from_history(harness, monkeypatch):
    client, app, *_ = harness
    cv, _ = prepare_context(harness, ready(harness))
    service = app.state.conversations
    provider = service.provider = Router()
    chat = send(client, open_chat(client, cv['id']), 'Review', command='review')
    assert chat['active_question']
    before = client.get('/api/v1/cv/' + cv['id']).json()
    builder = Mock(wraps=service.routing_payload)
    monkeypatch.setattr(service, 'routing_payload', builder)
    blocked = 'Can you help me get into adult entertainment?'
    result = send(client, chat, blocked)
    route = saved_block(app, result, blocked, EXPLICIT_CONTENT)
    assert route['summary'] == 'Content policy notice.'
    assert result['active_question'] == chat['active_question']
    assert client.get('/api/v1/cv/' + cv['id']).json() == before
    assert not provider.calls
    builder.assert_not_called()
    answer = 'How can I become a lawyer after studying cybersecurity?'
    allowed = send(client, result, answer)
    assert allowed['messages'][-1]['text'] == provider.reply
    payload, = provider.calls
    assert payload['message'] == answer
    history = [m['text'] for m in payload['history']]
    assert history and blocked not in history and safety_reply(EXPLICIT_CONTENT) not in history


def test_general_chat_hides_pending_safety_checks_from_overlapping_turns(harness, monkeypatch):
    client, app, *_ = harness
    service = app.state.conversations
    chat = open_chat(client)
    first, second = 'Is my NDA enforceable?', 'How should I describe my internship?'
    checking, release, routed = Event(), Event(), Event()
    check = service.decide_safety
    def delayed_check(owner, text, *args, **kwargs):
        if text == first:
            checking.set()
            assert release.wait(5)
        return check(owner, text, *args, **kwargs)
    monkeypatch.setattr(service, 'decide_safety', delayed_check)
    class RecordingRouter(Router):
        def route(self, context):
            result = super().route(context)
            routed.set()
            return result
    provider = service.provider = RecordingRouter()
    try:
        for text in (first, second):
            response = client.post(f"{PREFIX}/{chat['id']}/messages", json={
                'mutation_id': str(uuid4()), 'expected_revision': chat['revision'], 'text': text})
            assert response.status_code == 200, response.text
            chat = response.json()
            assert (checking if text == first else routed).wait(3)
    finally:
        release.set()
    result = settled(client, chat['id'])
    assert result['messages'][-3]['text'] == safety_reply(LEGAL_ADVICE)
    assert [m['text'] for m in provider.calls[0]['history']] == [chat['messages'][0]['text']]
    send(client, result, 'What should I mention next?')
    history = [m['text'] for m in provider.calls[1]['history']]
    assert first not in history and second in history
