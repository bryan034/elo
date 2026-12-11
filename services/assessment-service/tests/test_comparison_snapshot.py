"""The saved comparison snapshot opens a page from local data only, and follows the live saved evaluation."""
import time
from uuid import uuid4
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore
from app.comparison_snapshots import ComparisonSnapshots
from app.main import create_app
from tests.test_assessment import H, Interpreter, Sources

SNAPSHOT = '/api/v1/assessments/snapshot'
EMPTY = {'current': None, 'context': None, 'saved_at': None}


class Counted(Sources):
    def __init__(self):
        super().__init__()
        self.reads = 0

    async def read(self, service, path, token, params=None):
        self.reads += 1
        return await super().read(service, path, token, params)


def client_for(sources, model=None):
    app = create_app(MemoryStore(), sources, model or Interpreter())
    return TestClient(app)


def saved(client, sources):
    before = sources.reads
    response = client.get(SNAPSHOT, headers=H)
    assert response.status_code == 200, response.text
    assert sources.reads == before
    return response.json()


def evaluated(client):
    body = {'expected_version': client.get('/api/v1/assessments/operation', headers=H).json()['version'],
            'mutation_id': str(uuid4()), 'allow_partial': True}
    assert client.post('/api/v1/assessments', json=body, headers=H).status_code == 202
    for _ in range(200):
        state = client.get('/api/v1/assessments/operation', headers=H).json()
        if (state['operation'] or {}).get('status') in ('succeeded', 'failed'):
            assert state['operation']['status'] == 'succeeded', state
            return state
        time.sleep(.01)
    raise AssertionError('the evaluation did not finish')


def test_no_live_read_yet_returns_nulls():
    sources = Counted()
    with client_for(sources) as client:
        assert saved(client, sources) == EMPTY


def test_the_snapshot_repeats_the_live_reads_without_reading_other_services():
    sources = Counted()
    with client_for(sources) as client:
        evaluated(client)
        live = client.get('/api/v1/assessments/current', headers=H).json()
        assert live['result'] and live['updating'] is False
        context = client.get('/api/v1/assessments/context', headers=H).json()
        snapshot = saved(client, sources)
    assert snapshot['saved_at']
    assert snapshot['context'] == context
    for field in ('version', 'result', 'evaluation', 'stale', 'ready', 'issues', 'blocked_by', 'skill_refreshing'):
        assert snapshot['current'][field] == live[field], field


def test_the_snapshot_never_starts_an_evaluation():
    sources = Counted()
    model = Interpreter()
    with client_for(sources, model) as client:
        client.get('/api/v1/assessments/context', headers=H)
        snapshot = saved(client, sources)
        assert snapshot['current']['result'] is None and snapshot['context']['ready'] is True
        assert snapshot['current']['updating'] is False and snapshot['current']['blocked_by'] is None
        assert not client.app.state.tasks
    assert model.calls == 0


def test_snapshots_are_owner_scoped():
    sources = Counted()
    with client_for(sources) as client:
        client.get('/api/v1/assessments/context', headers=H)
        sources.owner = '22222222-2222-4222-8222-222222222222'
        assert saved(client, sources) == EMPTY


def test_a_result_saved_after_the_snapshot_reads_as_outdated_then_current():
    sources = Counted()
    with client_for(sources) as client:
        client.get('/api/v1/assessments/context', headers=H)
        sources.source['cv_version'] += 1
        evaluated(client)
        outdated = saved(client, sources)
        assert outdated['current']['result'] and outdated['current']['stale'] is True
        assert outdated['current']['evaluation']['freshness'] == 'outdated'
        assert 'cv_changed' in outdated['current']['evaluation']['reasons']
        client.get('/api/v1/assessments/context', headers=H)
        fresh = saved(client, sources)
    assert fresh['current']['stale'] is False and fresh['current']['evaluation']['freshness'] == 'current'
    assert fresh['context']['evaluation']['freshness'] == 'current'
    assert fresh['current']['result']['input_hash'] == fresh['context']['input_hash']
    assert any(level['assessed_level'] is not None for level in fresh['context']['skill_levels'])


def test_a_result_for_the_saved_inputs_reads_as_current():
    sources = Counted()
    with client_for(sources) as client:
        client.get('/api/v1/assessments/context', headers=H)
        evaluated(client)
        snapshot = saved(client, sources)
    assert snapshot['current']['stale'] is False and snapshot['current']['updating'] is False
    assert snapshot['current']['evaluation']['freshness'] == 'current'
    assert snapshot['current']['result']['input_hash'] == snapshot['context']['input_hash']


def test_a_failed_snapshot_write_never_fails_the_live_read():
    class Broken(ComparisonSnapshots):
        def __init__(self):
            super().__init__(None)

        def save(self, owner, captured):
            raise RuntimeError('synthetic storage failure')

    sources = Counted()
    with client_for(sources) as client:
        client.app.state.snapshots = Broken()
        assert client.get('/api/v1/assessments/context', headers=H).status_code == 200
        assert client.get('/api/v1/assessments/current', headers=H).status_code == 200
