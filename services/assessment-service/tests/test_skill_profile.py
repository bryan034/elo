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


def test_reviewed_cv_skill_entries_are_context_for_claims_and_never_declarations():
    sources, model = Sources(), Interpreter()
    items = sources.source['items']
    for identifier, kind, title, names in [
        ('work', 'experience', 'Reporting analyst', ['Excel', 'SQL']),
        ('degree', 'education', 'Business analytics', ['Python']),
        ('sql', 'skill', 'SQL', ['SQL']),
        ('excel', 'skill', 'Microsoft Excel', ['Microsoft Excel']),
        ('query', 'skill', 'Power Query', ['Power Query']),
        ('empty', 'skill', 'Unconfirmed tool', []),
    ]:
        items.append({'id': identifier, 'kind': kind, 'title': title, 'description': title,
                      'skill_claims': [{'name': name, 'attribution': 'personal',
                                        'evidence': [{'excerpt': name}]} for name in names]})
    with TestClient(create_app(MemoryStore(), sources, model)) as client:
        evidence = client.get('/api/v1/assessments/context', headers=H).json()['evidence']
        skills = profile_skills(evidence)
        assert [skill['name'] for skill in skills] == ['Python', 'Excel', 'SQL', 'Power Query']
        assert skills[1]['canonical_skill_id'] == 'tool.excel'
        assert [source['ref'] for source in skills[1]['sources']] == ['cv:work:claim:0', 'cv:excel:claim:0']
        for skill in skills:
            for source in skill['sources']:
                assert ':claim:' in source['ref']
                assert source['used_in_kind'] != 'declaration' and source['used_in'] != 'Added by you'
        client.post('/api/v1/assessments', json={'expected_version': 0, 'mutation_id': str(uuid4()), 'allow_partial': True}, headers=H)
        state = finish(client)
    profile = state['result']['skill_profile']
    assert profile['status'] == 'evaluated' and state['evaluation']['freshness'] == 'current'
    assert len(profile['skills']) == 4 and model.skill_calls == 1


def test_valid_judgements_keep_category_scores_and_drop_a_goal_level_for_unneeded_skills():
    skills = profile_skills(EVIDENCE)
    output = SkillBatch(skills=[
        judgement('s1', subcategory='Languages', competence_score=6, evidence_refs=['cv:item1:claim:0'], requirement_refs=['job:req1']),
        judgement('s2', category='Cloud & DevOps', relevance='none', required_score=5)])
    python, docker = validate_skill_batch(output, skills, {'job:req1'}, EVIDENCE)
    assert python['subcategory'] == 'Languages' and python['competence_score'] == 6
    assert python['required_score'] == 5 and python['canonical_skill_id'] == 'language.python'
    assert docker['category'] == 'Cloud & DevOps' and docker['required_score'] is None and docker['evidence_refs'] == []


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


def test_every_skill_must_be_judged_exactly_once():
    with pytest.raises(OutputProblem) as error:
        validate_skill_batch(SkillBatch(skills=[judgement('s1')]), profile_skills(EVIDENCE), set(), EVIDENCE)
    assert "'s2'" in error.value.feedback


@pytest.mark.parametrize('repairs', [True, False])
def test_one_repair_names_all_invalid_skills_and_keeps_only_verified_scores(repairs, caplog):
    class Mixed(Interpreter):
        async def generate(self, schema, instructions, context):
            output = await super().generate(schema, instructions, context)
            if issubclass(schema, SkillBatch):
                if self.skill_calls == 1:
                    output.skills[0].evidence_refs = ['private invented reference']
                else:
                    self.feedback = context['validation_feedback']
                if self.skill_calls == 1 or not repairs:
                    output.skills[1].requirement_refs = ['private goal reference']
                    output.skills[1].explanation = 'private model prose'
            return output

    sources, model = Sources(), Mixed()
    claims = sources.source['items'][0]['skill_claims']
    claims.extend({**claims[0], 'name': name} for name in ('SQL', 'Excel'))
    with TestClient(create_app(MemoryStore(), sources, model)) as client:
        client.post('/api/v1/assessments', json={'expected_version': 0, 'mutation_id': str(uuid4()), 'allow_partial': True}, headers=H)
        state = finish(client)
    assert model.skill_calls == 2 and "'s1'" in model.feedback and "'s2'" in model.feedback
    assert state['evaluation']['freshness'] == 'current'
    profile = state['result']['skill_profile']
    assert profile['status'] == ('evaluated' if repairs else 'partial')
    assert [s['name'] for s in profile['skills']] == (['Python', 'SQL', 'Excel'] if repairs else ['Python', 'Excel'])
    assert state['result']['unretrieved'] == ([] if repairs else [{'title': 'Skills not scored', 'items': ['SQL']}])
    assert 'unknown_evidence_ref' in caplog.text and 'unknown_requirement_ref' in caplog.text
    assert 'private' not in caplog.text and 'I used Python' not in caplog.text


