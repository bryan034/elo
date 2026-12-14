"""Goal-skill competence from the model, its Skills Profile link and the explicit evaluation (synthetic data)."""
import time
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore, Problem
from app.domain import OutputProblem, validate_batch
from app.main import create_app
from app.schemas import Batch
from app.skills import link_profile
from app.practice import practised_result
from tests.test_assessment import H, Interpreter, Sources, workspace_version

REQUIREMENT = {'ref': 'job:req1', 'kind': 'job_skill', 'name': 'Python', 'priority': 'required'}
EVIDENCE = {'cv:item1:claim:0': {'text': 'I wrote the API myself.', 'attribution': 'personal'},
            'cv:item1:claim:1': {'text': 'The team used Python.', 'attribution': 'team'}}


def batch(refs, **levels):
    return Batch(outcomes=[{'requirement_ref': 'job:req1', 'mapping_method': 'semantic', 'mapping_reason': 'Related.',
        'components': [{'dimension': 'capability', 'status': 'uncertain', 'explanation': 'Synthetic.', 'evidence_refs': refs}], **levels}])


def reviewed_attribute(quote, *, status='supported', attribution='personal', limitation=False):
    ref = 'cv:item1:claim:0'
    fact = {'field': 'skill_use', 'status': status, 'attribution': attribution, 'value': 'A paraphrased answer',
            'evidence': [{'source_id': 'answer', 'quote': quote}]}
    evidence = {ref: {**EVIDENCE[ref], 'review_facts': [fact]}}
    output = batch([ref])
    component = output.outcomes[0].components[0]
    component.dimension = 'duration'
    if limitation:
        component.status, component.limitation_quote = 'confirmed_shortfall', quote
    else:
        component.status, component.support_quote = 'supported', quote
    return output, evidence


@pytest.mark.parametrize('dimension', ['duration', 'independence', 'proficiency'])
def test_exact_support_from_the_cited_review_answer_is_valid(dimension):
    output, evidence = reviewed_attribute('I wrote Python independently every week for two years.')
    component = output.outcomes[0].components[0]
    component.dimension, component.support_quote = dimension, 'independently every week for two years'
    [result] = validate_batch(output, [REQUIREMENT], evidence)
    assert result['components'][0]['status'] == 'supported'


@pytest.mark.parametrize('status,attribution', [
    ('supported', 'team'), ('supported', 'observed'), ('supported', 'denied'), ('supported', 'unknown'),
    ('unknown', 'personal'), ('skipped', 'personal'), ('not_applicable', 'personal'), ('conflicting', 'personal'),
])
def test_nonpersonal_or_unresolved_review_quotes_do_not_prove_an_attribute(status, attribution):
    output, evidence = reviewed_attribute('Used it every week.', status=status, attribution=attribution)
    with pytest.raises(OutputProblem, match='exact supporting declaration'):
        validate_batch(output, [REQUIREMENT], evidence)


def test_a_reviewed_limitation_must_still_come_from_the_cited_claim():
    output, evidence = reviewed_attribute('I have never used it at work.', attribution='denied', limitation=True)
    [result] = validate_batch(output, [REQUIREMENT], evidence)
    assert result['components'][0]['status'] == 'confirmed_shortfall'
    output.outcomes[0].components[0].limitation_quote = 'A paraphrased answer'
    with pytest.raises(OutputProblem, match='exact explicit limitation'):
        validate_batch(output, [REQUIREMENT], evidence)


@pytest.mark.parametrize('uncertain', [{'attribution': 'unknown'}, {'support_uncertain': True}])
def test_another_citation_cannot_make_an_uncertain_claims_quote_personal(uncertain):
    output, evidence = reviewed_attribute('I used it for two years.')
    evidence['cv:item1:claim:0'].update(uncertain)
    evidence['cv:item2:claim:0'] = {'text': 'I used it for an exercise.', 'attribution': 'personal'}
    output.outcomes[0].components[0].evidence_refs.append('cv:item2:claim:0')
    with pytest.raises(OutputProblem, match='exact supporting declaration'):
        validate_batch(output, [REQUIREMENT], evidence)


