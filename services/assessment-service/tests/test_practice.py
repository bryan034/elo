import os
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from elo_shared.competence_scale import NEXT_LEVEL_EXPECTATIONS
from elo_shared.runtime import MemoryStore, digest
from app.main import create_app
from app.practice import SkillPractice
from app.schemas import SkillBatch
from tests.test_assessment import H, OWNER, Interpreter, Sources, finish
from tests.test_skill_profile import Adviser, MemoryChats, _chat, _declaration, _history

PRACTICE = '/internal/v1/assessments/skill-practice'
MESSAGE = 'Explain how Python resolves names across scopes and closures.'


def points(name, value, canonical=None, tasks=1):
    return {'name': name, 'canonical_skill_id': canonical, 'points': value, 'completed_tasks': tasks}


PYTHON = points('Python', 0.35, 'language.python', 2)
EXCEL = points('Excel', 1.25)


class Judge(Adviser):
    level = 5.5

    async def generate(self, schema, instructions, context):
        value = await super().generate(schema, instructions, context)
        if issubclass(schema, SkillBatch):
            for item in value.skills:
                item.competence_score, item.next_step = self.level, MESSAGE
        for outcome in getattr(value, 'outcomes', []):
            outcome.demonstrated_level = self.level
        return value


def evaluated(sources=None, model=None):
    client = TestClient(create_app(MemoryStore(), sources or Sources(), model or Judge(), MemoryChats()))
    client.__enter__()
    client.post('/api/v1/assessments', json={'expected_version': 0, 'mutation_id': str(uuid4()), 'allow_partial': True}, headers=H)
    assert finish(client)['operation']['status'] == 'succeeded'
    return client


def save(client, skills, expected=None):
    return client.post(PRACTICE, json={'expected_digest': expected, 'skills': skills}, headers=H)


def read(client, path):
    response = client.get('/api/v1/assessments' + path, headers=H)
    assert response.status_code == 200, response.text
    return response.json()


def test_the_set_is_replaced_only_from_the_digest_it_was_read_at():
    with TestClient(create_app(MemoryStore(), Sources(), Interpreter())) as client:
        assert read(client, '/context')['practice_digest'] is None
        first = save(client, [PYTHON, EXCEL])
        assert first.status_code == 200 and first.json() == {'digest': digest([EXCEL, PYTHON])}
        assert read(client, '/context')['practice_digest'] == first.json()['digest']
        stale = save(client, [PYTHON])
        assert stale.status_code == 409 and stale.json()['code'] == 'practice_changed'
        assert save(client, [EXCEL, PYTHON]).json() == first.json()
        second = save(client, [PYTHON], first.json()['digest'])
        assert second.json() == {'digest': digest([PYTHON])}
        assert save(client, [], second.json()['digest']).json() == {'digest': None}
        assert read(client, '/context')['practice_digest'] is None
        assert save(client, []).json() == {'digest': None}


@pytest.mark.parametrize('body', [
    {'skills': [PYTHON]}, {'expected_digest': None, 'skills': [{**PYTHON, 'points': True}]}, {'expected_digest': None, 'skills': [{**PYTHON, 'points': 0}]},
    {'expected_digest': None, 'skills': [{**PYTHON, 'points': 1000.5}]}, {'expected_digest': None, 'skills': [{**PYTHON, 'completed_tasks': 0}]},
    {'expected_digest': None, 'skills': [EXCEL, {**EXCEL, 'name': ' excel '}]}, {'expected_digest': None, 'skills': [points(f'Skill {i}', 1) for i in range(301)]}])
def test_malformed_sets_are_rejected(body):
    with TestClient(create_app(MemoryStore(), Sources(), Interpreter())) as client:
        assert client.post(PRACTICE, json=body, headers=H).status_code == 422
        assert client.post(PRACTICE, json={'expected_digest': None, 'skills': []}).status_code == 401
        assert read(client, '/context')['practice_digest'] is None


def test_points_are_private_to_their_owner():
    sources = Sources()
    with TestClient(create_app(MemoryStore(), sources, Interpreter())) as client:
        save(client, [PYTHON])
        sources.owner = '22222222-2222-4222-8222-222222222222'
        assert read(client, '/context')['practice_digest'] is None