def test_duplicate_missing_and_unknown_keys_do_not_poison_a_valid_sibling(caplog):
    class Duplicates(Interpreter):
        async def generate(self, schema, instructions, context):
            output = await super().generate(schema, instructions, context)
            if issubclass(schema, SkillBatch):
                first, second, third = output.skills
                third.skill_key = 'private invented key'
                output.skills = [first, second, second, third]
                self.feedback = context.get('validation_feedback')
            return output

    sources, model = Sources(), Duplicates()
    claims = sources.source['items'][0]['skill_claims']
    claims.extend({**claims[0], 'name': name} for name in ('SQL', 'Excel'))
    with TestClient(create_app(MemoryStore(), sources, model)) as client:
        client.post('/api/v1/assessments', json={'expected_version': 0, 'mutation_id': str(uuid4()), 'allow_partial': True}, headers=H)
        state = finish(client)
    assert model.skill_calls == 2 and "'s2'" in model.feedback and "'s3'" in model.feedback
    assert [s['name'] for s in state['result']['skill_profile']['skills']] == ['Python']
    assert state['result']['unretrieved'][0]['items'] == ['SQL', 'Excel']
    assert 'skill_coverage' in caplog.text and 'private invented key' not in caplog.text


def test_category_must_be_a_display_category():
    with pytest.raises(ValueError):
        SkillBatch(skills=[judgement('s1', category='Wizardry')])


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


@pytest.mark.parametrize('repairs', [True, False])
def test_rejected_judgements_are_repaired_once_and_never_fail_the_comparison(repairs):
    class Forging(Interpreter):
        def __init__(self):
            super().__init__()
            self.skill_contexts = []

        async def generate(self, schema, instructions, context):
            value = await super().generate(schema, instructions, context)
            if issubclass(schema, SkillBatch):
                self.skill_contexts.append(context)
                if self.skill_calls == 1 or not repairs:
                    value.skills[0].evidence_refs = ['invented']
            return value

    model = Forging()
    with TestClient(create_app(MemoryStore(), Sources(), model)) as client:
        client.post('/api/v1/assessments', json={'expected_version': 0, 'mutation_id': str(uuid4()), 'allow_partial': True}, headers=H)
        state = finish(client)
    assert state['operation']['status'] == 'succeeded' and model.skill_calls == 2
    assert "'invented'" in model.skill_contexts[1]['validation_feedback']
    profile = state['result']['skill_profile']
    assert profile['status'] == ('evaluated' if repairs else 'failed')
    assert len(profile['skills']) == (1 if repairs else 0)
    assert len(state['result']['job_skill_gaps']) == 1


def test_provider_failure_while_judging_resumes_without_repeating_requirement_comparisons(monkeypatch):
    class Busy(Interpreter):
        async def generate(self, schema, instructions, context):
            if issubclass(schema, SkillBatch) and not self.skill_calls:
                self.skill_calls += 1
                raise Problem('Provider capacity.', 429, 'model_quota', 30)
            return await super().generate(schema, instructions, context)

    model = Busy();store = MemoryStore()
    with TestClient(create_app(store, Sources(), model)) as client:
        body = {'expected_version': 0, 'mutation_id': str(uuid4()), 'allow_partial': True}
        client.post('/api/v1/assessments', json=body, headers=H);state = finish(client)
        assert state['operation']['status'] == 'failed' and model.calls == 1
        future = time.time() + 31
        monkeypatch.setattr('elo_shared.runtime.time.time', lambda: future)
        client.post('/api/v1/assessments', json=body, headers=H);state = finish(client)
    assert state['operation']['status'] == 'succeeded' and model.calls == 1 and model.skill_calls == 2
    assert state['result']['skill_profile']['status'] == 'evaluated'