def test_support_cannot_come_from_another_claim_a_summary_or_an_unscoped_parent():
    output, evidence = reviewed_attribute('I used it for two years.')
    evidence['cv:item1:claim:1'] = {**evidence['cv:item1:claim:0'], 'text': 'I used it for six months.'}
    component = output.outcomes[0].components[0]
    for quote in ('I used it for six months.', 'A paraphrased answer', 'I used it for three years.'):
        component.support_quote = quote
        with pytest.raises(OutputProblem, match='exact supporting declaration'):
            validate_batch(output, [REQUIREMENT], evidence)
    evidence['cv:item1'] = {**evidence['cv:item1:claim:0'], 'unscoped_item': True}
    component.evidence_refs, component.support_quote = ['cv:item1'], 'I used it for two years.'
    with pytest.raises(OutputProblem, match='source-scoped'):
        validate_batch(output, [REQUIREMENT], evidence)


def test_model_levels_cannot_inflate_the_evidence_or_lower_the_role_target():
    [outcome] = validate_batch(batch(['cv:item1:claim:0'], demonstrated_level=10, required_level=2), [REQUIREMENT], EVIDENCE)
    assert (outcome['competence_score'], outcome['demonstrated_score'], outcome['required_score']) == (6, 3, 5)
    assert 'the most this evidence supports' in outcome['score_explanation']
    assert outcome['scoring_rubric_version'] == 'evidence-role-v6'
    assert outcome['relevance'] == 'high' and outcome['score_status'] == 'estimated'


def test_a_demonstrated_level_without_personal_evidence_stays_unrated():
    [outcome] = validate_batch(batch(['cv:item1:claim:1'], demonstrated_level=6, required_level=8), [REQUIREMENT], EVIDENCE)
    assert outcome['demonstrated_score'] is None and outcome['competence_score'] is None


def test_unknown_attribution_can_support_a_score_but_leaves_the_match_uncertain():
    ref = 'cv:item1:claim:0'
    evidence = {ref: {'text': 'I compared indexing trade-offs.', 'attribution': 'unknown',
                      'review_facts': [{'field': 'skill_use', 'status': 'supported'}]}}
    value = batch([ref], demonstrated_level=7.5)
    [outcome] = validate_batch(value, [REQUIREMENT], evidence)
    assert outcome['demonstrated_score'] == 7.5 and outcome['match_status'] == 'uncertain'
    value.outcomes[0].components[0].status = 'supported'
    with pytest.raises(OutputProblem, match='Uncertain support'):
        validate_batch(value, [REQUIREMENT], evidence)


def test_uncertain_support_feedback_names_the_records_and_downgrade_keeps_the_level():
    ref = 'cv:item1:claim:0'
    evidence = {ref: {'text': 'I compared indexing trade-offs.', 'attribution': 'personal', 'support_uncertain': True}}
    value = batch([ref], demonstrated_level=6)
    value.outcomes[0].components[0].status = 'supported'
    with pytest.raises(OutputProblem) as error:
        validate_batch(value, [REQUIREMENT], evidence)
    assert repr(ref) in error.value.feedback and 'support_uncertain=true' in error.value.feedback
    downgraded = []
    [outcome] = validate_batch(value, [REQUIREMENT], evidence, downgraded)
    assert len(downgraded) == 1 and outcome['components'][0]['status'] == 'uncertain'
    assert outcome['match_status'] == 'uncertain' and outcome['score_status'] == 'estimated'