def test_points_raise_the_level_on_every_read_without_touching_the_saved_result_or_its_freshness():
    client = evaluated()
    before = read(client, '/current')
    identifier = before['result']['id']
    [skill], [outcome] = before['result']['skill_profile']['skills'], before['result']['job_skill_gaps']
    assert (skill['competence_score'], skill['assessed_score'], skill['practice_points']) == (5.5, 5.5, 0)
    assert skill['next_step'] == outcome['next_step'] == {'level': 6, 'message': MESSAGE}
    save(client, [PYTHON])
    after = read(client, '/current')
    assert after['version'] == before['version'] and after['stale'] is False and after['evaluation'] == before['evaluation']
    for result in (after['result'], read(client, '/operation')['result'], read(client, '/dashboard-source')['result']):
        [skill], [outcome] = result['skill_profile']['skills'], result['job_skill_gaps']
        assert (skill['competence_score'], skill['assessed_score'], skill['practice_points']) == (5.85, 5.5, 0.35)
        assert skill['next_step'] == {'level': 6, 'message': MESSAGE}
        assert (outcome['demonstrated_score'], outcome['assessed_score'], outcome['practice_points']) == (5.85, 5.5, 0.35)
        assert outcome['competence_score'] == 10 and outcome['score_status'] == 'estimated'
        assert outcome['profile_skills'][0]['competence_score'] == 5.85
        assert outcome['next_step'] == {'level': 6, 'message': MESSAGE}
    history = read(client, '/' + identifier)
    assert history['skill_profile']['skills'][0]['competence_score'] == history['job_skill_gaps'][0]['demonstrated_score'] == 5.5
    assert history['skill_profile']['skills'][0]['next_step'] == {'level': 6, 'message': MESSAGE}


def test_the_message_changes_once_points_pass_the_level_it_was_written_for_and_stops_at_ten():
    client = evaluated()
    first = save(client, [{**PYTHON, 'points': 0.5}]).json()['digest']
    [skill] = read(client, '/current')['result']['skill_profile']['skills']
    assert skill['competence_score'] == 6 and skill['next_step'] == {'level': 7, 'message': NEXT_LEVEL_EXPECTATIONS[7]}
    save(client, [{**PYTHON, 'points': 40}], first)
    [skill] = read(client, '/current')['result']['skill_profile']['skills']
    assert skill['competence_score'] == 10 and skill['next_step'] is None


def test_a_level_the_backend_changed_does_not_keep_the_models_message():
    class High(Judge):
        level = 8.5
    [skill] = read(evaluated(model=High()), '/current')['result']['skill_profile']['skills']
    assert skill['competence_score'] == 6 and skill['next_step'] == {'level': 7, 'message': NEXT_LEVEL_EXPECTATIONS[7]}


def test_an_unrated_goal_skill_gains_a_level_from_its_own_points():
    class Unproven(Judge):
        async def generate(self, schema, instructions, context):
            value = await super().generate(schema, instructions, context)
            for outcome in getattr(value, 'outcomes', []):
                if outcome.requirement_ref == 'job:req2':
                    outcome.components[0].status, outcome.components[0].evidence_refs, outcome.mapping_method = 'uncertain', [], 'unresolved'
            return value
    sources = Sources()
    sources.goal['skills'].append({'item_id': 'req2', 'name': 'Kubernetes', 'category': 'Technical', 'priority': 'preferred',
                                   'origin': 'employer', 'evidence': 'Kubernetes preferred', 'group_operator': 'all'})
    client = evaluated(sources, Unproven())
    kubernetes = read(client, '/current')['result']['job_skill_gaps'][1]
    assert kubernetes['competence_score'] is None and kubernetes['next_step'] is None and kubernetes['assessed_score'] is None
    save(client, [points('Kubernetes', 1.5, kubernetes['canonical_skill_id'], 3)])
    kubernetes = read(client, '/current')['result']['job_skill_gaps'][1]
    assert (kubernetes['demonstrated_score'], kubernetes['assessed_score'], kubernetes['competence_score']) == (2.5, None, 5)
    assert kubernetes['score_status'] == 'estimated' and kubernetes['match_status'] == 'uncertain'
    assert kubernetes['next_step'] == {'level': 3, 'message': NEXT_LEVEL_EXPECTATIONS[3]}
    level = next(skill for skill in read(client, '/context')['skill_levels'] if skill['name'] == 'Kubernetes')
    assert (level['level'], level['assessed_level'], level['practice_points'], level['target']) == (2.5, None, 1.5, 5)


