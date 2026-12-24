import pytest

from test_planner_flow import Scripted, Sources, client_for, configure, draft, generate, read, request


class Evaluations(Sources):
    def __init__(self, **status):
        super().__init__()
        self.status = status

    async def read(self, service, path, token, params=None):
        response = await super().read(service, path, token, params)
        if path.endswith('/current'):
            response.update(self.status)
        return response


@pytest.mark.parametrize('status,code', [
    ({'operation': {'status': 'pending'}}, 'evaluation_running'),
    ({'operation': {'status': 'running'}}, 'evaluation_running'),
    ({'updating': True}, 'evaluation_running'),
    ({'evaluation': {'freshness': 'current', 'processing': 'evaluating'}}, 'evaluation_running'),
    ({'evaluation': {'freshness': 'current', 'goal_changes': [{'change': 'edited'}]}}, 'assessment_required'),
])
def test_previous_result_does_not_override_evaluation_status(status, code):
    source = Evaluations(**status)
    model = Scripted([draft()])
    with client_for(model, source) as client:
        state = configure(client)
        response = request(client, '/outlines/generate', state)
        assert response.status_code == 409 and response.json()['code'] == code
        current = read(client)
        assert current['version'] == state['version'] and current['operation'] is None
        assert model.schemas == [] and source.writes == []


@pytest.mark.parametrize('refresh', ['idle', 'running', 'replaced'])
def test_only_the_same_current_idle_evaluation_is_published(refresh):
    source = Evaluations()

    def write_outline(_context):
        if refresh == 'running':
            source.status['operation'] = {'status': 'running'}
        if refresh == 'replaced':
            source.status['result'] = {**source.result, 'id': 'replacement'}
        return draft()

    model = Scripted([write_outline])
    with client_for(model, source) as client:
        state = generate(client, configure(client))
        assert model.schemas[0] == 'OutlineDraft'
        if refresh == 'idle':
            assert state['operation']['status'] == 'succeeded' and state['planner']['active']
        else:
            assert state['operation']['status'] == 'failed'
            assert state['planner']['active'] is None and state['planner']['outline_candidate'] is None
            assert model.schemas == ['OutlineDraft']