def test_downgrade_keeps_valid_components_and_corrects_an_unbacked_canonical_mapping():
    value = Batch(outcomes=[{'requirement_ref': 'job:req1', 'mapping_method': 'canonical', 'mapping_reason': 'Same.',
        'components': [{'dimension': 'capability', 'status': 'supported', 'explanation': 'Built it.', 'evidence_refs': ['cv:item1:claim:0']},
                       {'dimension': 'proficiency', 'status': 'supported', 'explanation': 'Advanced.', 'evidence_refs': ['cv:item1:claim:0'],
                        'support_quote': 'not in the text'}]}])
    downgraded = []
    [outcome] = validate_batch(value, [{**REQUIREMENT, 'canonical_skill_id': 'language.python'}], EVIDENCE, downgraded)
    assert [c['status'] for c in outcome['components']] == ['supported', 'uncertain']
    assert outcome['components'][1]['support_quote'] is None
    assert outcome['mapping_method'] == 'semantic' and outcome['match_status'] == 'partial' and len(downgraded) == 2


def test_strict_validation_rejects_a_missing_requirement():
    with pytest.raises(OutputProblem, match='finish this'):
        validate_batch(batch([]), [REQUIREMENT, {**REQUIREMENT, 'ref': 'job:req2'}], EVIDENCE)


def test_downgrade_leaves_out_a_missing_requirement_and_records_why():
    downgraded = []
    results = validate_batch(batch([]), [REQUIREMENT, {**REQUIREMENT, 'ref': 'job:req2'}], EVIDENCE, downgraded)
    assert [outcome['ref'] for outcome in results] == ['job:req1']
    assert len(downgraded) == 1 and 'job:req2' in downgraded[0]


def test_only_a_required_level_leaves_the_score_unknown():
    [outcome] = validate_batch(batch([], required_level=8), [REQUIREMENT], EVIDENCE)
    assert outcome['competence_score'] is None and outcome['scoring_rubric_version'] == 'evidence-role-v6'


def test_levels_are_ignored_outside_job_skills():
    [outcome] = validate_batch(batch(['cv:item1:claim:0'], demonstrated_level=6, required_level=8),
                               [{**REQUIREMENT, 'kind': 'interview_preparation', 'priority': 'suggested'}], EVIDENCE)
    assert outcome['competence_score'] is None


def test_goal_skills_use_rated_profile_links_and_restore_direct_scores_when_links_disappear():
    profile = {'skills': [
        {'name': 'pytest', 'canonical_skill_id': None, 'category': 'Technical coding', 'competence_score': 4,
         'required_score': 8, 'requirement_refs': ['job:testing']},
        {'name': 'Python', 'canonical_skill_id': 'language.python', 'category': 'Technical coding', 'competence_score': 7,
         'required_score': 8, 'requirement_refs': []},
        {'name': 'FastAPI', 'canonical_skill_id': None, 'category': 'Technical coding', 'competence_score': 3,
         'required_score': 8, 'requirement_refs': ['job:python']},
        {'name': 'Pydantic', 'canonical_skill_id': None, 'category': 'Technical coding', 'competence_score': None,
         'required_score': 8, 'requirement_refs': ['job:python']}]}
    outcomes = [{'ref': 'job:testing', 'name': 'Testing', 'kind': 'job_skill', 'competence_score': None, 'required_score': 8},
                {'ref': 'job:python', 'name': 'Python', 'canonical_skill_id': 'language.python', 'kind': 'job_skill',
                 'competence_score': 1.2, 'demonstrated_score': 1, 'required_score': 8, 'score_explanation': 'Direct evidence.'},
                {'ref': 'job:docker', 'name': 'Docker', 'kind': 'job_skill', 'competence_score': None, 'required_score': None},
                {'ref': 'interview:1', 'kind': 'interview_preparation'}]
    requirements = [{'ref': 'job:python', 'learning_items': [{'name': 'pytest'}]}]
    testing, python, docker, interview = link_profile(outcomes, profile, requirements)
    assert testing['demonstrated_score'] == 4 and testing['competence_score'] == 5
    assert [skill['name'] for skill in python['profile_skills']] == ['pytest', 'Python', 'FastAPI', 'Pydantic']
    assert python['demonstrated_score'] == 5.25 and python['competence_score'] == 6.5
    assert 'Python (7/10)' in python['score_explanation']
    assert docker['profile_skills'] == [] and docker['competence_score'] is None
    assert 'profile_skills' not in interview

    link_profile(outcomes, profile, requirements)
    assert python['demonstrated_score'] == 5.25
    link_profile(outcomes, {'skills': []})
    assert python['demonstrated_score'] == 1 and python['competence_score'] == 1.2
    assert python['score_explanation'] == 'Direct evidence.'