def test_a_goal_skill_without_its_own_points_takes_those_of_its_strongest_linked_skill():
    sources = Sources()
    sources.goal['skills'][0] = {**sources.goal['skills'][0], 'name': 'Backend scripting'}

    class Semantic(Judge):
        async def generate(self, schema, instructions, context):
            value = await super().generate(schema, instructions, context)
            for outcome in getattr(value, 'outcomes', []):
                outcome.mapping_method = 'semantic'
            return value
    client = evaluated(sources, Semantic())
    save(client, [PYTHON])
    [outcome] = read(client, '/current')['result']['job_skill_gaps']
    assert (outcome['demonstrated_score'], outcome['practice_points']) == (5.85, 0.35)
    assert outcome['next_step'] == {'level': 6, 'message': MESSAGE}


def test_context_lists_profile_then_goal_then_practised_skills_with_live_levels():
    sources = Sources()
    claim = sources.source['items'][0]['skill_claims'][0]
    claim['skill_level'] = {'level': 4.5, 'status': 'rated', 'rationale': 'Explained.', 'source': 'review', 'evidence': []}
    sources.source['items'][0]['skill_claims'].append({**claim, 'name': 'SQL', 'skill_level': None})
    sources.goal['skills'].append({'item_id': 'req2', 'name': 'Kubernetes', 'category': 'Technical', 'priority': 'preferred', 'origin': 'employer',
                                   'evidence': 'Kubernetes preferred', 'group_operator': 'all', 'competence_target': {'level': 7}})
    with TestClient(create_app(MemoryStore(), sources, Judge(), MemoryChats())) as client:
        save(client, [EXCEL, PYTHON])
        context = read(client, '/context')
        assert [(s['name'], s['level'], s['assessed_level'], s['practice_points'], s['target']) for s in context['skill_levels']] == [
            ('Python', 4.85, 4.5, 0.35, 5), ('SQL', None, None, 0, None), ('Kubernetes', None, None, 0, 7), ('Excel', 2.25, None, 1.25, None)]
        assert context['skill_levels'][0]['next_step'] == {'level': 5, 'message': NEXT_LEVEL_EXPECTATIONS[5]}
        assert context['skill_levels'][1]['next_step'] is None


def test_context_reports_the_current_evaluations_level_and_falls_back_when_it_is_outdated():
    sources = Sources()
    client = evaluated(sources)
    [python] = read(client, '/context')['skill_levels']
    assert (python['level'], python['next_step'], python['target']) == (5.5, {'level': 6, 'message': MESSAGE}, 5)
    sources.goal.update(version=2, target_revision=2)
    [python] = read(client, '/context')['skill_levels']
    assert python['level'] is None and python['next_step'] is None


def test_context_leaves_practice_unknown_until_the_inputs_are_ready():
    class NoGoal(Sources):
        async def read(self, service, path, token, params=None):
            return {'ready': False, 'reason': 'Set a Career goal first.'} if service == 'career' else await super().read(service, path, token, params)
    with TestClient(create_app(MemoryStore(), NoGoal(), Interpreter())) as client:
        save(client, [PYTHON])
        context = read(client, '/context')
    assert context['practice_digest'] is None and context['skill_levels'] is None


@pytest.mark.parametrize('level', [7.5, 3.5])
def test_an_explanation_in_a_declaration_moves_a_reviewed_level_up_or_down_and_keeps_practice(level):
    class Reviewed(Sources):
        async def read(self, service, path, token, params=None):
            value = await super().read(service, path, token, params)
            return {**value, 'effective_version': 1, 'profile_reviewed_effective_version': 1} if path == '/api/v1/cv/cv1' else value
    sources, model = Reviewed(), Judge()
    sources.source['items'][0]['skill_claims'][0]['skill_level'] = {'level': 5.2, 'status': 'rated', 'rationale': 'Explained.', 'source': 'review', 'evidence': []}
    client = evaluated(sources, model)
    save(client, [PYTHON])
    [skill] = read(client, '/current')['result']['skill_profile']['skills']
    assert (skill['competence_score'], skill['assessed_score']) == (5.55, 5.2)
    sources.source['declarations'] = [_declaration('d1', 'Python', 'Closures capture variables, not values, so a loop variable is shared.')]
    sources.source['declarations_version'] = 1
    model.level = level
    judged = client.post('/api/v1/assessments/skills/reevaluate', json={'name': 'Python'}, headers=H)
    assert judged.status_code == 200, judged.text
    skill = judged.json()['skill']
    assert (skill['competence_score'], skill['assessed_score'], skill['practice_points']) == (level + 0.35, level, 0.35)
    assert skill['explanation'] == 'Used independently in a project.'
    assert skill['next_step']['message'] == MESSAGE
    assert read(client, '/current')['result']['skill_profile']['skills'] == [skill]
    assert _history(client, 'Python')[-1][3] == {'before': 5.55, 'after': level + 0.35}


