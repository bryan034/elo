"""Goal skills broken into sub-skills: matching, roll-up, practice and closing plans (synthetic data only)."""
import copy
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore
from app.closing import check_plan, needs_plan, plan_gaps
from app.dev_sample import respond
from app.domain import OutputProblem
from app.inputs import goal_skill_requirements
from app.main import create_app
from app.practice import practised_result
from app.schemas import PlanBatch, SkillBatch, SkillRelevanceBatch
from app.skills import current_goal_scores, link_profile, readable_outcome, validate_links, validate_skill_batch
from tests.test_assessment import H, Interpreter, Sources, finish, workspace_version
from tests.test_roadmap_assessment import draft, evaluation, outcome, request, settle, step

PYTHON = {'item_id': 'py', 'name': 'Python', 'category': 'Technical', 'priority': 'required', 'competence_target': {'level': 6},
          'sub_skills': [
              {'item_id': 'functions', 'name': 'Functions', 'canonical_skill_id': None, 'importance': 'essential',
               'competence_target': {'level': 6, 'basis': 'inferred', 'explanation': 'Synthetic.'}},
              {'item_id': 'pydantic', 'name': 'Pydantic', 'canonical_skill_id': None, 'importance': 'important'},
              {'item_id': 'alembic', 'name': 'Alembic', 'canonical_skill_id': None, 'importance': 'important'},
              {'item_id': 'typing', 'name': 'Typing', 'canonical_skill_id': None, 'importance': 'supporting'}]}


def requirements(*skills):
    return goal_skill_requirements({'skills': list(skills or [PYTHON])})


def profile_skill(name, score, *, refs=(), sub_refs=()):
    return {'name': name, 'canonical_skill_id': None, 'category': 'Technical coding', 'competence_score': score, 'required_score': 6,
            'relevance': 'high', 'explanation': 'Synthetic.', 'evidence_refs': [], 'requirement_refs': list(refs), 'sub_skill_refs': list(sub_refs)}


def job_outcome(**fields):
    return {'ref': 'job:py', 'kind': 'job_skill', 'name': 'Python', 'priority': 'required', 'competence_target': {'level': 6},
            'match_status': 'partial', 'demonstrated_score': 3, 'required_score': 6, 'relevance': 'high', 'components': [],
            'score_explanation': 'Pip estimates level 3/10 from your evidence.', **fields}


def linked(skills, outcome=None):
    outcomes = link_profile([outcome or job_outcome()], {'skills': skills}, requirements())
    return outcomes[0]


ROLLED = [profile_skill('Python functions', 6, sub_refs=['job:py/functions']), profile_skill('Pydantic', 4),
          profile_skill('Pydantic v2', 3, sub_refs=['job:py/pydantic']), profile_skill('SQLAlchemy migrations', 4, sub_refs=['job:py/alembic'])]


def test_sub_skills_carry_refs_and_targets_from_the_goal_and_fall_back_below_the_skill_target():
    subs = requirements({**PYTHON, 'sub_skills': [*PYTHON['sub_skills'], {'item_id': 'functions', 'name': 'Again', 'importance': 'essential'},
                                                    {'item_id': 'bad', 'name': 'Bad', 'importance': 'vital'}, 'junk']})[0]['sub_skills']
    assert [(s['ref'], s['name'], s['importance'], s['target']) for s in subs] == [
        ('job:py/functions', 'Functions', 'essential', 6), ('job:py/pydantic', 'Pydantic', 'important', 5),
        ('job:py/alembic', 'Alembic', 'important', 5), ('job:py/typing', 'Typing', 'supporting', 4)]
    assert requirements({**PYTHON, 'sub_skills': None})[0]['sub_skills'] == []
    assert requirements({k: v for k, v in PYTHON.items() if k != 'sub_skills'})[0]['sub_skills'] == []


