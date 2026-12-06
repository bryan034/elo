"""Sub-skills: the agent names and ranks them, elo gives them identities, targets and dedupes them."""
import json
import pytest
from pydantic import ValidationError
from app.ai.adapter import AIAdapter
from app.ai.config import AISettings
from app.ai.contracts import AIInput
from app.ai.jd_contracts import ExtractedJD, SkillEdits, apply_edits
from app.domain.competence import calibrated_goal, sub_skill_targets, target_for
from app.domain.goal_changes import revise
from app.domain.review import prepare
from app.domain.sub_skills import settle
from app.repositories.goals import now
from app.schemas.analysis import CareerGoal, SubSkill, TargetSkill
from app.schemas.jd import JDExtraction, ReviewSkill
from app.workflows.opportunity.domain import rating_skills
from app.ai.opportunity_contracts import research_question, research_prompt
from elo_shared.skill_tree import MAX_SUB_SKILLS, priority_points, weights

OWNER = '11111111-1111-4111-8111-111111111111'
PYTHON_SUBS = [{'name': 'Functions', 'importance': 'essential'}, {'name': 'OOP', 'importance': 'important'},
               {'name': 'Pydantic', 'importance': 'important'}, {'name': 'Alembic', 'importance': 'supporting'}]


def extracted(name='Python', sub_skills=(), **values):
    return {'name': name, 'category': 'Technical', 'priority': 'required', 'origin': 'employer', 'evidence': f'{name} is required.',
            'priority_evidence': f'{name} is required.', 'sub_skills': list(sub_skills), **values}


def job(*skills):
    return ExtractedJD.model_validate({'role': 'Analyst', 'field': 'Data', 'company': 'Example', 'skills': list(skills)})


def prepared(*skills, previous=None, extracted_content=True):
    content = job(*skills).to_domain() if extracted_content else JDExtraction.model_validate({'role': 'Analyst', 'field': 'Data', 'company': 'Example', 'skills': list(skills)})
    return prepare(content, previous, extracted=extracted_content)


def stored_goal(content, **values):
    skills = [{**skill.model_dump(), 'version': 1} for skill in content.skills]
    return CareerGoal.model_validate({'_id': '0' * 24, 'user_id': OWNER, 'version': 1, 'skill_mapping_version': 'skills-v1', 'created_at': now(),
        'updated_at': now(), 'target_type': 'specific_job', 'field': 'Data', 'role': 'Analyst', 'skills': skills,
        'requirements_source': 'pasted_jd', 'generation_version': 'test', 'readiness': 'pending', **values})


def names(skill):
    return [sub.name for sub in skill.sub_skills]


def test_provider_sub_skills_get_numbered_ids_canonical_ids_and_targets_from_the_parent():
    result = prepared(extracted(sub_skills=PYTHON_SUBS))
    python = result.skills[0]
    assert [(s.item_id, s.name, s.importance) for s in python.sub_skills] == [
        ('sub-1', 'Functions', 'essential'), ('sub-2', 'OOP', 'important'), ('sub-3', 'Pydantic', 'important'), ('sub-4', 'Alembic', 'supporting')]
    level = python.competence_target.level
    assert [s.competence_target.level for s in python.sub_skills] == [level, level - 1, level - 1, level - 2]
    assert {s.competence_target.basis for s in python.sub_skills} == {python.competence_target.basis}
    assert python.sub_skills[0].competence_target.explanation == 'Essential part of Python for this role, so it targets the role’s level.'
    assert python.sub_skills[1].competence_target.explanation == 'Important part of Python for this role, so it targets one level below.'
    assert python.sub_skills[3].competence_target.explanation == 'Supporting part of Python for this role, so it targets two levels below.'


@pytest.mark.parametrize('supplied', [False, True])
def test_goal_derives_weights_when_loading_legacy_or_supplied_values(supplied):
    goal = stored_goal(prepared(extracted(sub_skills=PYTHON_SUBS)))
    data = goal.model_dump(by_alias=True)
    skill = data['skills'][0]
    skill.pop('importance_points')
    for sub in skill['sub_skills']:
        sub.pop('weight')
    if supplied:
        skill['importance_points'] = 'client value'
        for sub in skill['sub_skills']:
            sub['weight'] = 2

    expected = weights([sub['importance'] for sub in skill['sub_skills']])
    for parsed in (CareerGoal.model_validate(data).skills[0], ReviewSkill.model_validate(skill)):
        actual = [sub.weight for sub in parsed.sub_skills]
        assert actual == expected
        assert sum(actual) == pytest.approx(1, abs=0.0002)
        assert parsed.importance_points == priority_points(parsed.priority)