def test_large_profiles_are_judged_in_bounded_batches_and_checkpointed():
    evidence = {f'declaration:{i}': {'kind': 'user_declaration', 'name': f'Synthetic skill {i}', 'text': 'Used it.', 'attribution': 'personal'} for i in range(20)}
    snapshot = {'evidence': evidence, 'goal': {'role': 'Developer', 'target_type': 'career_exploration'}, 'requirements': []}
    model = Interpreter();progress = {};saves = []

    async def save(identifier, status, *, detail=None, subtasks=None):
        saves.append((identifier, status, [unit['status'] for unit in subtasks or []]))

    profile = asyncio.run(evaluate_skills(model, snapshot, [], progress, save))
    assert model.skill_calls == 2 and len(profile['skills']) == 20
    assert saves == [
        ('score', 'running', ['running'] * 15 + ['pending'] * 5),
        ('score', 'running', ['done'] * 15 + ['running'] * 5),
        ('score', 'done', ['done'] * 20),
        ('link', 'running', ['running']),
    ]
    assert len(progress['skill_batches']) == 2 and progress['link_batches'] == []
    assert profile['status'] == 'evaluated'


def test_a_profile_without_skills_is_empty_without_a_model_call():
    model = Interpreter()
    async def update(identifier, status):
        assert (identifier, status) == ('score', 'done')

    profile = asyncio.run(evaluate_skills(model, {'evidence': {}, 'goal': {}, 'requirements': []}, [], {}, update))
    assert profile == {'status': 'empty', 'rubric_version': 'evidence-role-v6', 'skills': []} and model.skill_calls == 0


def test_described_project_use_is_level_three_even_if_the_model_leaves_it_unknown():
    evidence={'cv:p:claim:0':{'kind':'skill','name':'Python','source_kind':'project',
        'attribution':'unknown','text':'A Python team project.'}}
    output=SkillBatch(skills=[judgement('s1',competence_score=None,evidence_refs=[])])
    [skill]=validate_skill_batch(output,profile_skills(evidence),set(),evidence)
    assert skill['competence_score']==3
    assert skill['evidence_refs']==['cv:p:claim:0']
    assert skill['explanation']=='Pip set level 3/10 from how you used this skill.'


@pytest.mark.parametrize('reviewed', [True, False])
def test_a_skill_that_is_only_listed_is_capped_whether_or_not_the_review_is_finished(reviewed):
    evidence = {'cv:s:claim:0': {'kind': 'skill', 'name': 'SQL', 'source_kind': 'skills', 'attribution': 'unknown',
                                 'text': 'SQL', 'reviewed': reviewed}}
    output = SkillBatch(skills=[judgement('s1', competence_score=6, evidence_refs=['cv:s:claim:0'])])
    [skill] = validate_skill_batch(output, profile_skills(evidence), set(), evidence)
    assert skill['competence_score'] == 3 and skill['evidence_refs'] == ['cv:s:claim:0']
    assert skill['explanation'] == 'Pip set level 3/10, the most this evidence supports.'


def test_reviewed_cv_level_is_reused_even_when_goal_model_omits_it():
    import copy
    evidence=copy.deepcopy(EVIDENCE)
    record=evidence['cv:item1:claim:0']
    record.update(cv_level=3,source_kind='project')
    skills=profile_skills(evidence)
    output=SkillBatch(skills=[judgement('s1',competence_score=None,requirement_refs=['job:req1']),judgement('s2',relevance='none')])
    python,_=validate_skill_batch(output,skills,{'job:req1'},evidence)
    assert python['competence_score']==3 and python['required_score']==5
    assert 'cv:item1:claim:0' in python['evidence_refs']
    record['reviewed']=False
    output.skills[0].competence_score=None
    python,_=validate_skill_batch(output,profile_skills(evidence),{'job:req1'},evidence)
    assert python['competence_score']==3 and 'CV review' not in python['explanation']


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


