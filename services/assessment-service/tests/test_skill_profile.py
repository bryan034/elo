"""Per-skill category, relevance and competence judged by the model from reviewed evidence (synthetic data)."""
import asyncio
import time
from types import SimpleNamespace as NS
from uuid import uuid4
import httpx
import pytest
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore, Problem
from app.chats import KEPT_TURNS, MODEL_TURNS
from app.domain import OutputProblem
from app.main import create_app
from app.schemas import SkillBatch, SkillChatOutput
from app.skills import profile_skills, validate_skill_batch, evaluate_skills
from tests.test_assessment import H, OWNER, Interpreter, Sources, finish

EVIDENCE = {
    'cv:item1': {'kind': 'project', 'name': 'Synthetic project', 'text': 'Built an API.'},
    'cv:item1:claim:0': {'kind': 'skill', 'name': 'Python', 'text': 'I wrote the API myself.', 'attribution': 'personal',
                         'application_level': 'independent_application', 'reviewed': True, 'canonical_skill_id': 'language.python'},
    'cv:item1:claim:1': {'kind': 'skill', 'name': 'Docker', 'text': 'A teammate set up Docker.', 'attribution': 'team'},
    'declaration:d1': {'kind': 'user_declaration', 'name': 'python', 'text': 'I use Python daily.', 'attribution': 'personal',
                       'canonical_skill_id': 'language.python'},
}


def judgement(key, **values):
    return {'skill_key': key, 'category': 'Technical coding', 'relevance': 'high', 'competence_score': None,
            'required_score': 7, 'explanation': 'Synthetic explanation.', **values}


def test_profile_skills_merge_sources_by_registry_identity_and_name_where_they_were_used():
    skills = profile_skills(EVIDENCE)
    assert [skill['name'] for skill in skills] == ['Python', 'Docker']
    python = skills[0]
    assert [source['ref'] for source in python['sources']] == ['cv:item1:claim:0', 'declaration:d1']
    assert python['sources'][0]['used_in'] == 'Synthetic project' and python['sources'][1]['used_in'] == 'Added by you'
    assert python['sources'][0]['application_level'] == 'independent_application'


@pytest.mark.parametrize('values,message', [
    ({'competence_score': 5, 'evidence_refs': ['cv:item1:claim:1']}, 'personal'),
    ({'competence_score': 5, 'evidence_refs': ['cv:item1:claim:0']}, 'not among its own sources'),
    ({'requirement_refs': ['job:invented']}, 'not in goal.requirements'),
])
def test_judgements_cannot_score_team_work_or_cite_other_evidence(values, message):
    skills = profile_skills(EVIDENCE)
    output = SkillBatch(skills=[judgement('s1'), judgement('s2', **values)])
    with pytest.raises(OutputProblem) as error:
        validate_skill_batch(output, skills, {'job:req1'}, EVIDENCE)
    assert message in error.value.feedback


def test_completed_assessment_publishes_the_skill_profile():
    model = Interpreter()
    with TestClient(create_app(MemoryStore(), Sources(), model)) as client:
        client.post('/api/v1/assessments', json={'expected_version': 0, 'mutation_id': str(uuid4()), 'allow_partial': True}, headers=H)
        state = finish(client)
    profile = state['result']['skill_profile']
    assert profile['status'] == 'evaluated' and profile['rubric_version'] == 'evidence-role-v6'
    [skill]=profile['skills']
    assert skill['name']=='Python' and skill['canonical_skill_id']=='language.python'
    assert skill['competence_score']==6 and skill['required_score']==5
    assert skill['evidence_refs']==['cv:item1:claim:0'] and skill['requirement_refs']==['job:req1']
    assert skill['explanation']=='Used independently in a project.'
    assert model.calls == 1 and model.skill_calls == 1


def _declaration(identifier, name, text):
    return {'id': identifier, 'name': name, 'description': text, 'contributions': []}


class Recorder(Interpreter):
    """Remembers which skills each per-skill judgement was given."""
    def __init__(self, sources=None):
        super().__init__(sources);self.sent = []
    async def generate(self, schema, instructions, context):
        if issubclass(schema, SkillBatch):
            self.sent.append([skill['name'] for skill in context['skills']])
        return await super().generate(schema, instructions, context)


class MemoryChats:
    """Saved Skills Helper conversations kept in memory, newest turns only."""
    def __init__(self):
        self.rows = {}
    def turns(self, owner, key):
        return [dict(turn) for turn in self.rows.get((owner, key), [])]
    def append(self, owner, key, name, *turns):
        self.rows[(owner, key)] = (self.rows.get((owner, key), []) + list(turns))[-KEPT_TURNS:]


def _evaluated(sources, model, chats=None):
    sources.source['declarations'] = [_declaration('d1', 'Excel', 'Monthly sales workbooks.')]
    sources.source['declarations_version'] = 1
    client = TestClient(create_app(MemoryStore(), sources, model, chats or MemoryChats()));client.__enter__()
    client.post('/api/v1/assessments', json={'expected_version': 0, 'mutation_id': str(uuid4()), 'allow_partial': True}, headers=H)
    assert finish(client)['operation']['status'] == 'succeeded'
    return client


