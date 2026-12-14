"""Saved skill levels are reused until a skill's own evidence changes; only a reviewed CV is evaluated (synthetic data)."""
import copy
import time
from uuid import uuid4
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore, Problem, begin
from app.competence import RUBRIC_VERSION
from app.main import create_app
from app.schemas import Batch, Generate, SkillBatch, SkillRelevanceBatch
from app.skills import reuse_plan
from tests.test_assessment import H, OWNER, Interpreter, Sources, finish, workspace_version
from tests.test_skill_profile import MemoryChats

PATH = '/api/v1/assessments'


class Matcher(Interpreter):
    """Compares each requirement with the skill claim of the same name and remembers which skills were judged or linked."""
    def __init__(self):
        super().__init__();self.judged = [];self.linked = []

    async def generate(self, schema, instructions, context):
        if issubclass(schema, SkillBatch):
            self.judged.append(sorted(skill['name'] for skill in context['skills']))
            return await super().generate(schema, instructions, context)
        if issubclass(schema, SkillRelevanceBatch):
            self.linked.append(sorted(skill['name'] for skill in context['skills']))
            return await super().generate(schema, instructions, context)
        self.calls += 1
        outcomes = []
        for requirement in context['requirements']:
            refs = [ref for ref, record in context['evidence'].items()
                    if record.get('kind') == 'skill' and record['name'] == requirement['name']][:1]
            outcomes.append({'requirement_ref': requirement['ref'], 'mapping_reason': 'Synthetic.', 'recommendation': None,
                             'mapping_method': 'canonical' if refs else 'unresolved',
                             'components': [{'dimension': 'capability', 'status': 'supported' if refs else 'uncertain',
                                             'explanation': 'Synthetic comparison.', 'evidence_refs': refs}]})
        return Batch(outcomes=outcomes)


def claim(name):
    return {'name': name, 'attribution': 'personal', 'assistance': 'independent', 'proficiency': None, 'experience_months': None,
            'support_uncertain': False, 'evidence_type': 'user_clarified',
            'evidence': [{'id': 'e-' + name, 'excerpt': 'I used ' + name + ' myself.', 'location': 'answer'}]}


def declaration(identifier, name, text):
    return {'id': identifier, 'name': name, 'description': text, 'contributions': []}


def goal_skill(item_id, name):
    return {'item_id': item_id, 'name': name, 'category': 'Technical', 'priority': 'required', 'origin': 'employer',
            'evidence': name + ' required', 'group_operator': 'all'}


def with_excel():
    sources = Sources()
    sources.source['declarations'] = [declaration('d1', 'Excel', 'Monthly sales workbooks.')]
    sources.source['declarations_version'] = 1
    return sources


def evaluate(client):
    response = client.post(PATH, headers=H, json={'expected_version': workspace_version(client), 'mutation_id': str(uuid4()), 'allow_partial': True})
    assert response.status_code == 202, response.text
    state = finish(client)
    assert state['operation']['status'] == 'succeeded', state['operation']
    return state


def skills_of(state):
    return {skill['name']: skill for skill in state['result']['skill_profile']['skills']}


def test_unchanged_skills_are_reused_without_judging_them_again():
    model = Matcher()
    with TestClient(create_app(MemoryStore(), with_excel(), model)) as client:
        first = evaluate(client)
        assert model.judged == [['Excel', 'Python']]
        second = evaluate(client)
    assert second['result']['id'] != first['result']['id'] and model.calls == 2
    assert model.judged == [['Excel', 'Python']] and model.linked == []
    assert second['result']['skill_profile'] == first['result']['skill_profile']


def test_a_new_evaluation_removes_saved_unscoped_judgements_and_keeps_the_real_scores():
    class Complete(Sources):
        async def read(self, service, path, token, params=None):
            value = await super().read(service, path, token, params)
            if service == 'career':
                value['research'] = {'_id': 'research', 'version': 1, 'research_status': 'no_findings', 'skills': []}
            return value

    sources, model, store = Complete(), Interpreter(), MemoryStore()
    sources.source['items'].append({'kind': 'skill', 'title': 'SQL', 'description': 'SQL', 'id': 'sql',
                                    'skill_claims': [claim('SQL')]})
    with TestClient(create_app(store, sources, model)) as client:
        first = evaluate(client)
        row = store.load(OWNER)
        skills = row['result']['skill_profile']['skills']
        skills.append({**skills[-1], 'canonical_skill_id': None, 'competence_score': None, 'evidence_refs': []})
        store.cas(OWNER, row['version'], row)
        assert client.get(PATH + '/current', headers=H).json()['evaluation']['freshness'] == 'outdated'
        second = evaluate(client)
    assert second['result']['skill_profile'] == first['result']['skill_profile']
    assert second['evaluation']['freshness'] == 'current' and model.skill_calls == 1


