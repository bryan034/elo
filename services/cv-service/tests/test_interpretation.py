from copy import deepcopy
import hashlib
import os
from uuid import uuid4
import pytest
from app.domain.capabilities import effective_items, skills_for, validate_interpretation
from app.schemas.cv import AnswerMutation, ItemMutation, validate_item_dates
from app.clarification.service import answer as save_domain_answer
from tests.conftest import ready, mutation, FakeInterpreter
from tests.test_clarification import prepare_context


PERSONAL = 'I wrote Python for six months with my tutor. My teammate wrote SQL.'


def mixed_output(item, question, text, revision):
    return {'item_id': item['id'], 'answer_revision': revision, 'resolution': 'resolved',
        'claims': [
            {'skill_id': 'skill:python', 'name': 'Python', 'attribution': 'personal', 'assistance': 'supervised',
             'experience_months': 6, 'evidence_excerpt': text.split('. ')[0] + '.',
             'changed_fields': ['attribution', 'assistance', 'experience_months']},
            {'skill_id': 'skill:sql', 'name': 'SQL', 'attribution': 'team', 'evidence_excerpt': 'My teammate wrote SQL.',
             'changed_fields': ['attribution']}],
        'resolved_uncertainties': [question['uncertainty']], 'remaining_uncertainties': []}


def project_question(harness):
    cv, questions = prepare_context(harness, ready(harness))
    question = next(q for q in questions if q['kind'] == 'project')
    return cv, question, f"/api/v1/cv/{cv['id']}/clarifications/{question['id']}"


def test_mixed_personal_team_duration_and_supervision(harness):
    client, app, *_ = harness
    cv, question, path = project_question(harness)
    app.state.interpreter.payload = mixed_output
    result = client.put(path, json=mutation(cv['version'], action='answer', answer=PERSONAL))
    assert result.status_code == 200, result.text
    saved = result.json()
    clarification = next(q for q in saved['clarifications'] if q['id'] == question['id'])
    assert clarification['answer'] == PERSONAL
    assert clarification['answer_revision'] == 1
    assert clarification['interpretation_status'] == 'ready'
    assert clarification['resolution'] == 'resolved'
    python = next(s for s in saved['skills'] if s['skill_id'] == 'skill:python')
    assert python['experience_months'] == 6
    assert python['proficiency'] is None
    assert python['sources'][0]['attribution'] == 'personal'
    assert python['sources'][0]['assistance'] == 'supervised'
    assert python['sources'][0]['explicit'] is False
    sql = next(s for s in saved['skills'] if s['skill_id'] == 'skill:sql')
    assert question['item_id'] not in sql['item_ids']
    assert sql['explicit'] is True
    assert saved['original_items'] == cv['original_items']
    assert client.get('/api/v1/cv/' + cv['id']).json()['skills'] == saved['skills']


@pytest.mark.parametrize('attribution,explanation', [
    ('observed', 'I only observed Python and SQL work.'),
    ('denied', 'I did not perform Python or SQL work.'),
    ('team', 'The team performed Python and SQL work.')])
def test_nonpersonal_source_is_removed_without_global_denial(harness, attribution, explanation):
    client, app, *_ = harness
    cv, question, path = project_question(harness)
    app.state.interpreter.payload = {'resolution': 'resolved', 'claims': [
        {'skill_id': 'skill:' + name.lower(), 'name': name, 'attribution': attribution,
         'evidence_excerpt': explanation, 'changed_fields': ['attribution']} for name in ('Python', 'SQL')],
        'resolved_uncertainties': ['personal_contribution'], 'remaining_uncertainties': []}
    saved = client.put(path, json=mutation(cv['version'], action='answer', answer=explanation)).json()
    assert next(q for q in saved['clarifications'] if q['id'] == question['id'])['interpretation_status'] == 'ready'
    assert [s['skill_id'] for s in saved['skills']] == ['skill:sql']
    assert saved['skills'][0]['explicit'] is True
    assert question['item_id'] not in saved['skills'][0]['item_ids']


def test_failure_keeps_answer_retry_is_distinct_and_idempotent(harness):
    client, app, *_ = harness
    cv, question, path = project_question(harness)
    app.state.interpreter.failure = 'Synthetic provider unavailable.'
    request = mutation(cv['version'], action='answer', answer=PERSONAL)
    failed = client.put(path, json=request).json()
    q = next(q for q in failed['clarifications'] if q['id'] == question['id'])
    assert q['answer'] == PERSONAL and q['interpretation_status'] == 'failed'
    assert q['resolution'] == 'unresolved'
    assert failed['effective_version'] == cv['effective_version']
    assert app.state.interpreter.calls == 1
    assert client.put(path, json=request).json()['version'] == failed['version']
    assert app.state.interpreter.calls == 1
    app.state.interpreter.failure = None
    app.state.interpreter.payload = mixed_output
    retry = mutation(failed['version'])
    interpreted = client.post(path + '/interpretation/retry', json=retry)
    assert interpreted.status_code == 200, interpreted.text
    saved = interpreted.json()
    assert next(q for q in saved['clarifications'] if q['id'] == question['id'])['interpretation_status'] == 'ready'
    assert app.state.interpreter.calls == 2
    assert client.post(path + '/interpretation/retry', json=retry).json()['version'] == saved['version']
    assert app.state.interpreter.calls == 2


