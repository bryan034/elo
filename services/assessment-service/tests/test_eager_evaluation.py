"""Evaluations start on the server when the inputs change, once per set of inputs."""
import time
import pytest
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore, Problem
from app.closing_store import MemoryClosingStore
from app.main import create_app
from tests.test_assessment import H, OWNER, Interpreter, Sources
from tests.test_goal_competence import Reviewed
from tests.test_goal_refinement import Comparer, skill

NOTIFY = '/internal/v1/assessments/inputs-changed'
FINDINGS = {'_id': 'r1', 'version': 1, 'research_status': 'succeeded', 'skills': []}


def started(sources, model, delay=0):
    store = MemoryStore()
    app = create_app(store, sources, model)
    app.state.auto_delay = delay;app.state.pending_poll = .01
    return app, store


def settled(app, store):
    for _ in range(300):
        row = store.load(OWNER)
        if not app.state.automatic and not app.state.tasks and not row.get('pending'):
            return row
        time.sleep(.01)
    raise AssertionError('the automatic evaluation did not settle')


def notify(client, source='cv'):
    response = client.post(NOTIFY, headers=H, json={'source': source})
    assert response.status_code == 202 and response.json() == {'status': 'scheduled'}


def current(client):
    return client.get('/api/v1/assessments/current', headers=H).json()


def test_a_burst_of_notifications_runs_one_evaluation():
    model = Interpreter()
    app, store = started(Sources(), model, delay=.2)
    with TestClient(app) as client:
        for source in ('career', 'cv', 'profile', 'cv', 'career'):
            notify(client, source)
        assert len(app.state.automatic) == 1
        row = settled(app, store)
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
def test_blocked_inputs_never_start_an_evaluation(sources, model, reason):
    app, store = started(sources, model)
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
def test_the_last_ready_producer_starts_one_evaluation_without_a_read(first):
    sources, model = Setup(reviewed=False), Interpreter()
    app, store = started(sources, model)

    def finish(source):
        if source == 'career':
            sources.research = FINDINGS
            sources.research_pending = False
        else:
            sources.reviewed = True
            sources.source['cv_version'] += 1

    with TestClient(app) as client:
        finish(first)
        notify(client, first)
        assert settled(app, store)['version'] == 0 and model.calls == 0
        last = 'cv' if first == 'career' else 'career'
        finish(last)
        notify(client, last)
        row = settled(app, store)
    assert model.calls == 1 and row['result']['analysis_status'] == 'succeeded'
    assert (row['result']['inputs']['cv_version'], row['result']['inputs']['research_id']) == (2, 'r1')


def test_a_notice_that_races_input_publication_retries_the_live_read():
    class Conflicting(Setup):
        conflicts = 1

        async def read(self, service, path, token, params=None):
            if service == 'career' and self.conflicts:
                self.conflicts -= 1
                raise Problem('Synthetic publication race.', 409, 'inputs_changed')
            return await super().read(service, path, token, params)

    sources, model = Conflicting(research=FINDINGS), Interpreter()
    sources.research_pending = False
    app, store = started(sources, model)
    with TestClient(app) as client:
        notify(client, 'career')
        assert settled(app, store)['result']['inputs']['research_id'] == 'r1'
    assert model.calls == 1


def test_reopened_research_during_an_evaluation_prevents_publishing_the_old_inputs():
    sources = Setup(research=FINDINGS)
    sources.research_pending = False

    class OpensResearch(Interpreter):
        async def generate(self, schema, instructions, context):
            result = await super().generate(schema, instructions, context)
            if self.calls == 1 and 'requirements' in context:
                sources.research_pending = True
            return result

    model = OpensResearch()
    app, store = started(sources, model)
    with TestClient(app) as client:
        notify(client, 'cv')
        withdrawn = settled(app, store)
        assert not withdrawn.get('result') and not store.results
        assert withdrawn['last_operation']['error']['code'] == 'inputs_changed'
        sources.research_pending = False
        notify(client, 'career')
        completed = settled(app, store)
    assert completed['result']['inputs']['research_id'] == 'r1' and model.calls == 2


def test_a_current_evaluation_is_not_run_again_but_changed_inputs_are():
    sources = Sources();model = Interpreter()
    app, store = started(sources, model)
    with TestClient(app) as client:
        notify(client)
        first = settled(app, store)
        notify(client)
        assert settled(app, store)['version'] == first['version'] and model.calls == 1
        state = current(client)
        assert state['stale'] is False and state['updating'] is False and state['blocked_by'] is None
        sources.source['cv_version'] += 1
        notify(client)
        second = settled(app, store)
    assert second['result']['id'] != first['result']['id'] and model.calls == 2