def test_sub_skills_roll_up_into_the_skill_level_and_target_by_importance():
    result = linked(ROLLED)
    assert result['demonstrated_score'] == 4.25 and result['required_score'] == 5.25 and result['competence_score'] == 8.0
    assert result['importance_points'] == 3 and result['score_status'] == 'estimated'
    assert result['score_explanation'] == (
        'Your Skills Profile gives an estimated level of 4.25/10 from its sub-skills: Functions (6/10, essential), Pydantic (4/10, important), '
        'Alembic (4/10, important), Typing (not rated, supporting). Unrated sub-skills count as 0. This role targets 5.25/10.')
    assert [(s['ref'], s['weight'], s['required_score'], s['demonstrated_score'], s['gap_priority']) for s in result['sub_skills']] == [
        ('job:py/functions', 0.375, 6, 6, 0.0), ('job:py/pydantic', 0.25, 5, 4, 0.25),
        ('job:py/alembic', 0.25, 5, 4, 0.25), ('job:py/typing', 0.125, 4, None, 0.5)]
    pydantic = result['sub_skills'][1]
    assert pydantic['item_id'] == 'pydantic' and pydantic['canonical_skill_id'] is None and pydantic['importance'] == 'important'
    assert pydantic['profile_skills'] == [{'name': 'Pydantic', 'canonical_skill_id': None, 'competence_score': 4},
                                          {'name': 'Pydantic v2', 'canonical_skill_id': None, 'competence_score': 3}]
    assert {s['name'] for s in result['profile_skills']} == {'Python functions', 'Pydantic', 'Pydantic v2', 'SQLAlchemy migrations'}
    assert result['direct_skill_score']['demonstrated_score'] == 3


def test_a_profile_skill_matches_one_sub_skill_and_its_own_identity_wins_over_the_model_link():
    result = linked([profile_skill('Pydantic', 5, sub_refs=['job:py/functions'])])
    assert [s['demonstrated_score'] for s in result['sub_skills']] == [None, 5, None, None]


def test_without_a_rated_sub_skill_the_linked_profile_skills_set_the_level_as_before():
    result = linked([profile_skill('Python', 5), profile_skill('Django', 3, refs=['job:py'])])
    assert result['demonstrated_score'] == round((2 * 5 + 3) / 3, 2) and result['required_score'] == 6
    assert 'An exact skill match counts twice' in result['score_explanation']
    assert [s['demonstrated_score'] for s in result['sub_skills']] == [None] * 4
    assert [s['gap_priority'] for s in result['sub_skills']] == [2.25, 1.25, 1.25, 0.5]


def test_a_goal_skill_without_sub_skills_keeps_its_level_and_gets_its_importance_points():
    plain = {k: v for k, v in PYTHON.items() if k != 'sub_skills'}
    result = link_profile([job_outcome(priority='preferred')], {'skills': [profile_skill('Python', 5)]}, requirements(plain))[0]
    assert result['sub_skills'] == [] and result['importance_points'] == 2 and result['demonstrated_score'] == 5
    assert link_profile([job_outcome(priority=None)], {'skills': []}, requirements(plain))[0]['importance_points'] == 1


@pytest.mark.parametrize('priority,points', [('required', 1), ('preferred', 3), (None, 2)])
def test_the_goal_requirement_points_win_over_the_priority_and_the_saved_outcome(priority, points):
    goal = requirements({**PYTHON, 'priority': priority, 'importance_points': points})
    assert link_profile([job_outcome(priority=priority, importance_points=None)], {'skills': []}, goal)[0]['importance_points'] == points


@pytest.mark.parametrize('invalid', [None, 0, 4, 2.0, '2', True])
def test_missing_or_invalid_requirement_points_fall_back_to_the_priority(invalid):
    for goal in (requirements({**PYTHON, 'priority': 'preferred', 'importance_points': invalid}), requirements({**PYTHON, 'priority': 'preferred'})):
        assert link_profile([job_outcome(priority='preferred', importance_points=1)], {'skills': []}, goal)[0]['importance_points'] == 2


@pytest.mark.parametrize('saved,points', [(1, 1), (2, 2), (None, 3), (0, 3), (4, 3), ('1', 3)])
def test_saved_outcomes_keep_their_valid_points_on_every_read(saved, points):
    result = {'job_skill_gaps': [job_outcome(importance_points=saved)]}
    assert readable_outcome(result['job_skill_gaps'][0])['importance_points'] == points
    for historical in (True, False):
        assert practised_result(result, {}, historical=historical)['job_skill_gaps'][0]['importance_points'] == points