def test_a_legacy_checkpoint_cannot_move_a_saved_link_to_a_different_skill():
    sources, model, store = with_excel(), Interpreter(), MemoryStore()
    sources.source['items'].insert(0, {'kind': 'skill', 'title': 'SQL', 'description': 'SQL', 'id': 'sql',
                                       'skill_claims': [claim('SQL')]})
    with TestClient(create_app(store, sources, model)) as client:
        first = evaluate(client)
        row = begin(store, OWNER, Generate(expected_version=first['version'], mutation_id=uuid4(), allow_partial=True), 'assessment')
        row['pending']['checkpoint'] = {
            'input_hash': first['result']['input_hash'], 'scoring_rubric': RUBRIC_VERSION,
            'outcomes': first['result']['job_skill_gaps'], 'compared': 1,
            'skill_plan': {'reused': row['result']['skill_profile']['skills'], 'link': True},
            'skill_batches': [], 'link_batches': [{f's{i}': {'relevance': 'none', 'requirement_refs': [],
                'required_score': None, 'sub_skill_refs': []} for i in (2, 3, 4)}],
        }
        store.cas(OWNER, row['version'], row)
        second = finish(client)
    assert second['operation']['status'] == 'succeeded' and second['result']['id'] != first['result']['id']
    assert second['result']['skill_profile'] == first['result']['skill_profile']
    assert model.calls == 1 and model.skill_calls == 1


def test_recovering_an_omitted_skill_removes_its_notice():
    class Partial(Interpreter):
        async def generate(self, schema, instructions, context):
            output = await super().generate(schema, instructions, context)
            if issubclass(schema, SkillBatch) and len(output.skills) > 1:
                output.skills[1].evidence_refs = ['bad ref']
            return output

    with TestClient(create_app(MemoryStore(), with_excel(), Partial(), MemoryChats())) as client:
        first = evaluate(client)
        assert first['result']['unretrieved'] == [{'title': 'Skills not scored', 'items': ['Excel']}]
        response = client.post(PATH + '/skills/reevaluate', json={'name': 'Excel'}, headers=H)
        assert response.status_code == 200, response.text
        after = client.get(PATH + '/current', headers=H).json()
    assert set(skills_of(after)) == {'Python', 'Excel'} and after['result']['unretrieved'] == []


def test_a_refinement_judges_only_the_skill_whose_evidence_changed_and_keeps_shifted_refs():
    sources, model = with_excel(), Matcher()
    with TestClient(create_app(MemoryStore(), sources, model)) as client:
        first = skills_of(evaluate(client))
        assert first['Python']['evidence_refs'] == ['cv:item1:claim:0']
        sources.source['items'][0]['skill_claims'].insert(0, claim('Go'))
        sources.source['cv_version'] += 1
        sources.source['declarations'][0]['description'] = 'Monthly sales workbooks with pivot tables.'
        sources.source['declarations_version'] = 2
        second = skills_of(evaluate(client))
    assert model.judged == [['Excel', 'Python'], ['Excel', 'Go']] and model.linked == []
    assert second['Python'] == {**first['Python'], 'evidence_refs': ['cv:item1:claim:1']}
    assert set(second) == {'Python', 'Excel', 'Go'}


def test_a_goal_change_keeps_levels_and_only_links_kept_skills_again():
    sources, model = with_excel(), Matcher()
    with TestClient(create_app(MemoryStore(), sources, model)) as client:
        first = skills_of(evaluate(client))
        sources.goal.update(version=2, target_revision=2, skills=[goal_skill('req2', 'SQL'), *sources.goal['skills']])
        second = evaluate(client)
    after = skills_of(second)
    assert model.judged == [['Excel', 'Python']] and model.linked == [['Excel', 'Python']]
    assert model.calls == 2
    for name in ('Python', 'Excel'):
        assert after[name]['competence_score'] == first[name]['competence_score']
        assert after[name]['explanation'] == first[name]['explanation']
        assert after[name]['evidence_refs'] == first[name]['evidence_refs']
        assert (after[name]['relevance'], after[name]['requirement_refs'], after[name]['required_score']) == ('medium', ['job:req2'], 5)
    assert second['result']['skill_profile']['status'] == 'evaluated'
    assert [s['name'] for s in next(o for o in second['result']['job_skill_gaps'] if o['ref'] == 'job:req2')['profile_skills']] == ['Python', 'Excel']