def test_a_failure_is_not_retried_for_the_same_inputs_but_new_inputs_run():
    class FailsOnce(Interpreter):
        async def generate(self, schema, instructions, context):
            if not self.calls and 'requirements' in context and 'skills' not in context:
                self.calls += 1
                raise Problem('Synthetic provider failure.', 503, 'model_provider')
            return await super().generate(schema, instructions, context)
    sources = Sources();model = FailsOnce()
    app, store = started(sources, model)
    with TestClient(app) as client:
        notify(client)
        failed = settled(app, store)
        assert failed['last_operation']['status'] == 'failed' and model.calls == 1
        notify(client)
        state = current(client)
        assert settled(app, store)['version'] == failed['version'] and model.calls == 1
        assert state['blocked_by'] == 'retry_required' and state['updating'] is False and state['result'] is None
        sources.source['cv_version'] += 1
        notify(client)
        row = settled(app, store)
    assert row['last_operation']['status'] == 'succeeded' and row['result'] and model.calls == 2


def test_a_refinement_without_requirement_changes_restamps_the_evaluation_without_the_model():
    sources = Reviewed(research=FINDINGS);sources.goal['target_revision'] = 1
    model = Interpreter()
    app, store = started(sources, model)
    with TestClient(app) as client:
        notify(client)
        first = settled(app, store)['result']
        assert first['analysis_status'] == 'succeeded' and first['skill_profile']['status'] == 'evaluated'
        sources.goal['version'] += 1
        stale = client.get('/api/v1/assessments/context', headers=H).json()
        assert stale['input_hash'] != first['input_hash'] and stale['evaluation']['goal_changes'] == []
        notify(client)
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
    app, store = started(sources, model)
    with TestClient(app) as client:
        notify(client, 'career')
        first = settled(app, store)['result']
        sources.goal['version'] += 1;sources.goal['skills'] = [skill('req1', 'Python'), skill('req2', 'SQL')]
        notify(client, 'career')
        second = settled(app, store)['result']
    assert model.compared == [['job:req1'], ['job:req2']]
    assert [o['ref'] for o in second['job_skill_gaps']] == ['job:req1', 'job:req2'] and second['id'] != first['id']


def test_reading_current_starts_a_missed_evaluation_but_the_dashboard_read_does_not():
    sources = Sources();model = Interpreter()
    app, store = started(sources, model)
    with TestClient(app) as client:
        dashboard = client.get('/api/v1/assessments/dashboard-source', headers=H).json()
        assert dashboard['freshness'] == 'missing' and not app.state.automatic and store.load(OWNER)['version'] == 0
        state = current(client)
        assert state['updating'] is True and state['result'] is None
        row = settled(app, store)
    assert row['result'] and model.calls == 1


def test_older_evaluations_are_deleted_unless_current_or_used_by_a_roadmap_assessment():
    sources = Sources();model = Interpreter()
    app, store = started(sources, model)
    app.state.closing = MemoryClosingStore()
    with TestClient(app) as client:
        notify(client)
        planned = settled(app, store)['result']['id']
        app.state.closing.save_result(OWNER, {'id': 'plan1', 'request_hash': 'plan1', 'evaluation_id': planned, 'created_at': '2030-01-01'})
        sources.source['cv_version'] += 1
        notify(client)
        unreferenced = settled(app, store)['result']['id']
        sources.source['cv_version'] += 1
        notify(client)
        latest = settled(app, store)['result']['id']
        assert client.get('/api/v1/assessments/' + unreferenced, headers=H).status_code == 404
    assert {identifier for _, identifier in store.results} == {planned, latest}


def test_a_pruning_failure_keeps_the_new_evaluation():
    class Broken(MemoryClosingStore):
        def evaluation_ids(self, owner):
            raise Problem('Synthetic storage failure.', 503, 'storage')
    sources = Sources();model = Interpreter()
    app, store = started(sources, model)
    app.state.closing = Broken()
    with TestClient(app) as client:
        notify(client)
        first = settled(app, store)['result']['id']
        sources.source['cv_version'] += 1
        notify(client)
        row = settled(app, store)
    assert row['last_operation']['status'] == 'succeeded' and row['result']['id'] != first
    assert {identifier for _, identifier in store.results} == {first, row['result']['id']}


def test_the_notification_is_internal_and_validates_its_body():
    app, store = started(Sources(), Interpreter())
    paths = app.openapi()['paths']
    assert NOTIFY in paths and not any(path.startswith('/api/v1') and 'inputs-changed' in path for path in paths)
    with TestClient(app) as client:
        assert client.post(NOTIFY, headers=H, json={'source': 'jobs'}).status_code == 422
        assert client.post(NOTIFY, headers=H, json={'source': 'cv', 'extra': True}).status_code == 422
        assert client.post(NOTIFY, json={'source': 'cv'}).status_code == 401
        assert not app.state.automatic