def test_an_evaluation_saves_the_career_points_and_reads_them_back():
    sources = sub_skill_sources()
    sources.goal['skills'][0]['importance_points'] = 1
    store = MemoryStore()
    with TestClient(create_app(store, sources, SubSkillModel())) as client:
        python = evaluate(client)['result']['job_skill_gaps'][0]
        assert python['priority'] == 'required' and python['importance_points'] == 1
        saved = store.load(sources.owner)['result']
        assert saved['job_skill_gaps'][0]['importance_points'] == 1
        assert current_goal_scores(saved)['job_skill_gaps'][0]['importance_points'] == 1


def goal_context():
    return [{'ref': 'job:py', 'name': 'Python', 'sub_skills': [{'ref': 'job:py/functions', 'name': 'Functions'}, {'ref': 'job:py/pydantic', 'name': 'Pydantic'}]},
            {'ref': 'job:sql', 'name': 'SQL', 'sub_skills': [{'ref': 'job:sql/joins', 'name': 'Joins'}]}]


SKILLS = [{'key': 's1', 'name': 'Python functions', 'canonical_skill_id': None, 'sources': []}]


def judged(**values):
    return SkillBatch(skills=[{'skill_key': 's1', 'category': 'Technical coding', 'relevance': 'high', 'explanation': 'Synthetic.', **values}])


@pytest.mark.parametrize('refs,message', [
    (['job:py/invented'], 'not in goal.requirements[].sub_skills'),
    (['job:py/functions', 'job:py/pydantic'], 'more than one sub-skill'),
])
def test_unknown_sub_skills_and_two_sub_skills_of_one_requirement_are_rejected(refs, message):
    with pytest.raises(OutputProblem) as error:
        validate_skill_batch(judged(sub_skill_refs=refs), SKILLS, {'job:py', 'job:sql'}, {}, goal_context())
    assert message in error.value.feedback
    with pytest.raises(OutputProblem):
        validate_links(SkillRelevanceBatch(skills=[{'skill_key': 's1', 'relevance': 'high', 'sub_skill_refs': refs}]), SKILLS, goal_context())


def test_a_sub_skill_link_also_links_its_requirement():
    skill = validate_skill_batch(judged(sub_skill_refs=['job:py/functions', 'job:sql/joins', 'job:py/functions']), SKILLS, {'job:py', 'job:sql'}, {}, goal_context())[0]
    assert skill['sub_skill_refs'] == ['job:py/functions', 'job:sql/joins'] and skill['requirement_refs'] == ['job:py', 'job:sql']
    links = validate_links(SkillRelevanceBatch(skills=[{'skill_key': 's1', 'relevance': 'high', 'requirement_refs': ['job:sql'],
                                                        'sub_skill_refs': ['job:py/pydantic']}]), SKILLS, goal_context())
    assert links['s1']['requirement_refs'] == ['job:sql', 'job:py'] and links['s1']['sub_skill_refs'] == ['job:py/pydantic']


def practice(name, value):
    return {'name': name, 'canonical_skill_id': None, 'points': value, 'completed_tasks': 1}


def live(outcome, skills, points):
    result = {'job_skill_gaps': [outcome], 'skill_profile': {'skills': skills}, 'source_snapshot': {'goal': {'skills': [PYTHON]}}}
    return practised_result(result, {skill['name'].casefold(): skill['points'] for skill in points})['job_skill_gaps'][0]


def test_practice_on_a_sub_skill_raises_it_and_the_rolled_level():
    outcome = live(linked(ROLLED), ROLLED, [practice('Typing', 1.0)])
    assert outcome['sub_skills'][3]['demonstrated_score'] == 2 and outcome['sub_skills'][3]['gap_priority'] == 0.25
    assert outcome['demonstrated_score'] == 4.5 and outcome['assessed_score'] == 4.25 and outcome['practice_points'] == 0.25
    assert outcome['required_score'] == 5.25
    untouched = live(linked(ROLLED), ROLLED, [])
    assert untouched['demonstrated_score'] == 4.25 and untouched['practice_points'] == 0