def test_relink_keeps_valid_links_and_drops_obsolete_refs_for_the_invalid_skill(caplog):
    class BrokenLink(Matcher):
        async def generate(self, schema, instructions, context):
            output = await super().generate(schema, instructions, context)
            if issubclass(schema, SkillRelevanceBatch):
                output.skills[1].sub_skill_refs = ['private sub-skill']
            return output

    sources, model = with_excel(), BrokenLink()
    with TestClient(create_app(MemoryStore(), sources, model)) as client:
        first = skills_of(evaluate(client))
        sources.goal.update(version=2, target_revision=2, skills=[goal_skill('req2', 'SQL')])
        second = evaluate(client)
    after = skills_of(second)
    assert len(model.linked) == 2 and len(model.judged) == 1
    assert second['result']['skill_profile']['status'] == 'partial'
    assert after['Python']['requirement_refs'] == ['job:req2'] and after['Excel']['requirement_refs'] == []
    assert after['Excel']['competence_score'] == first['Excel']['competence_score']
    assert 'unknown_sub_skill_ref' in caplog.text and 'private sub-skill' not in caplog.text


def test_a_reevaluated_skill_is_not_judged_again_by_the_next_evaluation():
    sources, model = with_excel(), Matcher()
    with TestClient(create_app(MemoryStore(), sources, model, MemoryChats())) as client:
        evaluate(client)
        sources.source['declarations'].append(declaration('d2', 'Python', 'Built a scraper on my own at a hackathon.'))
        sources.source['declarations_version'] = 2
        judged = client.post(PATH + '/skills/reevaluate', json={'name': 'Python'}, headers=H)
        assert judged.status_code == 200, judged.text
        assert model.judged == [['Excel', 'Python'], ['Python']]
        sources.goal.update(version=2, target_revision=2, skills=[*sources.goal['skills'], goal_skill('req2', 'SQL')])
        state = evaluate(client)
    assert model.judged == [['Excel', 'Python'], ['Python']] and model.linked == [['Excel', 'Python']]
    assert skills_of(state)['Python']['competence_score'] == judged.json()['skill']['assessed_score']


def test_an_unfinished_cv_review_refuses_to_start_or_run_an_evaluation():
    sources, model, store = Sources(), Matcher(), MemoryStore()
    sources.reviewed = False
    with TestClient(create_app(store, sources, model)) as client:
        response = client.post(PATH, headers=H, json={'expected_version': 0, 'mutation_id': str(uuid4()), 'allow_partial': True})
        assert response.status_code == 409 and response.json()['code'] == 'cv_review_required'
        assert store.load(OWNER)['version'] == 0 and store.load(OWNER)['pending'] is None
        begin(store, OWNER, Generate(expected_version=0, mutation_id=uuid4(), allow_partial=True), 'assessment')
        state = finish(client)
    assert state['operation']['error']['code'] == 'cv_review_required' and state['result'] is None
    assert model.calls == 0 and model.judged == []


