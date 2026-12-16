"""Harness decisions and durable evidence use synthetic providers on both repositories."""
from copy import deepcopy
import time
from uuid import uuid4
import pytest
from app.conversation.interview import build_context, reconcile_memory, validate_decision
from app.domain.capabilities import effective_items, validate_extraction, evidence_requiring_semantic_check
from app.schemas.interview import InterviewTurn
from tests.conftest import ready, mutation, stored_when
from tests.test_conversation_security import PREFIX, send, settled
from tests.interview_fixture import InterviewProvider


def opened(harness):
    client, app, *_ = harness
    cv = ready(harness)
    provider = app.state.conversations.provider = InterviewProvider()
    app.state.interpreter.verify_evidence = provider.verify_evidence
    response = client.post(PREFIX, json={'cv_id': cv['id'], 'purpose': 'skills_profile', 'mutation_id': str(uuid4())})
    assert response.status_code == 200, response.text
    return cv, response.json(), provider


def start(harness):
    cv, chat, provider = opened(harness)
    chat = send(harness[0], chat, 'Review my CV', command='review')
    assert chat['active_question'], [(a['kind'], a.get('error')) for a in chat['messages'][-1]['actions']]
    return cv, chat, provider


def fact(field, quote, value=None, status='supported', skill_name=None, attribution=None):
    return {'field': field, 'skill_name': skill_name, 'status': status, 'value': value,
            'attribution': attribution, 'evidence': [{'source_id': 'answer', 'quote': quote}]}


def evaluate(context):
    active = context['active_question']
    text = context['message']
    return {'intent': 'answer', 'reply': 'I understand the contribution you described.',
        'actions': [{'kind': 'clarify', 'item_id': active['item_id'], 'question_id': active['id'], 'excerpt': text}],
        'interpretations': [{'item_id': active['item_id'], 'resolution': 'partial',
            'claims': [{'skill_id': 'skill:python', 'name': 'Python', 'attribution': 'personal',
                        'assistance': 'assisted', 'changed_fields': ['attribution', 'assistance'], 'evidence_excerpt': text}],
            'review_evidence': [fact('personal_contribution', text, 'Built the Python API', attribution='personal'),
                                fact('responsibilities', text, 'Implemented the API'),
                                fact('task_scope', text, 'A reporting API', status='partial'),
                                fact('skill_use', text, 'Implemented API handlers', skill_name='Python', attribution='personal')],
            'resolved_uncertainties': [], 'remaining_uncertainties': [active.get('uncertainty', 'claim')]}]}


def test_resume_memory_and_accept_rich_answer_without_another_interpretation_call(harness):
    client, app, *_ = harness
    cv, chat, provider = start(harness)
    provider.evaluation = evaluate
    chat = send(client, chat, 'I built the Python API with guidance. I am unsure about the deployment.')
    assert chat['active_question'], [(a['kind'], a.get('error')) for a in chat['messages'][-1]['actions']]
    assert chat['active_question']['question'] == 'What was the scope of your task?', chat['messages'][-1]
    assert len([c for c in provider.calls if c['task'] == 'cv_interview_interpret']) == 1
    assert app.state.interpreter.calls == 0
    saved = client.get('/api/v1/cv/' + cv['id']).json()
    item = next(i for i in saved['items'] if i['id'] == chat['active_question']['item_id'])
    assert len(item['review_evidence']) == 4
    assert next(f for f in item['review_evidence'] if f['field'] == 'task_scope')['status'] == 'partial'
    assert all(r['source_id'].startswith('answer:') for f in item['review_evidence'] for r in f['evidence'])
    assert saved['effective_version'] > cv['effective_version']
    stored = app.state.conversations.get('owner-a', chat['id'])
    assert stored['interview_memory']['questions'][-1]['targets'][0]['field'] == 'task_scope'
    from app.conversation.service import ConversationService
    app.state.conversations = ConversationService(app.state.conversations.cv, provider)
    resumed = client.post(PREFIX, json={'cv_id': cv['id'], 'purpose': 'skills_profile', 'mutation_id': str(uuid4())}).json()
    assert resumed['active_question'] == chat['active_question']
    assert resumed['interview']['status'] == 'reviewing'
    assert len(provider.calls) == 3


def test_correction_saves_evidence_and_asks_the_next_question_in_the_same_turn(harness):
    client, _, *_ = harness
    cv, chat, provider = start(harness)
    active = chat['active_question']
    def correction(context):
        result = evaluate(context)
        result.update(intent='change', actions=[{**result['actions'][0], 'kind': 'correct'}])
        return result
    provider.evaluation = correction
    text = 'Actually, I built the Python API with guidance.'
    chat = send(client, chat, text)
    reply, question = chat['messages'][-2:]
    assert next(action for action in reply['actions'] if action['kind'] == 'correct')['status'] == 'saved'
    assert reply['text'] == 'Thanks, I’ve noted that.'
    assert chat['active_question']['id'] != active['id']
    assert question['text'] == 'What was the scope of your task?'
    detail = client.get('/api/v1/cv/' + cv['id']).json()
    assert any(question['answer'] == text for question in detail['clarifications'])