def test_newer_answer_fences_late_interpretation(harness):
    client, app, *_ = harness
    from dataclasses import replace
    app.state.service.model_usage.settings = replace(app.state.settings, model_concurrent_per_owner=2)
    cv, question, path = project_question(harness)
    newer_text = 'I only observed Python and SQL work.'
    replacement = FakeInterpreter()
    replacement.payload = {'resolution': 'resolved', 'claims': [
        {'skill_id': 'skill:' + name.lower(), 'name': name, 'attribution': 'observed',
         'evidence_excerpt': newer_text, 'changed_fields': ['attribution']} for name in ('Python', 'SQL')],
        'resolved_uncertainties': ['personal_contribution'], 'remaining_uncertainties': []}
    def newer_answer():
        latest = app.state.service.get('owner-a', cv['id'])
        save_domain_answer(app.state.service, 'owner-a', cv['id'], question['id'],
            AnswerMutation.model_validate(mutation(latest['version'], action='answer', answer=newer_text)), replacement)
    app.state.interpreter.before_return = newer_answer
    app.state.interpreter.payload = mixed_output
    response = client.put(path, json=mutation(cv['version'], action='answer', answer=PERSONAL))
    assert response.status_code == 409
    saved = client.get('/api/v1/cv/' + cv['id']).json()
    q = next(q for q in saved['clarifications'] if q['id'] == question['id'])
    assert q['answer'] == newer_text and q['answer_revision'] == 2
    assert q['interpretation_status'] == 'ready'
    assert 'skill:python' not in [s['skill_id'] for s in saved['skills']]


def test_source_edit_fences_interpretation_and_retry(harness):
    client, app, *_ = harness
    cv, question, path = project_question(harness)
    def edit_source():
        current = app.state.service.get('owner-a', cv['id'])
        app.state.service.edit('owner-a', cv['id'], question['item_id'],
            ItemMutation.model_validate(mutation(current['version'], action='update', description='My corrected project description.')))
    app.state.interpreter.before_return = edit_source
    app.state.interpreter.payload = mixed_output
    assert client.put(path, json=mutation(cv['version'], action='answer', answer=PERSONAL)).status_code == 409
    saved = client.get('/api/v1/cv/' + cv['id']).json()
    q = next(q for q in saved['clarifications'] if q['id'] == question['id'])
    assert q['answer'] == PERSONAL
    assert q['reconciliation_required'] is True
    assert q['interpretation'] is None
    assert client.post(path + '/interpretation/retry', json=mutation(saved['version'])).status_code == 409


@pytest.mark.parametrize('operation', ['answer', 'retry'])
def test_concurrent_same_key_invokes_provider_once(harness, monkeypatch, operation):
    from concurrent.futures import ThreadPoolExecutor, wait, FIRST_COMPLETED
    from threading import Barrier, Event
    from app.clarification.service import retry_interpretation
    from app.schemas.cv import Mutation

    client, app, *_ = harness
    cv, question, path = project_question(harness)
    interpreter = app.state.interpreter
    if operation == 'retry':
        interpreter.failure = 'Synthetic initial failure.'
        cv = client.put(path, json=mutation(cv['version'], action='answer', answer=PERSONAL)).json()
        interpreter.failure = None
        interpreter.calls = 0
        request = Mutation.model_validate(mutation(cv['version']))
        invoke = retry_interpretation
    else:
        request = AnswerMutation.model_validate(mutation(cv['version'], action='answer', answer=PERSONAL))
        invoke = save_domain_answer
    interpreter.payload = mixed_output
    entered, release = Event(), Event()
    def block_provider():
        entered.set()
        if not release.wait(5): raise AssertionError('Test did not release synthetic provider.')
    interpreter.before_return = block_provider
    barrier = Barrier(2)
    replace = app.state.repository.replace
    def concurrent_replace(previous, document):
        q = next(q for q in document['clarifications'] if q['id'] == question['id'])
        if document['version'] == cv['version'] + 1 and q.get('interpretation_status') == 'pending':
            barrier.wait(timeout=5)
        return replace(previous, document)
    monkeypatch.setattr(app.state.repository, 'replace', concurrent_replace)
    with ThreadPoolExecutor(max_workers=2) as executor:
        futures = [executor.submit(invoke, app.state.service, 'owner-a', cv['id'], question['id'], request, interpreter)
                   for _ in range(2)]
        try:
            assert entered.wait(5), 'One winning invocation should reach the provider.'
            finished, _ = wait(futures, timeout=3, return_when=FIRST_COMPLETED)
            assert len(finished) == 1
            receipt = next(iter(finished)).result()
            assert next(q for q in receipt['clarifications'] if q['id'] == question['id'])['interpretation_status'] == 'pending'
            assert interpreter.calls == 1
        finally:
            release.set()
        results = [future.result(timeout=5) for future in futures]
    latest = app.state.service.get('owner-a', cv['id'])
    saved_q = next(q for q in latest['clarifications'] if q['id'] == question['id'])
    assert saved_q['interpretation_status'] == 'ready'
    assert saved_q['answer_revision'] == 1
    assert saved_q['interpretation_token'] is None
    assert interpreter.calls == 1
    replayed = invoke(app.state.service, 'owner-a', cv['id'], question['id'], request, interpreter)
    assert replayed['version'] == latest['version']
    assert interpreter.calls == 1