def test_a_provider_failure_while_linking_resumes_from_the_checkpoint(monkeypatch):
    class Busy(Matcher):
        failed = False

        async def generate(self, schema, instructions, context):
            if issubclass(schema, SkillRelevanceBatch) and len(self.linked) == 1 and not self.failed:
                self.failed = True
                raise Problem('Provider capacity.', 429, 'model_quota', 30)
            return await super().generate(schema, instructions, context)

    sources, model, store = Sources(), Busy(), MemoryStore()
    sources.source['declarations'] = [declaration('d' + str(i), 'Synthetic skill ' + str(i), 'Used it.') for i in range(20)]
    sources.source['declarations_version'] = 1
    with TestClient(create_app(store, sources, model)) as client:
        first = evaluate(client)
        assert len(model.judged) == 2
        sources.goal.update(version=2, target_revision=2, skills=[*sources.goal['skills'], goal_skill('req2', 'SQL')])
        body = {'expected_version': first['version'], 'mutation_id': str(uuid4()), 'allow_partial': True}
        client.post(PATH, headers=H, json=body)
        assert finish(client)['operation']['status'] == 'failed'
        failed = store.load(OWNER)['last_operation']
        assert len(failed['checkpoint']['link_batches']) == 1 and len(failed['checkpoint']['skill_batches']) == 0
        assert len(failed['checkpoint']['skill_plan']['reused']) == 21
        compared, sent = model.calls, copy.deepcopy(model.linked)
        future = time.time() + 31
        monkeypatch.setattr('elo_shared.runtime.time.time', lambda: future)
        client.post(PATH, headers=H, json=body)
        state = finish(client)
    assert state['operation']['status'] == 'succeeded' and model.calls == compared
    assert len(model.judged) == 2 and len(sent) == 1 and model.linked == sent + [model.linked[-1]] and len(model.linked[-1]) == 6
    assert state['result']['skill_profile']['status'] == 'evaluated' and len(state['result']['skill_profile']['skills']) == 21
    assert all(skill['relevance'] == 'medium' for skill in state['result']['skill_profile']['skills'])


def _saved(evidence, skills, status='evaluated', rubric=RUBRIC_VERSION):
    return {'evidence': evidence, 'role': 'Developer', 'target_type': 'specific_job', 'job_skill_gaps': [],
            'skill_profile': {'status': status, 'rubric_version': rubric, 'skills': skills}}


EVIDENCE = {'declaration:d1': {'ref': 'declaration:d1', 'kind': 'user_declaration', 'name': 'Excel', 'text': 'Workbooks.', 'attribution': 'personal'}}
EXCEL = {'name': 'Excel', 'canonical_skill_id': None, 'category': 'Data & analytics', 'subcategory': None, 'relevance': 'high',
         'competence_score': 4, 'required_score': 5, 'explanation': 'Synthetic.', 'next_step_message': None,
         'evidence_refs': ['declaration:d1'], 'requirement_refs': []}
SNAPSHOT = {'evidence': EVIDENCE, 'goal': {'role': 'Developer', 'target_type': 'specific_job'}, 'requirements': []}


def test_reuse_remaps_claims_but_never_reuses_a_cv_container_as_a_source():
    parent = {'kind': 'skill', 'name': 'Excel', 'text': 'Excel', 'unscoped_item': True}
    claim_record = {'kind': 'skill', 'name': 'Excel', 'text': 'Created workbooks.'}
    before = {'cv:x': parent, 'cv:x:claim:0': claim_record}
    after = {'cv:x': {**parent, 'support_uncertain': True}, 'cv:x:claim:1': claim_record}
    snapshot = {**SNAPSHOT, 'evidence': after}
    saved = _saved(before, [{**EXCEL, 'evidence_refs': ['cv:x:claim:0']}])
    assert reuse_plan(snapshot, saved)['reused'] == [{**EXCEL, 'evidence_refs': ['cv:x:claim:1']}]
    stale = _saved(before, [{**EXCEL, 'evidence_refs': ['cv:x']}])
    assert reuse_plan({**SNAPSHOT, 'evidence': before}, stale)['reused'] == []
    after['cv:x']['text'] = 'Changed context'
    assert reuse_plan(snapshot, saved)['reused'] == []


def test_a_new_rubric_a_failed_profile_or_an_unmatched_source_forces_judging_again():
    assert reuse_plan(SNAPSHOT, _saved(EVIDENCE, [EXCEL])) == {'reused': [EXCEL], 'link': False}
    assert reuse_plan(SNAPSHOT, _saved(EVIDENCE, [EXCEL], rubric='evidence-role-v0'))['reused'] == []
    assert reuse_plan(SNAPSHOT, _saved(EVIDENCE, [], status='failed'))['reused'] == []
    assert reuse_plan(SNAPSHOT, _saved(EVIDENCE, [{**EXCEL, 'evidence_refs': ['declaration:gone']}]))['reused'] == []
    assert reuse_plan(SNAPSHOT, None) == {'reused': [], 'link': False}
    assert reuse_plan(SNAPSHOT, _saved(EVIDENCE, [EXCEL], status='partial')) == {'reused': [EXCEL], 'link': True}
