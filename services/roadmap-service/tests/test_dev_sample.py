"""Development sample data creates a validated roadmap without a provider call."""
from fastapi.testclient import TestClient
from elo_shared import dev_sample
from elo_shared.runtime import MemoryStore
from planner_fixtures import NOW
from test_planner_flow import H, Sources, finish
from app.main import create_app
from app.planning.dev_sample import respond


class Unconfigured:
    configured = False

    async def generate(self, *_args, **_options):
        raise AssertionError('Sample data must not call the provider.')


def test_sample_route_starts_a_generation_that_activates_a_roadmap_with_a_planned_first_week(monkeypatch):
    monkeypatch.setenv('APP_ENV', 'development')
    monkeypatch.setattr(dev_sample, 'PAUSE_SECONDS', 0)
    sources = Sources(account_type='free')
    with TestClient(create_app(MemoryStore(), sources, Unconfigured(), clock=lambda: NOW)) as client:
        response = client.post('/api/v1/roadmaps/dev/sample', headers=H)
        assert response.status_code == 200, response.text
        operation = response.json()['operation']
        assert operation['status'] in ('pending', 'running')
        state = finish(client)
        assert state['operation']['status'] == 'succeeded'
        planner = state['planner']
        assert planner['first_week']['status'] == 'planned' and state['operation']['id'] != operation['id']
        assert planner['active']
        assert planner['outline_active']['status'] == 'accepted'
        assert len(planner['outline_active']['milestones']) >= 3
        assert not planner['outline_active'].get('partial_review')
        assert planner['active_sessions'] and planner['week_blocks'][0]['status'] == 'accepted'
        assert {task['category'] for task in planner['active']['editable_tasks']} == {'practice'}
        gaps = {gap['requirement_ref']: gap for gap in planner['outline_active']['gaps']}
        assert gaps['job:python']['status'] == 'confirmed_gap' and 'job:git' not in gaps
        assert sources.plan_requests and all(body.get('sample') is True for body in sources.plan_requests)


def test_sample_route_is_absent_outside_development(monkeypatch):
    monkeypatch.delenv('APP_ENV', raising=False)
    with TestClient(create_app(MemoryStore(), Sources(), Unconfigured(), clock=lambda: NOW)) as client:
        assert client.post('/api/v1/roadmaps/dev/sample', headers=H).status_code == 404


def test_sample_answers_reject_unknown_schemas():
    from app.schemas.roadmap import ChatTurn
    try:
        respond(ChatTurn, {})
    except ValueError as error:
        assert 'ChatTurn' in str(error)
    else:
        raise AssertionError('expected ValueError')