def test_live_legacy_goals_and_practice_use_weighted_levels_while_history_keeps_the_original_score():
    goal = {'name': 'Python', 'canonical_skill_id': 'language.python', 'item_id': 'python'}
    skills = [
        {'name': 'Python', 'canonical_skill_id': 'language.python', 'category': 'Technical coding',
         'competence_score': 4, 'required_score': 6, 'requirement_refs': ['job:python']},
        {'name': 'FastAPI', 'canonical_skill_id': None, 'category': 'Technical coding',
         'competence_score': 1, 'required_score': 6, 'requirement_refs': ['job:python']}]
    outcome = {**goal, 'ref': 'job:python', 'kind': 'job_skill', 'demonstrated_score': 1, 'required_score': 6}
    result = {'source_snapshot': {'goal': {'skills': [goal]}}, 'job_skill_gaps': [outcome],
              'skill_profile': {'skills': skills}}

    [live] = practised_result(result, {'language.python': 1.5})['job_skill_gaps']
    assert (live['assessed_score'], live['practice_points'], live['demonstrated_score']) == (3, 1, 4)
    [history] = practised_result(result, {}, historical=True)['job_skill_gaps']
    assert history['demonstrated_score'] == 1


class Reviewed(Sources):
    """A selected CV whose review covers its current evidence."""
    def __init__(self, reviewed=True, research=None):
        super().__init__();self.reviewed = reviewed;self.research = research

    async def read(self, service, path, token, params=None):
        value = await super().read(service, path, token, params)
        if service == 'career':
            return {**value, 'research': self.research}
        if path == '/api/v1/cv/cv1':
            return {**value, 'effective_version': 1, 'profile_reviewed_effective_version': 1 if self.reviewed else None}
        return value


def settle(client):
    for _ in range(100):
        state = client.get('/api/v1/assessments/current', headers=H).json()
        if not state['operation'] or state['operation']['status'] in ('succeeded', 'failed'):
            return state
        time.sleep(.01)
    raise AssertionError('operation did not settle')


def evaluate(client):
    """The explicit command behind "Evaluate skills with career goal"."""
    response = client.post('/api/v1/assessments', headers=H, json={'expected_version': workspace_version(client), 'mutation_id': str(uuid4()), 'allow_partial': True})
    assert response.status_code == 202, response.text
    return settle(client)


def test_reading_a_set_goal_and_reviewed_profile_reports_readiness_without_evaluating():
    model = Interpreter()
    with TestClient(create_app(MemoryStore(), Reviewed(), model)) as client:
        first = client.get('/api/v1/assessments/current', headers=H).json()
        assert first['ready'] and first['blocked_by'] is None
        assert first['result'] is None and first['operation'] is None and not first['updating']
        assert first['version'] == 0
    assert model.calls == 0 and model.skill_calls == 0


def test_the_explicit_command_evaluates_once_and_links_profile_skills():
    model = Interpreter()
    with TestClient(create_app(MemoryStore(), Reviewed(), model)) as client:
        state = evaluate(client)
        assert state['operation']['status'] == 'succeeded' and state['stale'] is False
        assert state['result']['skill_profile']['status'] == 'evaluated'
        assert state['result']['job_skill_gaps'][0]['profile_skills'][0]['name'] == 'Python'
        settle(client);settle(client)
    assert model.calls == 1 and model.skill_calls == 1