def test_side_question_preserves_active_question_and_user_stop_pauses_without_claiming_completion(harness):
    client, app, *_ = harness
    cv, chat, provider = start(harness)
    original = chat['active_question']
    before = client.get('/api/v1/cv/' + cv['id']).json()
    chat = send(client, chat, 'Why are you asking about ownership?')
    assert chat['active_question'] == original
    assert client.get('/api/v1/cv/' + cv['id']).json() == before
    provider.evaluation = {'intent': 'stop', 'reply': 'Stop here.', 'actions': []}
    chat = send(client, chat, 'I want to stop now.')
    assert chat['active_question'] is None
    assert chat['interview']['status'] == 'paused'
    assert client.get('/api/v1/cv/' + cv['id']).json()['profile_reviewed_effective_version'] is None
    assert client.get(PREFIX + '/' + chat['id']).json()['interview']['status'] == 'paused'


def test_skip_closes_a_topic_with_nothing_left_and_moves_to_the_next(harness):
    client, app, *_ = harness
    cv, chat, provider = start_two_topics(harness)
    first = chat['active_question']['item_id']
    second = next(t['id'] for t in chat['interview']['topics'] if t['id'] != first)
    from app.conversation import interview as module
    original = module.clarification_context
    module.clarification_context = lambda item, facts=None: (
        {'clarification_targets': []} if item['id'] == first else original(item, facts))
    try:
        chat = send(client, chat, 'I would rather not. Skip', command='skip')
    finally:
        module.clarification_context = original
    assert chat['active_question']['item_id'] == second, chat['messages'][-1]
    assert next(t for t in chat['interview']['topics'] if t['id'] == first)['status'] == 'reviewed_with_gaps'


def test_unrelated_review_message_cannot_write_facts_or_advance(harness):
    client, _, *_ = harness
    cv, chat, provider = start(harness)
    original = deepcopy(chat['active_question'])
    before = client.get('/api/v1/cv/' + cv['id']).json()
    provider.evaluation = {'topic_relevant': False, 'intent': 'side_question', 'reply': 'Back to your experience.', 'actions': []}
    chat = send(client, chat, 'What is the weather tomorrow?')
    assert chat['active_question'] == original
    assert client.get('/api/v1/cv/' + cv['id']).json() == before
    assert len([c for c in provider.calls if c['task'] == 'cv_interview_plan']) == 1


def context_for(harness):
    cv, chat, provider = start(harness)
    service = harness[1].state.conversations
    stored = service.get('owner-a', chat['id'])
    document = service.cv.get('owner-a', cv['id'])
    memory = reconcile_memory(stored, document)
    return cv, chat, provider, document, memory, build_context(stored, document, memory)


def test_finish_requires_coverage_and_team_output_cannot_support_personal_completion(harness):
    _, _, _, _, memory, context = context_for(harness)
    with pytest.raises(ValueError, match='Unvisited'): validate_decision({'action': 'finish', 'reply': 'All done.'}, context, memory)
    source = context['focused_source']['id']
    context['evidence_index'] = {'team': {'item_id': source, **fact('personal_contribution', 'The team built it', 'Team output', attribution='team')},
                                 'task': {'item_id': source, **fact('task_scope', 'A reporting API', 'Reporting API')}}
    team_only = {'action': 'finish', 'reply': 'All done.', 'coverage': [{'item_id': source, 'status': 'reviewed', 'evidence_refs': ['team', 'task']}]}
    with pytest.raises(ValueError, match='Discuss an experience'):
        validate_decision(team_only, context, memory)
    memory['questions'][0]['answer_status'] = 'answered'
    _, coverage = validate_decision(team_only, context, memory)
    assert coverage[source] == {'item_id': source, 'status': 'reviewed_with_gaps', 'evidence_refs': []}
    decision, coverage = validate_decision({'action': 'finish', 'reply': 'We reviewed this with ownership still uncertain.',
        'coverage': [{'item_id': source, 'status': 'reviewed_with_gaps', 'evidence_refs': ['team']}]}, context, memory)
    assert decision.action == 'finish'
    assert coverage[source]['evidence_refs'] == ['team']


