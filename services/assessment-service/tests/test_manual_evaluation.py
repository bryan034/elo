"""Submitting, resuming and reporting Evaluation operations."""
import time
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore, Problem, begin
from app.closing_store import MemoryClosingStore
from app.main import create_app
from app.schemas import Generate
from tests.test_assessment import H, OWNER, Interpreter, Sources
from tests.test_goal_competence import Reviewed
from tests.test_goal_refinement import Comparer, skill

PATH = '/api/v1/assessments'
NOTIFY = '/internal/v1/assessments/inputs-changed'
FINDINGS = {'_id': 'r1', 'version': 1, 'research_status': 'succeeded', 'skills': []}


def setup(sources, model):
    store = MemoryStore()
    return create_app(store, sources, model), store


def settled(app, store):
    for _ in range(300):
        row = store.load(OWNER)
        if not app.state.tasks and not row.get('pending'):
            return row
        time.sleep(.01)
    raise AssertionError('the evaluation did not settle')


def notify(client, source='cv'):
    response = client.post(NOTIFY, headers=H, json={'source': source})
    assert response.status_code == 202 and response.json() == {'status': 'scheduled'}


def current(client):
    response = client.get(PATH + '/current', headers=H)
    assert response.status_code == 200, response.text
    return response.json()


def request_evaluation(client, store):
    body = {'expected_version': store.load(OWNER)['version'], 'mutation_id': str(uuid4()), 'allow_partial': True}
    response = client.post(PATH, headers=H, json=body)
    assert response.status_code == 202, response.text
    return response.json()


def test_notifications_leave_ready_inputs_untouched_until_requested():
    model = Interpreter()
    app, store = setup(Sources(), model)
    with TestClient(app) as client:
        for source in ('career', 'cv', 'profile', 'cv', 'career'):
            notify(client, source)
        assert not app.state.tasks and store.load(OWNER)['version'] == 0
        assert (model.calls, model.skill_calls) == (0, 0)
        accepted = request_evaluation(client, store)
        row = settled(app, store)
    assert row['last_operation']['id'] == accepted['operation']['id']
    assert row['result'] and row['last_operation']['status'] == 'succeeded'
    assert model.calls == 1 and len(store.results) == 1


class NotReady(Sources):
    async def read(self, service, path, token, params=None):
        if service == 'career':
            return {'ready': False, 'reason': 'Set a Career goal first.'}
        return await super().read(service, path, token, params)


class Unconfigured(Interpreter):
    configured = False


class Setup(Reviewed):
    research_pending = True

    async def read(self, service, path, token, params=None):
        value = await super().read(service, path, token, params)
        if service == 'career':
            return {**value, 'research_pending': self.research_pending}
        return value


@pytest.mark.parametrize('sources,model,reason', [
    (NotReady(), Interpreter(), 'inputs_missing'),
    (Reviewed(reviewed=False), Interpreter(), 'cv_review_required'),
    (Reviewed(research={'_id': 'r1', 'version': 1, 'research_status': 'processing'}), Interpreter(), 'research_pending'),
    (Setup(), Interpreter(), 'research_pending'),
    (Reviewed(), Unconfigured(), 'model_unavailable')])
def test_reads_report_why_an_evaluation_is_waiting(sources, model, reason):
    app, store = setup(sources, model)
    with TestClient(app) as client:
        notify(client)
        settled(app, store)
        state = current(client)
        settled(app, store)
    assert state['blocked_by'] == reason and state['updating'] is False
    if reason == 'research_pending':
        assert state['operation'] is None
        evidence, *later = state['tasks']
        assert (evidence['id'], evidence['status'], evidence['detail']) == (
            'evidence', 'running', 'Waiting for your Career Goal research',
        )
        assert all(task['status'] == 'pending' for task in later)
    assert store.load(OWNER)['version'] == 0 and model.calls == 0 and model.skill_calls == 0