@pytest.mark.parametrize('sources,reviewed,pending', [
    (Reviewed(), True, False), (Reviewed(reviewed=False), False, False),
    (Reviewed(research={'_id': 'r1', 'version': 1, 'research_status': 'processing'}), True, True)])
def test_context_reports_the_setup_state_for_the_evaluate_banner(sources, reviewed, pending):
    with TestClient(create_app(MemoryStore(), sources, Interpreter())) as client:
        context = client.get('/api/v1/assessments/context', headers=H).json()
    assert (context['ready'], context['cv_reviewed'], context['research_pending']) == (True, reviewed, pending)


def test_context_leaves_setup_state_unknown_until_both_sources_exist():
    class NoGoal(Reviewed):
        async def read(self, service, path, token, params=None):
            return {'ready': False, 'reason': 'Set a Career goal first.'} if service == 'career' else await super().read(service, path, token, params)

    with TestClient(create_app(MemoryStore(), NoGoal(), Interpreter())) as client:
        context = client.get('/api/v1/assessments/context', headers=H).json()
    assert context['ready'] is False and context['cv_reviewed'] is None and context['research_pending'] is None
    assert [(issue['source'], issue['href']) for issue in context['issues']] == [('career', '/career-goal')]


def test_changed_inputs_mark_the_result_stale_until_evaluated_again():
    sources = Reviewed();model = Interpreter()
    with TestClient(create_app(MemoryStore(), sources, model)) as client:
        first = evaluate(client)['result']['id']
        sources.goal = {**sources.goal, 'version': 2, 'target_revision': 2}
        changed = client.get('/api/v1/assessments/current', headers=H).json()
        assert changed['stale'] is True and changed['updating'] is False and changed['result']['id'] == first
        second = evaluate(client)
    assert second['stale'] is False and second['result']['id'] != first and model.calls == 2


def test_dashboard_reads_never_start_a_comparison():
    model = Interpreter()
    with TestClient(create_app(MemoryStore(), Reviewed(), model)) as client:
        assert client.get('/api/v1/assessments/dashboard-source', headers=H).json()['freshness'] == 'missing'
    assert model.calls == 0


SKIPPED = {'cv:item2': {'kind': 'skills', 'text': 'Skills: SQL', 'attribution': 'unknown', 'unscoped_item': True, 'reviewed': True},
           'cv:item2:claim:0': {'kind': 'skill', 'name': 'SQL', 'text': 'SQL', 'attribution': 'unknown', 'source_kind': 'skills', 'reviewed': True}}


def test_a_skill_that_is_only_listed_stays_at_the_mention_ceiling():
    [outcome] = validate_batch(batch(['cv:item2:claim:0'], demonstrated_level=7, required_level=8), [REQUIREMENT], SKIPPED)
    assert (outcome['demonstrated_score'], outcome['required_score']) == (3, 5)
    assert outcome['score_status'] == 'estimated' and outcome['score_confidence'] == 'low'


def test_an_unfinished_review_does_not_hold_the_level_back():
    evidence = {ref: {**record, 'reviewed': False} for ref, record in SKIPPED.items()}
    [outcome] = validate_batch(batch(['cv:item2:claim:0'], demonstrated_level=6, required_level=8), [REQUIREMENT], evidence)
    assert outcome['demonstrated_score'] == 3 and outcome['score_status'] == 'estimated'


def test_team_only_work_stays_unrated_even_after_review():
    evidence = {'cv:item1:claim:1': {**EVIDENCE['cv:item1:claim:1'], 'reviewed': True}}
    [outcome] = validate_batch(batch(['cv:item1:claim:1'], demonstrated_level=6, required_level=8), [REQUIREMENT], evidence)
    assert outcome['demonstrated_score'] is None