def test_canonical_ids_resolve_from_the_registry_and_otherwise_stay_unset():
    skill = prepared(extracted(sub_skills=[{'name': 'SQL', 'importance': 'essential'}, {'name': 'Functions', 'importance': 'important'}])).skills[0]
    assert [(s.name, s.canonical_skill_id is not None) for s in skill.sub_skills] == [('SQL', True), ('Functions', False)]


@pytest.mark.parametrize('parent,expected', [(2, (2, 2)), (3, (3, 3)), (4, (3, 4)), (6, (4, 6))])
def test_sub_skill_targets_never_drop_below_basic_understanding(parent, expected):
    skill = ReviewSkill(name='Python', category='Technical', priority='required', origin='employer', sub_skills=[
        {'item_id': 'sub-1', 'name': 'Alembic', 'importance': 'supporting'}, {'item_id': 'sub-2', 'name': 'OOP', 'importance': 'essential'}])
    target = target_for(skill, None, JDExtraction(role='Analyst', field=None, company=None, skills=[skill])).model_copy(update={'level': parent})
    subs = sub_skill_targets(skill, target)
    assert tuple(s.competence_target.level for s in subs) == expected
    offset = parent - expected[0]
    assert ('targets the role’s level', 'one level below', 'two levels below')[offset] in subs[0].competence_target.explanation


def test_within_a_skill_repeats_by_name_or_canonical_id_are_dropped_keeping_the_first():
    skill = prepared(extracted(sub_skills=[
        {'name': 'Functions', 'importance': 'essential'}, {'name': '  functions ', 'importance': 'supporting'},
        {'name': 'SQL', 'importance': 'important'}, {'name': 'Structured Query Language', 'importance': 'supporting'}])).skills[0]
    assert names(skill) == ['Functions', 'SQL'] and [s.item_id for s in skill.sub_skills] == ['sub-1', 'sub-2']


def test_across_the_goal_the_first_sub_skill_stays_and_goal_skill_names_are_never_sub_skills():
    result = prepared(extracted(sub_skills=[{'name': 'Functions', 'importance': 'essential'}, {'name': 'Git', 'importance': 'supporting'}]),
                      extracted('Java', sub_skills=[{'name': 'functions', 'importance': 'essential'}, {'name': 'Streams', 'importance': 'important'}]),
                      extracted('Git'))
    assert [names(s) for s in result.skills] == [['Functions'], ['Streams'], []]


def test_sub_skills_are_capped_for_the_provider_and_stored_skill():
    many = [{'name': f'Part {i}', 'importance': 'supporting'} for i in range(MAX_SUB_SKILLS + 1)]
    with pytest.raises(ValidationError):
        job(extracted(sub_skills=many))
    with pytest.raises(ValidationError):
        ReviewSkill(name='Python', category='Technical', priority='required', origin='employer',
                    sub_skills=[{'item_id': f'sub-{i}', 'name': f'Part {i}', 'importance': 'supporting'} for i in range(MAX_SUB_SKILLS + 1)])


@pytest.mark.parametrize('sub', [{'name': 'Functions', 'importance': 'critical'}, {'name': 'Functions'}, {'name': '', 'importance': 'essential'}])
def test_importance_values_and_names_are_validated(sub):
    with pytest.raises(ValidationError):
        job(extracted(sub_skills=[sub]))


def test_stored_sub_skills_must_be_distinct_with_distinct_ids():
    base = {'name': 'Python', 'category': 'Technical', 'priority': 'required', 'origin': 'employer'}
    one = {'item_id': 'sub-1', 'name': 'Functions', 'importance': 'essential'}
    for second in ({**one, 'name': 'OOP'}, {**one, 'item_id': 'sub-2'}):
        with pytest.raises(ValidationError):
            TargetSkill(**base, sub_skills=[one, second])
    with pytest.raises(ValidationError):
        SubSkill(item_id='sub-1', name='Functions', importance='crucial')


def test_existing_goals_without_sub_skills_load_and_keep_their_behaviour():
    skill = TargetSkill(name='Python', category='Technical', priority='required', origin='employer')
    assert skill.sub_skills == []
    goal = CareerGoal.model_validate({'_id': '0' * 24, 'user_id': OWNER, 'version': 1, 'skill_mapping_version': 'skills-v1', 'created_at': now(),
        'updated_at': now(), 'target_type': 'specific_job', 'field': 'Data', 'role': 'Analyst', 'skills': [skill.model_dump(exclude={'sub_skills'})],
        'requirements_source': 'pasted_jd', 'generation_version': 'test', 'readiness': 'pending'})
    calibrated = calibrated_goal(goal)
    assert calibrated.skills[0].sub_skills == [] and calibrated.skills[0].competence_target.level == target_for(goal.skills[0], None, goal).level


