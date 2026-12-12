"""Refining the same goal target keeps the saved evaluation; only the changed requirements are compared again."""
from uuid import uuid4
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore
from app.freshness import evaluation_status
from app.main import create_app
from app.schemas import Batch
from tests.test_assessment import H, Interpreter, Sources, finish
from tests.test_skill_profile import MemoryChats, Recorder, _declaration

PATH = '/api/v1/assessments'


class Comparer(Interpreter):
    """Supports Python from its CV claim and leaves every other requirement uncertain; remembers what was compared."""
    def __init__(self):
        super().__init__();self.compared = []
    async def generate(self, schema, instructions, context):
        if 'requirements' not in context or 'skills' in context:
            return await super().generate(schema, instructions, context)
        self.calls += 1;self.compared.append([r['ref'] for r in context['requirements']])
        return Batch(outcomes=[{'requirement_ref': r['ref'], 'components': [
            {'dimension': 'capability', 'status': 'supported', 'explanation': 'Declared personal project use.', 'evidence_refs': ['cv:item1:claim:0']}
            if r['name'] == 'Python' else {'dimension': 'capability', 'status': 'uncertain', 'explanation': 'No evidence yet.', 'evidence_refs': []}],
            'recommendation': None, 'mapping_method': 'canonical' if r['name'] == 'Python' else 'unresolved', 'mapping_reason': 'Synthetic.'}
            for r in context['requirements']])


def skill(item_id, name, version=1):
    return {'item_id': item_id, 'name': name, 'category': 'Technical', 'priority': 'required', 'origin': 'employer',
            'evidence': name + ' required', 'group_operator': 'all', 'version': version}


def evaluated(sources, model):
    client = TestClient(create_app(MemoryStore(), sources, model, MemoryChats()));client.__enter__()
    client.post(PATH, headers=H, json={'expected_version': 0, 'mutation_id': str(uuid4()), 'allow_partial': True})
    state = finish(client)
    assert state['operation']['status'] == 'succeeded'
    return client, state


def refine(sources):
    """Edit Excel, add SQL and remove Go on the same goal target."""
    sources.goal['version'] += 1
    sources.goal['skills'] = [skill('req1', 'Python'), skill('req2', 'Excel', 2), skill('req4', 'SQL')]


def test_a_refinement_keeps_the_evaluation_current_and_lists_the_changed_requirements():
    sources = Sources();sources.goal.update(target_revision=1, skills=[skill('req1', 'Python'), skill('req2', 'Excel'), skill('req3', 'Go')])
    client, saved = evaluated(sources, Comparer())
    assert saved['result']['inputs']['goal_skill_versions'] == {'job:req1': 1, 'job:req2': 1, 'job:req3': 1}
    refine(sources)
    context = client.get(PATH + '/context', headers=H).json()
    current = client.get(PATH + '/current', headers=H).json()
    assert current['stale'] is False and current['result']['id'] == saved['result']['id']
    assert current['evaluation']['freshness'] == 'current' and current['evaluation']['reasons'] == []
    assert current['evaluation']['goal_changes'] == [
        {'ref': 'job:req2', 'name': 'Excel', 'change': 'edited'}, {'ref': 'job:req3', 'name': 'Go', 'change': 'removed'},
        {'ref': 'job:req4', 'name': 'SQL', 'change': 'added'}]
    assert context['planning_hash'] == saved['result']['planning_hash'] and context['input_hash'] != saved['result']['input_hash']
    assert context['evaluation']['goal_changes'] == current['evaluation']['goal_changes']


def test_a_new_goal_target_makes_the_evaluation_outdated():
    sources = Sources();sources.goal['target_revision'] = 1
    client, saved = evaluated(sources, Comparer())
    sources.goal.update(version=2, target_revision=2)
    current = client.get(PATH + '/current', headers=H).json()
    assert current['stale'] and current['evaluation']['reasons'] == ['goal_changed'] and current['evaluation']['goal_changes'] == []
    assert client.get(PATH + '/context', headers=H).json()['planning_hash'] != saved['result']['planning_hash']


def test_results_saved_before_goal_targets_were_pinned_treat_any_goal_edit_as_a_change():
    row = {'result': {'inputs': {'goal_id': 'g', 'goal_version': 1, 'goal_selection_version': 1}, 'input_hash': 'old',
                      'skill_profile': {'status': 'evaluated', 'rubric_version': 'old'}}}
    snapshot = {'ready': True, 'input_hash': 'new', 'planning_hash': 'p', 'requirements': [],
                'inputs': {'goal_id': 'g', 'goal_version': 2, 'goal_selection_version': 1, 'goal_target_revision': 1}}
    assert 'goal_changed' in evaluation_status(row, snapshot)['reasons']