def test_practised_sub_skills_replace_a_fallback_level_only_once_their_roll_up_passes_it():
    skills = [profile_skill('Python', 5)]
    small = live(linked(skills), skills, [practice('Functions', 2.0)])
    assert small['sub_skills'][0]['demonstrated_score'] == 3 and small['demonstrated_score'] == 5 and small['practice_points'] == 0
    large = live(linked(skills), skills, [practice('Functions', 9.0), practice('Pydantic', 9.0), practice('Alembic', 9.0)])
    assert large['demonstrated_score'] == 8.75 and large['required_score'] == 5.25 and large['competence_score'] == 10


def test_results_saved_before_sub_skills_read_without_them():
    saved = job_outcome(sub_skills=[{'item_id': 'functions', 'name': 'Functions', 'importance': 'essential'}])
    outcome = practised_result({'job_skill_gaps': [saved]}, {}, historical=True)['job_skill_gaps'][0]
    assert outcome['sub_skills'] == [] and outcome['importance_points'] == 3


def sub(name, importance, weight, target, level, priority):
    return {'item_id': name.lower(), 'ref': 'job:a/' + name.lower(), 'name': name, 'canonical_skill_id': None, 'importance': importance,
            'weight': weight, 'required_score': target, 'demonstrated_score': level, 'gap_priority': priority, 'profile_skills': []}


SUBS = [sub('Functions', 'essential', 0.5, 6, 6, 0.0), sub('Pydantic', 'important', 0.3333, 5, 2, 1.0),
        sub('Typing', 'supporting', 0.1667, 4, None, 0.6668)]


def sub_gap(subs=SUBS):
    return plan_gaps(evaluation(job_skill_gaps=[outcome('job:a', demonstrated_score=3, required_score=6, match_status='partial', sub_skills=subs)]), [])[0]


def test_the_plan_input_lists_sub_skills_below_target_by_gap_priority():
    gap = sub_gap()
    assert gap['input']['sub_skills'] == [
        {'name': 'Pydantic', 'importance': 'important', 'weight': 0.3333, 'baseline_level': 2, 'target_level': 5, 'gap_priority': 1.0},
        {'name': 'Typing', 'importance': 'supporting', 'weight': 0.1667, 'baseline_level': None, 'target_level': 4, 'gap_priority': 0.6668}]
    raised = sub_gap([SUBS[0], {**SUBS[1], 'demonstrated_score': 3, 'gap_priority': 0.6666}, SUBS[2]])
    assert raised['input_hash'] != gap['input_hash']
    assert [s['name'] for s in raised['input']['sub_skills']] == ['Typing', 'Pydantic']
    assert needs_plan(outcome('job:met', sub_skills=[SUBS[1]])) and not needs_plan(outcome('job:met', sub_skills=[SUBS[0]]))


def sub_step(id, level, name):
    return {**step(id, level), 'sub_skill': name}


@pytest.mark.parametrize('steps,message', [
    ([sub_step('a', 4, 'Functions'), sub_step('b', 6, 'Pydantic')], 'copied exactly from sub_skills'),
    ([sub_step('a', 4, 'Typing'), sub_step('b', 6, None)], "'Pydantic'"),
    ([sub_step('a', 4, 'Typing'), sub_step('b', 6, 'Pydantic')], 'follow the order'),
])
def test_plan_steps_name_real_sub_skills_and_follow_their_gap_priority(steps, message):
    with pytest.raises(OutputProblem) as error:
        check_plan(draft('job:a', *steps), sub_gap())
    assert message in error.value.feedback


def test_a_plan_that_starts_with_the_largest_sub_skill_gap_is_saved_with_its_steps_sub_skills():
    plan = check_plan(draft('job:a', sub_step('a', 4, 'Pydantic'), sub_step('b', 5, 'Pydantic'), sub_step('c', 6, 'Typing')), sub_gap())
    assert [s['sub_skill'] for s in plan['steps']] == ['Pydantic', 'Pydantic', 'Typing']
    with pytest.raises(OutputProblem) as error:
        check_plan(draft('job:a', sub_step('a', 6, 'Pydantic')), sub_gap([]))
    assert 'copied exactly from sub_skills []' in error.value.feedback