def test_a_dimension_the_model_left_out_is_recorded_as_not_judged():
    from app.domain import validate_batch
    from app.schemas import Batch
    output=Batch(outcomes=[{'requirement_ref':'job:1','components':[{'dimension':'capability','status':'uncertain','explanation':'No relevant evidence.','evidence_refs':[]}],
        'recommendation':None,'mapping_method':'unresolved','mapping_reason':'Synthetic.'}])
    requirement={'ref':'job:1','kind':'job_skill','name':'Synthetic skill','required_proficiency':'intermediate','required_experience_months':24}
    result=validate_batch(output,[requirement],{})
    added={c['dimension']:c for c in result[0]['components']}
    assert set(added)=={'capability','proficiency','duration'}
    assert added['proficiency']['status']==added['duration']['status']=='uncertain' and not added['duration']['evidence_refs']
    assert result[0]['match_status']=='uncertain'


def test_repair_feedback_names_the_failing_requirement():
    import pytest
    from app.domain import OutputProblem, validate_batch
    from app.schemas import Batch
    output=Batch(outcomes=[{'requirement_ref':'job:1','components':[{'dimension':'capability','status':'supported','explanation':'Claimed.','evidence_refs':[]}],
        'recommendation':None,'mapping_method':'semantic','mapping_reason':'Synthetic.'}])
    with pytest.raises(OutputProblem) as error:validate_batch(output,[{'ref':'job:1','kind':'job_skill'}],{})
    assert "'job:1'" in error.value.feedback and 'capability' in error.value.feedback


def test_a_reviewed_cv_level_is_reused_until_a_declaration_explains_the_skill():
    from app.competence import evidence_level, role_level
    record = {'kind': 'skill', 'attribution': 'personal', 'source_kind': 'project', 'reviewed': True}
    declaration = {'kind': 'user_declaration', 'attribution': 'personal'}
    assert evidence_level([record]) == 3
    assert evidence_level([{**record, 'cv_level': 4.5}], 8) == 4.5
    assert evidence_level([{**record, 'cv_level': 8}], 5) == 8
    assert evidence_level([{**record, 'cv_level': 8, 'reviewed': False}], 7) == 6
    assert evidence_level([record, {'attribution': 'team', 'cv_level': 9, 'reviewed': True}], 5) == 5
    assert evidence_level([{**record, 'cv_level': 4.5}, declaration], 7.2) == 7.2
    assert evidence_level([{**record, 'cv_level': 4.5}, declaration], 2.5) == 2.5
    assert evidence_level([{**record, 'cv_level': 4.5}, declaration]) == 4.5
    assert evidence_level([{'attribution': 'team', 'cv_level': 9, 'reviewed': True}], 9) is None
    assert role_level({}) == 5 and role_level({'required_proficiency': 'advanced'}) == 7
    assert role_level({'competence_target': {'level': 3}}) == 3


def test_cv_skill_level_reaches_the_evidence_record():
    import asyncio
    from app.inputs import capture
    from tests.test_assessment import Sources
    sources = Sources()
    claim = {'name': 'Python', 'attribution': 'personal', 'assistance': 'unknown', 'proficiency': None, 'experience_months': None,
             'support_uncertain': False, 'evidence_type': 'explicit', 'evidence': []}
    sources.source['items'] = [{'id': 'item1', 'kind': 'project', 'title': 'Project', 'description': 'Used Python.', 'provenance': 'explicit',
        'evidence': [], 'removed': False, 'skill_claims': [
            {**claim, 'skill_level': {'level': 3.5, 'status': 'rated', 'rationale': 'Guided use.', 'source': 'review', 'evidence': []}},
            {**claim, 'name': 'SQL', 'skill_level': {'level': None, 'status': 'uncertain', 'rationale': 'Conflict.', 'source': 'review', 'evidence': []}},
            {**claim, 'name': 'Go'}]}]
    evidence = asyncio.run(capture(sources, asyncio.run(sources.account('synthetic'))))['evidence']
    assert [evidence[f'cv:item1:claim:{i}']['cv_level'] for i in range(3)] == [3.5, None, None]