def test_refreshing_compares_only_the_changed_requirements_and_saves_a_new_result():
    sources = Sources();sources.goal.update(target_revision=1, skills=[skill('req1', 'Python'), skill('req2', 'Excel'), skill('req3', 'Go')])
    model = Comparer()
    client, saved = evaluated(sources, model)
    assert client.post(PATH + '/requirements/refresh', headers=H, json={'expected_version': saved['version']}).json()['code'] == 'nothing_to_refresh'
    refine(sources)
    stale = client.post(PATH + '/requirements/refresh', headers=H, json={'expected_version': saved['version'] - 1})
    assert stale.status_code == 409 and stale.json()['code'] == 'version_conflict'
    response = client.post(PATH + '/requirements/refresh', headers=H, json={'expected_version': saved['version']})
    assert response.status_code == 200, response.text
    body = response.json()
    assert [change['ref'] for change in body['refreshed']] == ['job:req2', 'job:req3', 'job:req4']
    assert model.compared[-1] == ['job:req2', 'job:req4']
    current = client.get(PATH + '/current', headers=H).json()
    result = current['result']
    assert result['id'] == body['result_id'] != saved['result']['id'] and current['version'] == body['version']
    assert [o['ref'] for o in result['job_skill_gaps']] == ['job:req1', 'job:req2', 'job:req4']
    kept = next(o for o in result['job_skill_gaps'] if o['ref'] == 'job:req1')
    assert kept == next(o for o in saved['result']['job_skill_gaps'] if o['ref'] == 'job:req1')
    assert all('job:req3' not in s['requirement_refs'] for s in result['skill_profile']['skills'])
    assert current['evaluation'] == {**current['evaluation'], 'freshness': 'current', 'goal_changes': []}
    assert client.get(PATH + '/' + saved['result']['id'], headers=H).status_code == 404


def test_refreshing_needs_a_current_evaluation_and_a_small_change():
    sources = Sources();sources.goal['target_revision'] = 1
    client, saved = evaluated(sources, Comparer())
    sources.goal['version'] += 1
    sources.goal['skills'] = [*sources.goal['skills'], *[skill(f'extra{i}', f'Tool {i}') for i in range(9)]]
    response = client.post(PATH + '/requirements/refresh', headers=H, json={'expected_version': saved['version']})
    assert response.status_code == 409 and response.json()['code'] == 'full_evaluation_required'
    sources.goal.update(target_revision=2)
    response = client.post(PATH + '/requirements/refresh', headers=H, json={'expected_version': saved['version']})
    assert response.status_code == 409 and response.json()['code'] == 'full_evaluation_required'


def test_a_full_evaluation_runs_again_after_a_refinement():
    sources = Sources();sources.goal['target_revision'] = 1
    model = Comparer()
    client, saved = evaluated(sources, model)
    sources.goal['version'] += 1;sources.goal['skills'] = [*sources.goal['skills'], skill('req9', 'SQL')]
    client.post(PATH, headers=H, json={'expected_version': saved['version'], 'mutation_id': str(uuid4()), 'allow_partial': True})
    again = finish(client)
    assert again['result']['id'] != saved['result']['id'] and again['evaluation']['goal_changes'] == []


def test_reevaluating_one_skill_keeps_the_pending_goal_changes():
    sources, model = Sources(), Recorder()
    sources.goal['target_revision'] = 1
    sources.source['declarations'] = [_declaration('d1', 'Excel', 'Monthly sales workbooks.')];sources.source['declarations_version'] = 1
    client, _ = evaluated(sources, model)
    sources.goal['version'] += 1;sources.goal['skills'] = [*sources.goal['skills'], skill('req9', 'SQL')]
    sources.source['declarations'][0]['description'] = 'Monthly sales workbooks with pivot tables.';sources.source['declarations_version'] = 2
    response = client.post(PATH + '/skills/reevaluate', json={'name': 'Excel'}, headers=H)
    assert response.status_code == 200, response.text
    current = client.get(PATH + '/current', headers=H).json()
    assert current['evaluation']['freshness'] == 'current'
    assert current['evaluation']['goal_changes'] == [{'ref': 'job:req9', 'name': 'SQL', 'change': 'added'}]
    assert current['result']['inputs']['goal_version'] == 1 and current['result']['inputs']['declarations_version'] == 2


def test_research_only_skill_version_change_can_be_refreshed_with_saved_expectation():
    sources = Sources()
    sources.goal.update(target_revision=1, skills=[skill('req1', 'Python')])
    model = Comparer()
    client, saved = evaluated(sources, model)
    expectation = {'depth': 'Test failing API requests.', 'examples': [{'name': 'pytest parametrization'}, {'name': 'HTTP test client'}],
                   'research_id': '000000000000000000000001', 'written_at': '2030-01-01T00:00:00Z'}
    sources.goal['skills'][0].update(version=2, expectation=expectation)
    context = client.get(PATH + '/context', headers=H).json()
    assert context['input_hash'] != saved['result']['input_hash']
    assert context['evaluation']['goal_changes'] == [{'ref': 'job:req1', 'name': 'Python', 'change': 'edited'}]
    result = client.post(PATH + '/requirements/refresh', headers=H, json={'expected_version': saved['version']})
    assert result.status_code == 200, result.text
    current = client.get(PATH + '/current', headers=H).json()
    assert current['result']['job_skill_gaps'][0]['expectation']['depth'] == expectation['depth']
    assert current['evaluation']['goal_changes'] == []


def test_recalibrated_target_without_a_goal_edit_refreshes_only_the_affected_requirement():
    sources = Sources()
    sources.goal.update(target_revision=1, skills=[{**skill('req1','Python'),'competence_target':{'level':5}},skill('req2','Excel')])
    model = Comparer()
    client, saved = evaluated(sources, model)
    sources.goal['skills'][0]['competence_target'] = {'level':7}
    changes = [{'ref':'job:req1','name':'Python','change':'edited'}]
    current = client.get(PATH + '/current', headers=H).json()
    assert current['evaluation']['goal_changes'] == changes
    refreshed = client.post(PATH + '/requirements/refresh', headers=H, json={'expected_version':saved['version']})
    assert refreshed.json()['refreshed'] == changes
    assert model.compared[-1] == ['job:req1']
    current = client.get(PATH + '/current', headers=H).json()
    assert current['evaluation']['goal_changes'] == []
    assert current['result']['job_skill_gaps'][0]['required_score'] == 7