class SubSkillModel(Interpreter):
    """Links the CV skill "Python functions" to the sub-skill Functions, first with an invented ref, and plans with sample answers."""
    def __init__(self):
        super().__init__();self.skill_contexts = []

    async def generate(self, schema, instructions, context):
        if issubclass(schema, PlanBatch):
            return schema.model_validate(respond(schema, context))
        value = await super().generate(schema, instructions, context)
        if schema is SkillBatch:
            self.skill_contexts.append(copy.deepcopy(context))
            for item in value.skills:
                if next(s['name'] for s in context['skills'] if s['key'] == item.skill_key) == 'Python functions':
                    item.sub_skill_refs = ['job:req1/invented' if self.skill_calls == 1 else 'job:req1/functions']
        return value


def sub_skill_sources():
    sources = Sources()
    sources.goal['skills'][0].update(competence_target={'level': 6}, sub_skills=[
        {'item_id': 'functions', 'name': 'Functions', 'importance': 'essential', 'competence_target': {'level': 6}},
        {'item_id': 'pydantic', 'name': 'Pydantic', 'importance': 'important'}])
    item = sources.source['items'][0]
    item['skill_claims'].append({**item['skill_claims'][0], 'name': 'Python functions'})
    return sources


def evaluate(client):
    client.post('/api/v1/assessments', json={'expected_version': workspace_version(client), 'mutation_id': str(uuid4()), 'allow_partial': True}, headers=H)
    state = finish(client)
    assert state['operation']['status'] == 'succeeded', state['operation']
    return state


def test_an_evaluation_matches_cv_skills_to_sub_skills_rolls_them_up_and_plans_from_their_gaps():
    model = SubSkillModel()
    with TestClient(create_app(MemoryStore(), sub_skill_sources(), model)) as client:
        result = evaluate(client)['result']
        assert model.skill_calls == 2 and 'job:req1/invented' in model.skill_contexts[1]['validation_feedback']
        assert model.skill_contexts[0]['goal']['requirements'][0]['sub_skills'] == [
            {'ref': 'job:req1/functions', 'name': 'Functions', 'importance': 'essential', 'target_level': 6},
            {'ref': 'job:req1/pydantic', 'name': 'Pydantic', 'importance': 'important', 'target_level': 5}]
        judgement = next(s for s in result['skill_profile']['skills'] if s['name'] == 'Python functions')
        assert judgement['sub_skill_refs'] == ['job:req1/functions']
        python = result['job_skill_gaps'][0]
        functions, pydantic = python['sub_skills']
        assert functions['demonstrated_score'] == judgement['competence_score'] and pydantic['demonstrated_score'] is None
        assert python['demonstrated_score'] == round(3 * judgement['competence_score'] / 5, 2) and python['required_score'] == 5.6
        assert python['importance_points'] == 3 and pydantic['gap_priority'] == 2.0
        assert request(client, result).status_code == 202
        plan = settle(client)['assessment']['plans'][0]
        assert plan['ref'] == 'job:req1' and plan['steps'][-1]['sub_skill'] == 'Pydantic'


def test_new_sub_skills_link_kept_skills_again_and_need_a_full_evaluation():
    sources = Sources();sources.goal['target_revision'] = 1
    model = Interpreter()
    with TestClient(create_app(MemoryStore(), sources, model)) as client:
        evaluate(client)
        assert model.skill_calls == 1 and model.link_calls == 0
        sources.goal['version'] += 1
        sources.goal['skills'] = [{**sources.goal['skills'][0], 'version': 2,
                                   'sub_skills': [{'item_id': 'functions', 'name': 'Functions', 'importance': 'essential'}]}]
        refreshed = client.post('/api/v1/assessments/requirements/refresh', headers=H, json={'expected_version': workspace_version(client)})
        assert refreshed.status_code == 409 and refreshed.json()['code'] == 'full_evaluation_required'
        result = evaluate(client)['result']
        assert model.skill_calls == 1 and model.link_calls == 1
        assert [s['ref'] for s in result['job_skill_gaps'][0]['sub_skills']] == ['job:req1/functions']