def test_reevaluating_one_skill_updates_the_weighted_goal_score_without_judging_other_skills():
    class RevisedScore(Recorder):
        async def generate(self, schema, instructions, context):
            output = await super().generate(schema, instructions, context)
            if issubclass(schema, SkillBatch):
                by_key = {skill['key']: skill['name'] for skill in context['skills']}
                for item in output.skills:
                    item.competence_score = (5 if len(self.sent) == 1 else 2) if by_key[item.skill_key] == 'Python' else 3
            else:
                for outcome in output.outcomes:
                    if outcome.requirement_ref == 'job:scripting':
                        outcome.mapping_method = 'semantic'
            return output

    sources, model = Sources(), RevisedScore()
    sources.goal['skills'].append({**sources.goal['skills'][0], 'item_id': 'scripting', 'name': 'Scripting',
                                    'learning_items': [{'name': 'Python'}]})
    client = _evaluated(sources, model)
    before = client.get('/api/v1/assessments/current', headers=H).json()
    assert sorted(model.sent[0]) == ['Excel', 'Python']
    excel = next(skill for skill in before['result']['skill_profile']['skills'] if skill['name'] == 'Excel')
    sources.source['declarations'].append(_declaration('d2', 'Python', 'Built a scraper on my own at a hackathon.'))
    sources.source['declarations_version'] = 2
    response = client.post('/api/v1/assessments/skills/reevaluate', json={'name': 'Python'}, headers=H)
    assert response.status_code == 200, response.text
    assert model.sent[-1] == ['Python'] and len(model.sent) == 2
    after = client.get('/api/v1/assessments/current', headers=H).json()
    assert after['stale'] is False and after['evaluation']['freshness'] == 'current'
    skills = {skill['name']: skill for skill in after['result']['skill_profile']['skills']}
    assert skills['Excel'] == excel and skills['Python'] == response.json()['skill']
    [before_goal, before_scripting], [after_goal, after_scripting] = before['result']['job_skill_gaps'], after['result']['job_skill_gaps']
    assert before_goal['demonstrated_score'] == 4.33 and after_goal['demonstrated_score'] == 2.33
    assert after_goal['competence_score'] == 4.6 and after_goal['required_score'] == before_goal['required_score'] == 5
    assert before_scripting['demonstrated_score'] == 5 and after_scripting['demonstrated_score'] == 2
    assert after_goal['components'] == before_goal['components']
    assert {skill['name']: skill['competence_score'] for skill in after_goal['profile_skills']} == {'Excel': 3, 'Python': 2}
    assert after['result']['id'] == before['result']['id']
    history = client.get('/api/v1/assessments/' + before['result']['id'], headers=H).json()
    assert history['input_hash'] == before['result']['input_hash']
    assert history['job_skill_gaps'][0]['demonstrated_score'] == before_goal['demonstrated_score']


class Adviser(Recorder):
    """Answers the Skills Helper and remembers what each chat sent."""
    def __init__(self, evidence=None):
        super().__init__();self.chats = [];self.evidence = evidence
    async def generate(self, schema, instructions, context):
        if schema is SkillChatOutput:
            self.chats.append(context)
            return SkillChatOutput(reply='Synthetic reply.', evidence=self.evidence)
        return await super().generate(schema, instructions, context)


def _chat(client, name, message):
    return client.post('/api/v1/assessments/skills/chat', json={'name': name, 'message': message}, headers=H)


def _history(client, name):
    response = client.get('/api/v1/assessments/skills/chat', params={'name': name}, headers=H)
    assert response.status_code == 200, response.text
    return [(turn['role'], turn['text'], turn['evidence'], turn['level']) for turn in response.json()['turns']]


def test_each_skill_keeps_its_own_conversation_and_the_model_reads_the_saved_turns():
    sources, model = Sources(), Adviser()
    client = _evaluated(sources, model)
    assert _history(client, 'Python') == []
    assert _chat(client, 'Python', 'Why only this level?').status_code == 200
    model.evidence = 'I built a scraper on my own at a hackathon.'
    assert _chat(client, 'python', 'I built a scraper on my own at a hackathon.').status_code == 200
    model.evidence = None
    assert _chat(client, 'Excel', 'What would raise this?').status_code == 200
    assert _history(client, 'Python') == [
        ('person', 'Why only this level?', None, None), ('elo', 'Synthetic reply.', None, None),
        ('person', 'I built a scraper on my own at a hackathon.', None, None),
        ('elo', 'Synthetic reply.', 'I built a scraper on my own at a hackathon.', None)]
    assert _history(client, 'Excel') == [('person', 'What would raise this?', None, None), ('elo', 'Synthetic reply.', None, None)]
    assert model.chats[1]['conversation'] == [{'role': 'person', 'text': 'Why only this level?'}, {'role': 'elo', 'text': 'Synthetic reply.'},
                                              {'role': 'person', 'text': 'I built a scraper on my own at a hackathon.'}]
    assert model.chats[2]['conversation'] == [{'role': 'person', 'text': 'What would raise this?'}]

    assert _chat(client, 'Python', 'Anything else?').status_code == 200
    turn = model.chats[3]['conversation'][3]
    assert 'Proposed evidence: I built a scraper on my own at a hackathon.' in turn['text']
    assert 'Profile save unconfirmed' in turn['text'] and 'Saved to' not in turn['text']