def test_the_skills_helper_reads_practised_levels_and_the_next_step():
    model = Judge()
    client = evaluated(model=model)
    save(client, [PYTHON])
    assert _chat(client, 'Python', 'How do I improve?').status_code == 200
    judgement = model.chats[0]['judgement']
    assert (judgement['competence_score'], judgement['practice_points']) == (5.85, 0.35)
    assert judgement['next_step'] == {'level': 6, 'message': MESSAGE}


def test_results_saved_before_next_steps_and_points_stay_readable():
    store = MemoryStore()
    with TestClient(create_app(store, Sources(), Judge(), MemoryChats())) as client:
        client.post('/api/v1/assessments', json={'expected_version': 0, 'mutation_id': str(uuid4()), 'allow_partial': True}, headers=H)
        finish(client)
        row = store.load(OWNER)
        del row['result']['skill_profile']['skills'][0]['next_step_message']
        store.cas(OWNER, row['version'], row)
        [skill] = read(client, '/current')['result']['skill_profile']['skills']
        assert skill['next_step'] == {'level': 6, 'message': NEXT_LEVEL_EXPECTATIONS[6]}
        row = store.load(OWNER)
        del row['result']['skill_profile']
        store.cas(OWNER, row['version'], row)
        assert read(client, '/current')['result']['skill_profile'] is None


def test_old_zero_grade_remains_readable_and_practice_starts_at_the_bottom():
    store = MemoryStore()
    with TestClient(create_app(store, Sources(), Judge(), MemoryChats())) as client:
        client.post('/api/v1/assessments', json={'expected_version': 0, 'mutation_id': str(uuid4()), 'allow_partial': True}, headers=H)
        assert finish(client)['operation']['status'] == 'succeeded'
        row = store.load(OWNER)
        row['result']['skill_profile']['skills'][0].update(competence_score=0, next_step_message=None)
        store.cas(OWNER, row['version'], row)
        [skill] = read(client, '/current')['result']['skill_profile']['skills']
        assert skill['competence_score'] == 0 and skill['next_step'] is None
        assert save(client, [PYTHON]).status_code == 200
        [skill] = read(client, '/current')['result']['skill_profile']['skills']
        assert skill['competence_score'] == 1.35 and skill['assessed_score'] == 0
        assert skill['next_step'] == {'level': 2, 'message': NEXT_LEVEL_EXPECTATIONS[2]}


@pytest.mark.skipif(not os.getenv('MONGODB_TEST_URI'), reason='Set MONGODB_TEST_URI to a disposable MongoDB.')
def test_the_stored_set_is_compared_and_swapped_in_mongodb():
    from pymongo import MongoClient
    from elo_shared.runtime import Problem
    with MongoClient(os.environ['MONGODB_TEST_URI']) as client:
        name = 'elo_assessment_test_' + uuid4().hex
        try:
            practice = SkillPractice(client[name])
            assert practice.read(OWNER)['digest'] is None
            first = practice.replace(OWNER, None, [PYTHON])
            for expected in (None, 'f' * 64):
                with pytest.raises(Problem) as error:
                    practice.replace(OWNER, expected, [EXCEL])
                assert error.value.code == 'practice_changed'
            assert practice.replace(OWNER, None, [PYTHON]) == first
            second = practice.replace(OWNER, first, [EXCEL])
            assert practice.read(OWNER)['skills'] == [EXCEL] and practice.read(OWNER)['digest'] == second
            assert practice.replace(OWNER, second, []) is None
            assert practice.replace(OWNER, None, [PYTHON]) == first
            assert practice.read('someone-else')['digest'] is None
        finally:
            client.drop_database(name)