@pytest.mark.parametrize('first', ['career', 'cv'])
def test_evaluation_waits_for_an_explicit_request_after_setup(first):
    sources, model = Setup(reviewed=False), Interpreter()
    app, store = setup(sources, model)

    def finish(source):
        if source == 'career':
            sources.research = FINDINGS
            sources.research_pending = False
        else:
            sources.reviewed = True
            sources.source['cv_version'] += 1
        notify(client, source)

    with TestClient(app) as client:
        finish(first)
        assert current(client)['blocked_by'] in ('research_pending', 'cv_review_required')
        finish('cv' if first == 'career' else 'career')
        state = current(client)
        assert state['ready'] and state['blocked_by'] is None and not state['updating']
        assert store.load(OWNER)['version'] == 0 and model.calls == 0
        request_evaluation(client, store)
        row = settled(app, store)
    assert model.calls == 1 and row['result']['analysis_status'] == 'succeeded'
    assert (row['result']['inputs']['cv_version'], row['result']['inputs']['research_id']) == (2, 'r1')


@pytest.mark.parametrize('kind', ['assessment', 'automatic_assessment'])
def test_current_resumes_an_accepted_operation_without_starting_another(kind):
    model = Interpreter()
    app, store = setup(Sources(), model)
    body = Generate(expected_version=0, mutation_id=uuid4(), allow_partial=True)
    begin(store, OWNER, body, kind)

    with TestClient(app) as client:
        client.get(PATH + '/context', headers=H)
        notify(client)
        snapshot = client.get(PATH + '/snapshot', headers=H).json()['current']
        assert snapshot['updating'] and snapshot['operation']['status'] == 'pending'
        assert not app.state.tasks and model.calls == 0
        state = current(client)
        assert state['updating'] and state['operation']['id'] == str(body.mutation_id)
        row = settled(app, store)

    assert row['last_operation']['status'] == 'succeeded'
    assert row['last_operation']['id'] == str(body.mutation_id)
    assert model.calls == 1


def test_reopened_research_during_a_legacy_operation_prevents_publishing_the_old_inputs():
    sources = Setup(research=FINDINGS)
    sources.research_pending = False

    class OpensResearch(Interpreter):
        async def generate(self, schema, instructions, context):
            result = await super().generate(schema, instructions, context)
            if self.calls == 1 and 'requirements' in context:
                sources.research_pending = True
            return result

    model = OpensResearch()
    app, store = setup(sources, model)
    with TestClient(app) as client:
        begin(store, OWNER, Generate(expected_version=0, mutation_id=uuid4(), allow_partial=True), 'automatic_assessment')
        current(client)
        withdrawn = settled(app, store)
        assert not withdrawn.get('result') and not store.results
        assert withdrawn['last_operation']['error']['code'] == 'inputs_changed'
        sources.research_pending = False
        request_evaluation(client, store)
        completed = settled(app, store)
    assert completed['result']['inputs']['research_id'] == 'r1' and model.calls == 2


def test_input_changes_leave_the_old_result_until_requested_again():
    sources = Sources();model = Interpreter()
    app, store = setup(sources, model)
    with TestClient(app) as client:
        request_evaluation(client, store)
        first = settled(app, store)
        notify(client)
        assert settled(app, store)['version'] == first['version'] and model.calls == 1
        state = current(client)
        assert state['stale'] is False and state['updating'] is False and state['blocked_by'] is None
        sources.source['cv_version'] += 1
        notify(client)
        stale = current(client)
        assert stale['stale'] and not stale['updating'] and stale['result']['id'] == first['result']['id']
        assert store.load(OWNER)['version'] == first['version'] and model.calls == 1
        request_evaluation(client, store)
        second = settled(app, store)
    assert second['result']['id'] != first['result']['id'] and model.calls == 2


def test_a_failure_requires_an_explicit_retry_even_after_inputs_change():
    class FailsOnce(Interpreter):
        async def generate(self, schema, instructions, context):
            if not self.calls and 'requirements' in context and 'skills' not in context:
                self.calls += 1
                raise Problem('Synthetic provider failure.', 503, 'model_provider')
            return await super().generate(schema, instructions, context)
    sources = Sources();model = FailsOnce()
    app, store = setup(sources, model)
    with TestClient(app) as client:
        request_evaluation(client, store)
        failed = settled(app, store)
        assert failed['last_operation']['status'] == 'failed' and model.calls == 1
        notify(client)
        state = current(client)
        assert settled(app, store)['version'] == failed['version'] and model.calls == 1
        assert state['blocked_by'] == 'retry_required' and state['updating'] is False and state['result'] is None
        sources.source['cv_version'] += 1
        notify(client)
        state = current(client)
        assert state['blocked_by'] is None and not state['updating'] and state['result'] is None
        assert model.calls == 1
        request_evaluation(client, store)
        row = settled(app, store)
    assert row['last_operation']['status'] == 'succeeded' and row['result'] and model.calls == 2


