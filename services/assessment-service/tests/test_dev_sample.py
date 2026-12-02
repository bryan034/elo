"""Development sample data saves a validated assessment without a provider call."""
import time
from fastapi.testclient import TestClient
from elo_shared import dev_sample
from elo_shared.runtime import MemoryStore
from app.main import create_app
from tests.test_assessment import H, Sources


class Unconfigured:
    configured = False

    async def generate(self, *_args, **_options):
        raise AssertionError('Sample data must not call the provider.')


def finished(client):
    for _ in range(200):
        current = client.get('/api/v1/assessments/current', headers=H).json()
        if current['operation']['status'] not in ('pending', 'running'):
            return current
        time.sleep(0.05)
    raise AssertionError('The sample evaluation did not finish.')


def test_sample_route_starts_an_evaluation_that_saves_a_current_assessment(monkeypatch):
    monkeypatch.setenv('APP_ENV', 'development')
    monkeypatch.setattr(dev_sample, 'PAUSE_SECONDS', 0)
    sources = Sources()
    sources.goal['skills'].append({'item_id': 'req2', 'name': 'SQL', 'category': 'Technical', 'priority': 'required',
                                   'origin': 'employer', 'evidence': 'SQL required', 'group_operator': 'all'})
    with TestClient(create_app(MemoryStore(), sources, Unconfigured())) as client:
        response = client.post('/api/v1/assessments/dev/sample', headers=H)
        assert response.status_code == 200, response.text
        operation = response.json()['operation']
        assert operation['status'] in ('pending', 'running')
        current = finished(client)
        assert current['operation']['id'] == operation['id'] and current['operation']['status'] == 'succeeded'
        assert current['result'] and current['stale'] is False
        status = {gap['name']: gap['match_status'] for gap in current['result']['job_skill_gaps']}
        assert status == {'Python': 'supported', 'SQL': 'uncertain'}
        skills = current['result']['skill_profile']
        assert skills['status'] == 'evaluated' and skills['skills'][0]['competence_score']


def test_sample_route_is_absent_outside_development(monkeypatch):
    monkeypatch.delenv('APP_ENV', raising=False)
    with TestClient(create_app(MemoryStore(), Sources(), Unconfigured())) as client:
        assert client.post('/api/v1/assessments/dev/sample', headers=H).status_code == 404