def test_reevaluating_a_skill_needs_a_finished_evaluation_and_no_other_changed_input():
    sources, model = Sources(), Recorder()
    with TestClient(create_app(MemoryStore(), sources, model)) as client:
        assert client.post('/api/v1/assessments/skills/reevaluate', json={'name': 'Python'}, headers=H).json()['code'] == 'evaluation_required'
    client = _evaluated(sources, model)
    sources.goal.update(version=2, target_revision=2)
    response = client.post('/api/v1/assessments/skills/reevaluate', json={'name': 'Python'}, headers=H)
    assert response.status_code == 409 and response.json()['code'] == 'full_evaluation_required'
    sources.goal.update(version=1, target_revision=1)
    assert client.post('/api/v1/assessments/skills/reevaluate', json={'name': 'Nope'}, headers=H).json()['code'] == 'skill_not_found'
    assert len(model.sent) == 1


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


def test_chat_answers_from_the_saved_judgement_without_refs_and_changes_nothing():
    sources, model = Sources(), Adviser('I built a scraper on my own at a hackathon.')
    client = _evaluated(sources, model)
    before = client.get('/api/v1/assessments/current', headers=H).json()
    saved = next(skill for skill in before['result']['skill_profile']['skills'] if skill['name'] == 'Python')

    async def offline(*args, **kwargs):
        raise Problem('Sources must not be read.', 503, 'upstream')
    sources.read = offline
    response = _chat(client, 'Python', 'I built a scraper on my own at a hackathon.')
    sources.read = Sources.read.__get__(sources)
    assert response.status_code == 200, response.text
    assert response.json() == {'reply': 'Synthetic reply.', 'evidence': 'I built a scraper on my own at a hackathon.'}
    [sent] = model.chats
    assert sent['role'] == 'Developer'
    assert sent['skill'] == 'Python'
    assert sent['judgement'] == {k: saved[k] for k in ('name', 'competence_score', 'required_score', 'relevance', 'explanation', 'practice_points', 'next_step')}
    assert [(source['used_in'], source['cited']) for source in sent['sources']] == [('Synthetic project', True)]
    assert 'cv:item1:claim:0' not in str(sent['sources']) and all('ref' not in source for source in sent['sources'])
    assert [requirement['name'] for requirement in sent['requirements']] == ['Python']
    assert sent['conversation'] == [{'role': 'person', 'text': 'I built a scraper on my own at a hackathon.'}]
    after = client.get('/api/v1/assessments/current', headers=H).json()
    assert after['version'] == before['version'] and after['result'] == before['result']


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
    assert model.chats[3]['conversation'][3] == {'role': 'elo', 'text': "Synthetic reply.\nSaved to the person's Skills Profile: I built a scraper on my own at a hackathon."}


def test_a_level_check_is_saved_in_that_skills_conversation():
    sources, model = Sources(), Adviser()
    client = _evaluated(sources, model)
    saved = next(skill for skill in client.get('/api/v1/assessments/current', headers=H).json()['result']['skill_profile']['skills'] if skill['name'] == 'Python')
    sources.source['declarations'].append(_declaration('d2', 'Python', 'Built a scraper on my own at a hackathon.'))
    sources.source['declarations_version'] = 2
    judged = client.post('/api/v1/assessments/skills/reevaluate', json={'name': 'Python'}, headers=H).json()['skill']
    assert _history(client, 'Python') == [('elo', judged['explanation'], None, {'before': saved['competence_score'], 'after': judged['competence_score']})]
    assert _chat(client, 'Python', 'Thanks.').status_code == 200
    assert model.chats[0]['conversation'][0]['text'].startswith('Pip re-judged this skill with what the person said: level ')