def test_a_refinement_without_requirement_changes_restamps_the_evaluation_without_the_model():
    sources = Reviewed(research=FINDINGS);sources.goal['target_revision'] = 1
    model = Interpreter()
    app, store = setup(sources, model)
    with TestClient(app) as client:
        request_evaluation(client, store)
        first = settled(app, store)['result']
        assert first['analysis_status'] == 'succeeded' and first['skill_profile']['status'] == 'evaluated'
        sources.goal['version'] += 1
        stale = client.get('/api/v1/assessments/context', headers=H).json()
        assert stale['input_hash'] != first['input_hash'] and stale['evaluation']['goal_changes'] == []
        request_evaluation(client, store)
        second = settled(app, store)['result']
        state = current(client)
        settled(app, store)
    assert (model.calls, model.skill_calls) == (1, 1)
    assert second['id'] != first['id'] and second['input_hash'] == stale['input_hash']
    assert second['inputs']['goal_version'] == 2 and second['job_skill_gaps'] == first['job_skill_gaps']
    assert second['skill_profile'] == first['skill_profile']
    assert state['stale'] is False and state['updating'] is False and state['blocked_by'] is None


def test_an_added_goal_skill_compares_only_that_requirement():
    sources = Reviewed(research=FINDINGS);sources.goal.update(target_revision=1, skills=[skill('req1', 'Python')])
    model = Comparer()
    app, store = setup(sources, model)
    with TestClient(app) as client:
        request_evaluation(client, store)
        first = settled(app, store)['result']
        sources.goal['version'] += 1;sources.goal['skills'] = [skill('req1', 'Python'), skill('req2', 'SQL')]
        request_evaluation(client, store)
        second = settled(app, store)['result']
    assert model.compared == [['job:req1'], ['job:req2']]
    assert [o['ref'] for o in second['job_skill_gaps']] == ['job:req1', 'job:req2'] and second['id'] != first['id']


def test_older_evaluations_are_deleted_unless_current_or_used_by_a_roadmap_assessment():
    sources = Sources();model = Interpreter()
    app, store = setup(sources, model)
    app.state.closing = MemoryClosingStore()
    with TestClient(app) as client:
        request_evaluation(client, store)
        planned = settled(app, store)['result']['id']
        app.state.closing.save_result(OWNER, {'id': 'plan1', 'request_hash': 'plan1', 'evaluation_id': planned, 'created_at': '2030-01-01'})
        sources.source['cv_version'] += 1
        request_evaluation(client, store)
        unreferenced = settled(app, store)['result']['id']
        sources.source['cv_version'] += 1
        request_evaluation(client, store)
        latest = settled(app, store)['result']['id']
        assert client.get('/api/v1/assessments/' + unreferenced, headers=H).status_code == 404
    assert {identifier for _, identifier in store.results} == {planned, latest}


def test_a_pruning_failure_keeps_the_new_evaluation():
    class Broken(MemoryClosingStore):
        def evaluation_ids(self, owner):
            raise Problem('Synthetic storage failure.', 503, 'storage')
    sources = Sources();model = Interpreter()
    app, store = setup(sources, model)
    app.state.closing = Broken()
    with TestClient(app) as client:
        request_evaluation(client, store)
        first = settled(app, store)['result']['id']
        sources.source['cv_version'] += 1
        request_evaluation(client, store)
        row = settled(app, store)
    assert row['last_operation']['status'] == 'succeeded' and row['result']['id'] != first
    assert {identifier for _, identifier in store.results} == {first, row['result']['id']}


def test_the_notification_is_internal_and_validates_its_body():
    app, store = setup(Sources(), Interpreter())
    paths = app.openapi()['paths']
    assert NOTIFY in paths and not any(path.startswith('/api/v1') and 'inputs-changed' in path for path in paths)
    with TestClient(app) as client:
        assert client.post(NOTIFY, headers=H, json={'source': 'jobs'}).status_code == 422
        assert client.post(NOTIFY, headers=H, json={'source': 'cv', 'extra': True}).status_code == 422
        assert client.post(NOTIFY, json={'source': 'cv'}).status_code == 401
        assert not app.state.tasks and store.load(OWNER)['version'] == 0