def test_calibration_recomputes_sub_skill_targets_from_the_new_parent_target():
    goal = revise(None, CareerGoal.model_validate({'_id': '0' * 24, 'user_id': OWNER, 'version': 1, 'skill_mapping_version': 'skills-v1',
        'created_at': now(), 'updated_at': now(), 'target_type': 'specific_job', 'field': 'Data', 'role': 'Analyst',
        'skills': [{'name': 'Python', 'category': 'Technical', 'priority': 'required', 'origin': 'employer', 'item_id': 'p',
                    'sub_skills': [{'item_id': 'sub-1', 'name': 'Functions', 'importance': 'essential',
                                    'competence_target': {'level': 1, 'basis': 'inferred', 'explanation': 'stale'}}]}],
        'requirements_source': 'pasted_jd', 'generation_version': 'test', 'readiness': 'pending'}), 'jd', now())[0]
    senior = goal.model_copy(update={'seniority_level': 'Senior'})
    python = calibrated_goal(senior).skills[0]
    assert python.sub_skills[0].competence_target.level == python.competence_target.level != 1


def test_user_edits_keep_sub_skills_and_ids_when_the_name_is_unchanged_and_ignore_sent_importance():
    first = prepared(extracted(sub_skills=PYTHON_SUBS))
    sent = first.model_dump(mode='json')
    skill = sent['skills'][0]
    skill['priority'] = 'preferred'
    skill['sub_skills'] = [{**skill['sub_skills'][3], 'importance': 'essential'}, {'item_id': 'sub-9', 'name': 'Hacked', 'importance': 'essential'}]
    edited = prepare(JDExtraction.model_validate(sent), first)
    assert [(s.item_id, s.name, s.importance) for s in edited.skills[0].sub_skills] == [
        (s.item_id, s.name, s.importance) for s in first.skills[0].sub_skills]
    assert edited.skills[0].priority == 'preferred'
    assert edited.skills[0].sub_skills[0].competence_target.level == first.skills[0].sub_skills[0].competence_target.level


def test_a_renamed_skill_drops_its_sub_skills_and_new_user_skills_have_none():
    first = prepared(extracted(sub_skills=PYTHON_SUBS))
    sent = first.model_dump(mode='json')
    sent['skills'][0]['name'] = 'Python 3'
    sent['skills'].append({'name': 'Excel', 'category': 'Technical', 'priority': 'preferred', 'origin': 'user_declaration', 'evidence': 'I use Excel.',
                           'sub_skills': [{'item_id': 'sub-1', 'name': 'Pivots', 'importance': 'essential'}]})
    edited = prepare(JDExtraction.model_validate(sent), first)
    assert [names(s) for s in edited.skills] == [[], []]


def test_a_user_skill_that_repeats_a_sub_skill_name_removes_that_sub_skill():
    first = prepared(extracted(sub_skills=PYTHON_SUBS))
    sent = first.model_dump(mode='json')
    sent['skills'].append({'name': 'OOP', 'category': 'Technical', 'priority': 'preferred', 'origin': 'user_declaration', 'evidence': 'I know OOP.'})
    assert names(prepare(JDExtraction.model_validate(sent), first).skills[0]) == ['Functions', 'Pydantic', 'Alembic']


def test_chat_edit_proposals_number_and_dedupe_sub_skills_against_the_kept_skills():
    first = prepared(extracted(sub_skills=PYTHON_SUBS))
    proposals = apply_edits(SkillEdits.model_validate({'keep': ['0'], 'add': [extracted('Java', sub_skills=[
        {'name': 'oop', 'importance': 'important'}, {'name': 'Streams', 'importance': 'essential'}], origin='generated_guidance', priority='suggested',
        evidence=None, priority_evidence=None)]}), first.skills)
    assert [names(s) for s in proposals] == [['Functions', 'OOP', 'Pydantic', 'Alembic'], ['Streams']]
    assert proposals[1].sub_skills[0].item_id == 'sub-1'


