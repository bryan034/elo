from elo_shared.runtime import Problem
from planner_fixtures import draft
from uuid import uuid4
from test_planner_flow import H, Scripted, Sources, accepted, client_for, read


class PrunedHistory(Sources):
    async def read(self, service, path, token, params=None):
        if path.startswith('/api/v1/assessments/') and path.rsplit('/', 1)[1] not in ('context', 'current', 'operation'):
            self.reads.append(path)
            raise Problem('The selected inputs changed or are unavailable. Review them and retry.', 409, 'inputs_changed')
        result = await super().read(service, path, token, params)
        if path.endswith('/context'):
            result['goal'] = {**result['goal'], '_id': 'goal1'}
            result.pop('inputs')
            result.pop('planning_hash')
        return result


def test_a_deleted_earlier_evaluation_reads_as_missing_history_instead_of_a_conflict():
    source = PrunedHistory()
    with client_for(Scripted([draft()]), source) as client:
        accepted(client)
        source.hash = 'hash2'
        response = client.post('/api/v1/roadmaps/messages', headers=H, json={'expected_version': read(client)['version'],
                               'mutation_id': str(uuid4()), 'message': 'What should I study next?'})
        assert any(path.startswith('/api/v1/assessments/') and not path.endswith(('context', 'current', 'operation')) for path in source.reads)
        assert response.json().get('code') != 'inputs_changed', response.text
