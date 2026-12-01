"""Development sample data saves a validated assessment without a provider call."""
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore
from app.main import create_app
from tests.test_assessment import H, Sources


class Unconfigured:
    configured = False

    async def generate(self, *_args, **_options):
        raise AssertionError('Sample data must not call the provider.')


def test_sample_route_saves_a_current_assessment_from_the_live_inputs(monkeypatch):
    monkeypatch.setenv('APP_ENV', 'development')
    sources = Sources()
    sources.goal['skills'].append({'item_id': 'req2', 'name': 'SQL', 'category': 'Technical', 'priority': 'required',
                                   'origin': 'employer', 'evidence': 'SQL required', 'group_operator': 'all'})
    with TestClient(create_app(MemoryStore(), sources, Unconfigured())) as client:
        response = client.post('/api/v1/assessments/dev/sample', headers=H)
        assert response.status_code == 200, response.text
        current = client.get('/api/v1/assessments/current', headers=H).json()
        assert current['result']['id'] == response.json()['assessment_id'] and current['stale'] is False
        status = {gap['name']: gap['match_status'] for gap in current['result']['job_skill_gaps']}
        assert status == {'Python': 'supported', 'SQL': 'uncertain'}
        skills = current['result']['skill_profile']
        assert skills['status'] == 'evaluated' and skills['skills'][0]['competence_score']


def test_sample_route_is_absent_outside_development(monkeypatch):
    monkeypatch.delenv('APP_ENV', raising=False)
    with TestClient(create_app(MemoryStore(), Sources(), Unconfigured())) as client:
        assert client.post('/api/v1/assessments/dev/sample', headers=H).status_code == 404