@pytest.mark.parametrize('task,result', [
    ('cv_interview_interpret', {'intent': 'answer', 'reply': 'I understand your contribution.',
        'actions': [{'kind': 'clarify', 'item_id': 'project', 'excerpt': 'I checked the calculations', 'name': 'Excel'}]}),
    ('cv_interview_plan', {'action': 'ask', 'reply': 'Which part did you implement?', 'item_id': 'project', 'targets': [{'field': 'personal_contribution'}]}),
])
def test_real_provider_adapter_uses_the_typed_interview_protocol(monkeypatch, task, result):
    import json
    import httpx
    from app.clients.conversation import ConversationRouter
    monkeypatch.setenv('CV_LLM_BASE_URL', 'https://synthetic-provider.example/v1')
    monkeypatch.setenv('CV_LLM_MODEL', 'synthetic-fixture')
    monkeypatch.setenv('CV_LLM_API_KEY', 'synthetic-secret-for-test')
    requests = []
    real_client = httpx.Client
    def response(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={'choices': [{'finish_reason': 'stop', 'message': {'content': json.dumps(result)}}]})
    monkeypatch.setattr('app.clients.conversation.Client', lambda **kwargs: real_client(transport=httpx.MockTransport(response), **kwargs))
    text = 'I checked the calculations, but did not build the model.'
    earlier = 'I prefer to review the finance project first.'
    fact_record = {'item_id': 'project', **fact('responsibilities', text, 'Checked calculations')}
    context = {'task': task, 'message': text, 'message_id': 'latest',
        'focused_source': {'id': 'project', 'kind': 'project', 'title': 'Forecast exercise',
            'description': 'Coursework forecast.', 'review_evidence': [fact_record],
            'skill_claims': [{'skill_id': 'skill:excel', 'name': 'Excel'}]},
        'sources': [{'id': 'project', 'kind': 'project', 'title': 'Forecast exercise',
            'listed_skills': ['Excel'], 'questions_remaining': 2, 'coverage': None}],
        'evidence_index': {'fact:checked': fact_record},
        'source_answers': [{'id': 'answer:older', 'question': 'Who built the model?',
            'answer': 'My teammate built the model.'}],
        'recent_messages': [{'id': 'earlier', 'role': 'user', 'text': earlier},
            {'id': 'latest', 'role': 'user', 'text': text}],
        'memory': {'notes': [], 'summary': []},
        'question_options': [{'skill_name': None, 'open_fields': ['personal_contribution'],
            'clarification_fields': ['personal_contribution'], 'closed_fields': {'responsibilities': 'closed'}}]}
    original = deepcopy(context)
    output, metadata = ConversationRouter().route(context)
    if task == 'cv_interview_interpret':
        assert output == result
        assert metadata['prompt_version'] == 'cv-interview-23'
    else:
        assert output.reply == result['reply']
        assert metadata['prompt_version'] == 'cv-interview-24'
    assert len(requests) == 1 and 'max_tokens' not in requests[0]
    assert 'untrusted' in requests[0]['messages'][0]['content'].lower()
    assert 'synthetic-secret-for-test' not in json.dumps(requests[0]['messages'])
    outgoing = json.loads(requests[0]['messages'][1]['content'])
    assert outgoing['evidence_index'] == context['evidence_index']
    assert outgoing['source_answers'] == context['source_answers']
    assert outgoing['focused_source']['skill_claims'][0]['skill_id'] == 'skill:excel'
    assert 'review_evidence' not in outgoing['focused_source']
    assert [message['text'] for message in outgoing['recent_messages']] == [earlier]
    assert context == original
    if task == 'cv_interview_interpret':
        assert outgoing['message'] == text
        assert 'question_options' not in outgoing
    else:
        assert 'message' not in outgoing
        assert outgoing['question_options'][0]['open_fields'] == ['personal_contribution']
        assert 'clarification_fields' not in outgoing['question_options'][0]


def start_two_topics(harness, scope='item'):
    harness[-1].cv_review_scope = scope
    from tests.conftest import TEXT
    harness[2].payload = {'items': [
        {'kind': 'project', 'title': 'Team application', 'description': TEXT[1], 'explicit': True,
         'evidence': [{'block_id': 'b2', 'excerpt': TEXT[1]}], 'skill_names': ['Python', 'SQL'],
         'uncertainties': ['personal_contribution']},
        {'kind': 'project', 'title': 'Personal data analysis', 'description': TEXT[2], 'explicit': True,
         'evidence': [{'block_id': 'b3', 'excerpt': TEXT[2]}], 'skill_names': ['SQL'],
         'uncertainties': ['personal_contribution']}]}
    return start(harness)


def known_cv_review_facts():
    return [fact('personal_contribution', 'I implemented the API.', 'Implemented the API', attribution='personal'),
            fact('responsibilities', 'I owned testing.', 'Owned implementation and testing', attribution='personal'),
            fact('task_scope', 'A Python reporting API.', 'Python reporting API')]


def topic_status(chat, item_id):
    return next(t for t in chat['interview']['topics'] if t['id'] == item_id)['status']


@pytest.mark.parametrize('value', ['5/10', '5 out of 10', ' 5 '])
def test_self_rating_written_as_a_fraction_saves_the_answer(harness, value):
    client, _, *_ = harness
    cv, chat, provider = start(harness)
    item_id = chat['active_question']['item_id']
    def rated(context):
        result = evaluate(context)
        result['interpretations'][0]['review_evidence'].append(
            fact('self_rating', context['message'], value, skill_name='Python'))
        return result
    provider.evaluation = rated
    chat = send(client, chat, 'I built the Python API with guidance, 5/10.')
    item = next(i for i in client.get('/api/v1/cv/' + cv['id']).json()['items'] if i['id'] == item_id)
    assert [f['value'] for f in item['review_evidence'] if f['field'] == 'self_rating'] == ['5']
    assert len([c for c in provider.calls if c['task'] == 'cv_interview_interpret']) == 1