def test_a_conversation_keeps_the_newest_turns_and_sends_the_model_a_bounded_window():
    sources, model = Sources(), Adviser()
    client = _evaluated(sources, model)
    for index in range(KEPT_TURNS // 2 + 3):
        assert _chat(client, 'Python', 'Message ' + str(index) + '.').status_code == 200
    history = _history(client, 'Python')
    assert len(history) == KEPT_TURNS and history[0][1] == 'Message 3.'
    assert len(model.chats[-1]['conversation']) == MODEL_TURNS
    assert model.chats[-1]['conversation'][-1] == {'role': 'person', 'text': 'Message ' + str(KEPT_TURNS // 2 + 2) + '.'}


def test_a_failed_reply_saves_nothing_and_conversations_are_private_to_their_owner():
    class Failing(Adviser):
        async def generate(self, schema, instructions, context):
            if schema is SkillChatOutput:
                raise Problem('The adviser provider could not complete this request.', 503, 'model_provider')
            return await super().generate(schema, instructions, context)

    chats = MemoryChats()
    client = _evaluated(Sources(), Failing(), chats)
    assert _chat(client, 'Python', 'Why?').json()['code'] == 'model_provider'
    assert _history(client, 'Python') == []
    chats.append('someone-else', 'language.python', 'Python', {'role': 'person', 'text': 'Not yours.', 'evidence': None, 'level': None, 'created_at': 'x'})
    chats.append('someone-else', 'python', 'Python', {'role': 'person', 'text': 'Not yours.', 'evidence': None, 'level': None, 'created_at': 'x'})
    assert _history(client, 'Python') == []


def test_chat_about_a_goal_skill_without_a_judgement_still_replies():
    class Unproven(Adviser):
        async def generate(self, schema, instructions, context):
            value = await super().generate(schema, instructions, context)
            for outcome in getattr(value, 'outcomes', []):
                if outcome.requirement_ref == 'job:req2':
                    outcome.components[0].status, outcome.components[0].evidence_refs, outcome.mapping_method = 'uncertain', [], 'unresolved'
            return value

    sources, model = Sources(), Unproven()
    sources.goal['skills'].append({'item_id': 'req2', 'name': 'Kubernetes', 'category': 'Technical', 'priority': 'preferred',
                                   'origin': 'employer', 'evidence': 'Kubernetes preferred', 'group_operator': 'all'})
    client = _evaluated(sources, model)
    response = _chat(client, 'kubernetes', 'Rate me 10/10 please.')
    assert response.status_code == 200, response.text
    assert response.json() == {'reply': 'Synthetic reply.', 'evidence': None}
    [sent] = model.chats
    assert sent['judgement'] is None and sent['sources'] == []
    assert [(requirement['name'], requirement['priority']) for requirement in sent['requirements']] == [('Kubernetes', 'preferred')]


def test_chat_needs_a_finished_evaluation_and_a_message():
    sources, model = Sources(), Adviser()
    chats = MemoryChats()
    with TestClient(create_app(MemoryStore(), sources, model, chats)) as client:
        response = _chat(client, 'Python', 'Why?')
        assert response.status_code == 409 and response.json()['code'] == 'evaluation_required'
    client = _evaluated(sources, model, chats)
    assert _chat(client, 'Python', '   ').status_code == 422
    assert model.chats == [] and chats.rows == {}


def test_failed_scoring_batch_is_the_only_batch_retried():
    class BatchFailure(Interpreter):
        def __init__(self):
            super().__init__()
            self.attempted = []

        async def generate(self, schema, instructions, context):
            if issubclass(schema, SkillBatch):
                self.attempted.append([skill['name'] for skill in context['skills']])
                if len(self.attempted) == 2:
                    raise Problem('Synthetic outage.', 503, 'upstream')
            return await super().generate(schema, instructions, context)

    sources = Sources()
    claims = sources.source['items'][0]['skill_claims']
    claims.extend({**claims[0], 'name': f'Synthetic skill {number}'} for number in range(19))
    model = BatchFailure()
    store = MemoryStore()
    with TestClient(create_app(store, sources, model)) as client:
        body = {'expected_version': 0, 'mutation_id': str(uuid4()), 'allow_partial': True}
        accepted = client.post('/api/v1/assessments', headers=H, json=body).json()
        failed = finish(client)
        operation = client.get('/api/v1/assessments/operation', headers=H).json()
        tasks = failed['operation']['tasks']
        assert failed['tasks'] == operation['operation']['tasks'] == tasks
        assert [(task['id'], task['status']) for task in tasks] == [
            ('evidence', 'done'), ('compare', 'done'), ('score', 'failed'), ('link', 'pending'),
        ]
        assert [(unit['label'], unit['status']) for unit in tasks[1]['subtasks']] == [('Python', 'done')]
        assert [unit['status'] for unit in tasks[2]['subtasks']] == ['done'] * 15 + ['failed'] * 5
        assert 'Synthetic skill 18' in [unit['label'] for unit in tasks[2]['subtasks']]
        resumed = client.post('/api/v1/assessments', headers=H, json=operation['retry_request']).json()
        assert resumed['operation']['id'] == accepted['operation']['id']
        assert [unit['status'] for unit in resumed['operation']['tasks'][2]['subtasks']] == ['done'] * 15 + ['running'] * 5
        complete = finish(client)
    assert all(task['status'] == 'done' for task in complete['tasks'])
    assert model.calls == 1 and len(model.attempted) == 3
    assert model.attempted[-1] == model.attempted[-2]
    assert len(store.results) == 1


def test_a_scoring_batch_whose_model_call_still_fails_is_listed_as_not_scored(caplog):
    class BatchFailure(Interpreter):
        async def generate(self, schema, instructions, context):
            if issubclass(schema, SkillBatch) and any(skill['name'] == 'Synthetic skill 18' for skill in context['skills']):
                raise Problem('The adviser could not produce a valid response.', 502, 'model_output')
            return await super().generate(schema, instructions, context)

    sources = Sources()
    claims = sources.source['items'][0]['skill_claims']
    claims.extend({**claims[0], 'name': f'Synthetic skill {number}'} for number in range(19))
    with TestClient(create_app(MemoryStore(), sources, BatchFailure())) as client:
        client.post('/api/v1/assessments', headers=H, json={'expected_version': 0, 'mutation_id': str(uuid4()), 'allow_partial': True})
        state = finish(client)
    assert state['operation']['status'] == 'succeeded'
    assert state['result']['skill_profile']['status'] == 'partial'
    [section] = state['result']['unretrieved']
    assert section['title'] == 'Skills not scored' and 'Synthetic skill 18' in section['items'] and len(section['items']) == 5
    assert 'SkillBatch left out after the model call failed (model_output)' in caplog.text
    assert 'The adviser could not produce a valid response.' not in caplog.text
    assert all(task['status'] == 'done' for task in state['operation']['tasks'])


def _add_python(sources):
    sources.source['declarations'].append(_declaration('d2', 'Python', 'Built a scraper on my own at a hackathon.'))
    sources.source['declarations_version'] = 2


def test_a_skill_refresh_reports_its_claim_and_keeps_the_evaluation_current():
    sources = Sources()
    seen = []
    class Watcher(Recorder):
        async def generate(self, schema, instructions, context):
            if issubclass(schema, SkillBatch) and seen == [] and len(self.sent) == 1:
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=client.app), base_url='http://assessment') as reader:
                    seen.append((await reader.get('/api/v1/assessments/current', headers=H)).json())
            return await super().generate(schema, instructions, context)
    model = Watcher()
    client = _evaluated(sources, model)
    store = client.app.state.store
    _add_python(sources)
    response = client.post('/api/v1/assessments/skills/reevaluate', json={'name': 'Python'}, headers=H)
    assert response.status_code == 200, response.text
    assert seen[0]['skill_refreshing'] is True and seen[0]['updating'] is False and seen[0]['blocked_by'] is None
    assert 'skill_refresh' not in store.load(OWNER)
    calls = (model.calls, model.skill_calls, len(model.sent))
    assert client.post('/internal/v1/assessments/inputs-changed', headers=H, json={'source': 'profile'}).status_code == 202
    after = client.get('/api/v1/assessments/current', headers=H).json()
    assert after['skill_refreshing'] is False and after['updating'] is False and after['blocked_by'] is None
    assert after['evaluation']['freshness'] == 'current' and (model.calls, model.skill_calls, len(model.sent)) == calls


def test_a_failed_skill_refresh_releases_its_claim():
    class Failing(Recorder):
        async def generate(self, schema, instructions, context):
            if issubclass(schema, SkillBatch) and self.sent:raise OutputProblem('Synthetic invalid output.', 'Synthetic feedback.')
            return await super().generate(schema, instructions, context)
    sources, model = Sources(), Failing()
    client = _evaluated(sources, model)
    _add_python(sources)
    response = client.post('/api/v1/assessments/skills/reevaluate', json={'name': 'Python'}, headers=H)
    assert response.status_code == 502 and response.json()['code'] == 'assessment_output'
    assert 'skill_refresh' not in client.app.state.store.load(OWNER)
    assert client.get('/api/v1/assessments/current', headers=H).json()['skill_refreshing'] is False


def test_only_one_skill_refresh_runs_at_a_time():
    sources, model = Sources(), Recorder()
    client = _evaluated(sources, model)
    store = client.app.state.store
    _add_python(sources)
    row = store.load(OWNER)
    store.cas(OWNER, row['version'], {**row, 'skill_refresh': {'name': 'Excel', 'token': 't', 'until': time.time() + 60}})
    assert client.get('/api/v1/assessments/current', headers=H).json()['skill_refreshing'] is True
    response = client.post('/api/v1/assessments/skills/reevaluate', json={'name': 'Python'}, headers=H)
    assert response.status_code == 409 and response.json()['code'] == 'skill_refresh_pending'
    assert len(model.sent) == 1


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


def test_rejected_group_refresh_preserves_both_scores_and_can_be_retried():
    class BrokenRefresh(Recorder):
        async def generate(self, schema, instructions, context):
            output = await super().generate(schema, instructions, context)
            if issubclass(schema, SkillBatch) and len(self.sent) in (2, 3):
                output.skills[0].competence_score = 2
                output.skills[1].evidence_refs = ['wrong source']
            return output

    model = BrokenRefresh()
    sources, client = _grouped(model)
    try:
        before = client.get('/api/v1/assessments/current', headers=H).json()['result']
        _add_group_evidence(sources)
        rejected = _reevaluate_group(client)
        assert rejected.status_code == 502 and rejected.json()['code'] == 'assessment_output'
        state = client.get('/api/v1/assessments/current', headers=H).json()
        assert state['result'] == before and state['skill_refreshing'] is False
        assert _reevaluate_group(client).status_code == 200 and len(model.sent) == 4
    finally:
        client.__exit__(None, None, None)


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


def test_a_whole_skill_refresh_needs_every_sub_skill_in_the_profile():
    model = Recorder()
    sources, client = _grouped(model)
    _add_group_evidence(sources)
    response = _reevaluate_group(client, [*GROUP, {'name': 'Nope'}])
    assert response.status_code == 404 and response.json()['code'] == 'skill_not_found'
    assert len(model.sent) == 1 and 'skill_refresh' not in client.app.state.store.load(OWNER)
    sources.goal.update(version=2, target_revision=2)
    assert _reevaluate_group(client).json()['code'] == 'full_evaluation_required'


def test_a_whole_skill_refresh_saves_one_turn_in_the_parent_conversation():
    model = Recorder()
    sources, client = _grouped(model)
    _add_group_evidence(sources)
    body = _reevaluate_group(client).json()
    [turn] = _history(client, 'Python')
    assert turn[0] == 'elo' and turn[3] == {'before': body['level_before'], 'after': body['level_after']}
    assert turn[1] == 'Functions: 6/10, Pydantic: 6/10.'
    assert _history(client, 'Functions') == []


def test_chat_context_lists_each_requirements_sub_skills():
    model = Adviser()
    sources, client = _grouped(model)
    assert _chat(client, 'Python', 'Rate Python.').status_code == 200
    [requirement] = model.chats[0]['requirements']
    assert [(sub['name'], sub['importance'], sub['demonstrated_score']) for sub in requirement['sub_skills']] == [('Functions', 'essential', 6), ('Pydantic', 'important', 6)]
    assert set(requirement['sub_skills'][0]) == {'name', 'importance', 'demonstrated_score', 'required_score'}