def test_chat_reconciles_each_proposed_target_against_current_profile():
    class Current(Sources):
        async def read(self, service, path, token, params=None):
            if path == '/api/v1/profile/capabilities':
                return {'declarations': self.source['declarations'], 'version': self.source['declarations_version']}
            return await super().read(service, path, token, params)

    sources, model = Current(), Adviser('Built a typed API.')
    client = _evaluated(sources, model)
    path = '/api/v1/assessments/skills/chat'
    answer = client.post(path, headers=H, json={'name': 'Python', 'message': 'Built a typed API.',
                         'target_names': ['APIs', 'Types']}).json()
    targets = answer['evidence_targets']
    assert len({item['mutation_id'] for item in targets}) == 2 and not any(t['confirmed'] for t in targets)
    sources.source['declarations'].append(_declaration('api', 'APIs', model.evidence))
    saved = client.get(path, headers=H, params={'name': 'Python'}).json()['turns'][-1]
    assert saved['evidence_targets'] == [{**targets[0], 'confirmed': True}, targets[1]]
    model.evidence = None
    assert _chat(client, 'Python', 'What next?').status_code == 200
    text = model.chats[-1]['conversation'][1]['text']
    assert 'Confirmed in Skills Profile for: APIs' in text and 'Types' not in text
    assert 'Profile save unconfirmed' in text


def _add_python(sources):
    sources.source['declarations'].append(_declaration('d2', 'Python', 'Built a scraper on my own at a hackathon.'))
    sources.source['declarations_version'] = 2


GROUP = [{'name': 'Functions'}, {'name': 'Pydantic'}]


def _grouped(model):
    sources = Sources()
    sources.goal['skills'][0]['sub_skills'] = [
        {'item_id': 'functions', 'name': 'Functions', 'canonical_skill_id': None, 'importance': 'essential'},
        {'item_id': 'pydantic', 'name': 'Pydantic', 'canonical_skill_id': None, 'importance': 'important'}]
    sources.source['declarations'] = [_declaration('d1', 'Functions', 'I write pure functions.'), _declaration('d2', 'Pydantic', 'I model data.')]
    sources.source['declarations_version'] = 1
    client = TestClient(create_app(MemoryStore(), sources, model, MemoryChats()));client.__enter__()
    client.post('/api/v1/assessments', json={'expected_version': 0, 'mutation_id': str(uuid4()), 'allow_partial': True}, headers=H)
    assert finish(client)['operation']['status'] == 'succeeded'
    return sources, client


def _reevaluate_group(client, sub_skills=GROUP):
    return client.post('/api/v1/assessments/skills/reevaluate-group', json={'name': 'Python', 'sub_skills': sub_skills}, headers=H)


def _add_group_evidence(sources):
    sources.source['declarations'] += [_declaration('d3', 'Functions', 'Closures and decorators.'), _declaration('d4', 'Pydantic', 'Validators and settings.')]
    sources.source['declarations_version'] = 2


def test_reevaluating_a_whole_skill_judges_its_sub_skills_in_one_call_and_rolls_up_the_parent():
    class Revised(Recorder):
        async def generate(self, schema, instructions, context):
            output = await super().generate(schema, instructions, context)
            if issubclass(schema, SkillBatch) and len(self.sent) > 1:
                scores = {'Functions': 2, 'Pydantic': 4}
                by_key = {skill['key']: skill['name'] for skill in context['skills']}
                for item in output.skills:
                    item.competence_score = scores[by_key[item.skill_key]]
            return output

    model = Revised()
    sources, client = _grouped(model)
    before = client.get('/api/v1/assessments/current', headers=H).json()['result']['job_skill_gaps'][0]
    _add_group_evidence(sources)
    response = _reevaluate_group(client)
    assert response.status_code == 200, response.text
    assert len(model.sent) == 2 and sorted(model.sent[1]) == ['Functions', 'Pydantic']
    body = response.json()
    assert {skill['name']: skill['competence_score'] for skill in body['sub_skills']} == {'Functions': 2, 'Pydantic': 4}
    after = client.get('/api/v1/assessments/current', headers=H).json()
    outcome = after['result']['job_skill_gaps'][0]
    assert before['demonstrated_score'] != outcome['demonstrated_score']
    assert (body['level_before'], body['level_after'], body['required_score']) == (before['demonstrated_score'], outcome['demonstrated_score'], outcome['required_score'])
    assert body['version'] == after['version'] and after['evaluation']['freshness'] == 'current'
    assert 'skill_refresh' not in client.app.state.store.load(OWNER)