def test_versioning_keeps_sub_skill_ids_by_name_and_ignores_recomputed_targets():
    previous = revise(None, stored_goal(prepared(extracted(sub_skills=PYTHON_SUBS))), 'jd', now())[0]
    unchanged, _ = revise(previous, stored_goal(prepared(extracted(sub_skills=PYTHON_SUBS))), 'review', now())
    assert unchanged is None
    reordered = stored_goal(prepared(extracted(sub_skills=[PYTHON_SUBS[1], PYTHON_SUBS[0], {'name': 'Typing', 'importance': 'supporting'}])))
    revised, _ = revise(previous, reordered, 'review', now())
    python = revised.skills[0]
    assert {s.name: s.item_id for s in python.sub_skills} == {'OOP': 'sub-2', 'Functions': 'sub-1', 'Typing': 'sub-5'}
    assert python.version == 2 and revised.changes[-1].skills[0].fields == ['sub_skills']


def test_priority_changes_track_priority_without_the_derived_points():
    previous = revise(None, stored_goal(prepared(extracted(sub_skills=PYTHON_SUBS))), 'jd', now())[0]
    data = previous.model_dump(by_alias=True)
    data['skills'][0]['priority'] = 'preferred'
    revised, _ = revise(previous, CareerGoal.model_validate(data), 'review', now())
    assert revised.skills[0].importance_points == 2
    assert revised.changes[-1].skills[0].fields == ['priority']


def instructions(**request):
    adapter = AIAdapter(AISettings(enabled=True, model='synthetic', api_key='synthetic', base_url='https://example.test/v1',
                                   response_mode='json_schema_strict', context_tokens=16384, timeout_seconds=45), None)
    payload = adapter._payload(AIInput(**request))
    return payload, payload['messages'][0]['content']


def test_the_provider_contract_describes_sub_skills_and_every_skill_prompt_asks_for_them():
    payload, _ = instructions(stage='jd_extraction', source_text='Python is required.')
    schema = payload['response_format']['json_schema']['schema']['$defs']
    description = schema['ExtractedSkill']['properties']['sub_skills']['description']
    assert 'someone can explain' in description and 'essential' in description and 'near-synonym' in description
    assert set(schema['ExtractedSubSkill']['properties']) == {'name', 'importance'}
    assert schema['ExtractedSubSkill']['properties']['importance']['enum'] == ['essential', 'important', 'supporting']
    for request in ({'stage': 'jd_extraction', 'source_text': 'Python is required.'}, {'stage': 'role_guidance', 'context': '{"role":"Analyst"}'},
                    {'stage': 'workspace_chat', 'context': '{"career_goal":{}}', 'conversation': [{'role': 'user', 'content': 'Add Python.'}]}):
        text = instructions(**request)[1]
        assert 'sub_skills' in text and 'near-synonym' in text and "Form each skill's learning_items from its sub-skills" in text


def test_discovery_recommendations_carry_sub_skills_and_their_prompt_asks_for_them():
    from app.schemas.discovery import RecommendedSkill
    assert RecommendedSkill.model_json_schema()['properties']['sub_skills']['maxItems'] == MAX_SUB_SKILLS
    assert 'sub_skills' in instructions(stage='discovery_summary', context='{}')[1]


def test_learning_items_are_formed_from_sub_skills():
    description = ExtractedJD.model_json_schema()['$defs']['ExtractedSkill']['properties']['learning_items']['description']
    assert 'sub-skills' in description and 'essential' in description


def test_opportunity_ratings_receive_sub_skills_and_are_told_to_weigh_them_by_importance():
    goal = stored_goal(prepared(extracted(sub_skills=PYTHON_SUBS), extracted('Git')))
    rated = rating_skills(goal)
    assert [(sub['name'], sub['importance']) for sub in rated[0]['sub_skills']][:2] == [('Functions', 'essential'), ('OOP', 'important')]
    assert rated[1]['sub_skills'] == []
    lines = research_question({'role': 'Analyst'}, 2026, rated).splitlines()
    assert 'S1 Python sub-skills: Functions [essential]; OOP [important]; Pydantic [important]; Alembic [supporting]' in lines
    assert 'S2 Git' in lines
    prompt = research_prompt(['interview_intelligence'], rated)
    assert 'weighing essential ones most' in prompt and 'depth and examples from its sub-skills' in prompt


def test_settle_numbers_around_kept_ids():
    skills = settle([{'name': 'Python', 'sub_skills': [{'item_id': 'sub-2', 'name': 'A1', 'importance': 'essential'},
                                                        {'name': 'B1', 'importance': 'important'}, {'item_id': 'sub-2', 'name': 'C1', 'importance': 'supporting'}]}])
    assert [s['item_id'] for s in skills[0]['sub_skills']] == ['sub-2', 'sub-1', 'sub-3']
