"""Role targets on the shared understanding scale."""
from datetime import timedelta
from types import SimpleNamespace as NS

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.v1.assessment_input import router as assessment_router
from app.api.v1.dependencies import owner, plan
from app.api.v1.goals import router as goals_router
from app.api.v1.workspace import router as workspace_router
from app.domain.competence import calibrated_goal, target_for
from app.repositories.goals import now
from app.schemas.analysis import CareerGoal
from app.schemas.jd import GoalContent, JDExtraction, ReviewSkill


def skill(name='Tessera mapping', **values):
    return ReviewSkill(**{'name': name, 'category': 'Technical', 'priority': 'required', 'origin': 'employer', **values})


def goal(role='Facet Analyst', seniority=None, employment='unknown', skills=(), company=None, field=None):
    return JDExtraction(role=role, field=field, company=company, seniority_level=seniority, employment_type=employment, skills=list(skills))


def targeted(target_type, skills=()):
    return GoalContent(**goal(skills=skills).model_dump(), _id='0' * 24, version=1, target_type=target_type, generation=None)


def guidance(name='Tessera mapping', **values):
    return skill(name, **{'priority': 'suggested', 'origin': 'generated_guidance', **values})


@pytest.mark.parametrize('role,seniority,employment,levels', [
    ('Facet Analyst', None, 'unknown', (7, 5, 4)),
    ('Facet Analyst', None, 'internship', (7, 5, 4)),
    ('Facet Analyst Intern', None, 'unknown', (7, 5, 4)),
    ('Graduate Facet Analyst', None, 'full_time', (7, 5, 4)),
    ('Facet Analyst', 'Mid-level', 'full_time', (8, 6, 5)),
    ('Facet Analyst', 'Senior', 'full_time', (9, 7, 6)),
    ('Senior Facet Analyst', None, 'full_time', (9, 7, 6)),
    ('Lead Facet Analyst', None, 'unknown', (9, 7, 6)),
    ('Staff Facet Analyst', None, 'unknown', (9, 7, 6)),
    ('Principal Facet Analyst', None, 'unknown', (9, 7, 6)),
    ('Facet Director', None, 'unknown', (9, 7, 6)),
])
def test_targets_spread_across_centrality_tiers_at_every_role_band(role, seniority, employment, levels):
    skills = [
        skill(centrality='core'),
        skill('Facet indexing', centrality='supporting'),
        skill('Layer checking', priority='preferred', centrality='peripheral'),
    ]
    calibrated = calibrated_goal(goal(role, seniority, employment, skills))
    assert tuple(s.competence_target.level for s in calibrated.skills) == levels
    assert all(s.competence_target.basis == 'inferred' for s in calibrated.skills)
    assert all('weighed it from the role' in s.competence_target.explanation for s in calibrated.skills)


def test_priority_adds_no_depth_to_a_supporting_skill():
    priorities = ('required', 'preferred', 'unspecified', 'suggested', 'conflicting')
    assert [target_for(skill(priority=p, centrality='supporting'), goal=goal()).level for p in priorities] == [5] * len(priorities)


def test_experience_weights_keep_their_month_boundaries():
    assert [target_for(skill(required_experience_months=m), goal=goal()).level
            for m in (0, 11, 12, 36, 37)] == [6, 6, 7, 7, 8]


def test_unrated_skills_without_centrality_count_as_supporting():
    target = target_for(skill(priority='suggested', origin='generated_guidance'), goal=goal())
    assert target.level == 5 and 'a supporting skill' in target.explanation


DUTIES_NOTE = 'How central this skill is follows the job description’s duties.'


@pytest.mark.parametrize('centrality,rating,level', [
    ('peripheral', 'core', 4), ('supporting', 'core', 5), ('core', 'supporting', 7), ('core', 'peripheral', 7), ('supporting', 'peripheral', 5),
])
def test_a_specific_job_follows_duty_centrality_over_a_higher_or_lower_research_tier(centrality, rating, level):
    listed = skill(priority='preferred', centrality=centrality)
    for job in (None, goal(), targeted('specific_job')):
        target = target_for(listed, report(rating), job)
        assert (target.level, target.tier) == (level, centrality)
        assert target.explanation.startswith(f'{DUTIES_NOTE} Interviews test scripting.')
        assert target.rating_reason == f'{DUTIES_NOTE} Interviews test scripting.'


def test_an_agreeing_research_tier_adds_no_duties_note():
    target = target_for(skill(centrality='core'), report('core'), goal())
    assert target.rating_reason == 'Interviews test scripting.' and DUTIES_NOTE not in target.explanation


def test_a_saved_rating_sets_the_tier_of_a_job_skill_without_centrality():
    listed = skill(priority='preferred')
    assert target_for(listed, goal=goal()).level == 5
    assert target_for(listed, report('core'), goal()).level == 7
    assert target_for(listed, report('core', status='partial'), goal()).level == 7
    assert target_for(listed, report('peripheral'), goal()).level == 4
    assert target_for(listed, report('core', expired=True), goal()).level == 7


def test_exploration_takes_the_higher_of_research_and_centrality():
    exploring = targeted('career_exploration')
    low = guidance(centrality='peripheral')
    assert target_for(low, goal=exploring).level == 4
    raised = target_for(low, report('core'), exploring)
    assert (raised.level, raised.tier) == (7, 'core') and DUTIES_NOTE not in raised.explanation
    assert target_for(low, report('core', expired=True), exploring).level == 7
    assert target_for(guidance(centrality='core'), report('peripheral'), exploring).level == 7


@pytest.mark.parametrize('research', [False, True])
def test_required_lifts_peripheral_to_supporting(research):
    listed = skill(centrality=None if research else 'peripheral')
    rating = report('peripheral') if research else None
    target = target_for(listed, rating, goal())
    assert target.level == 5
    assert 'treated as a supporting skill because the employer requires it' in target.explanation
    judged = listed.model_copy(update={'priority_origin': 'generated_guidance'})
    assert target_for(judged, rating, goal()).level == 4


def test_weights_add_up_and_clamp_at_the_top_of_the_scale():
    senior = goal('Senior Facet Analyst', employment='full_time')
    assert target_for(skill(centrality='core', required_experience_months=24), goal=senior).level == 10
    assert target_for(skill(centrality='core', required_experience_months=60), report(name='Layer checking'), senior).level == 10
    assert target_for(skill(priority='unspecified'), report('peripheral'), senior).level == 6


@pytest.mark.parametrize('wording', ['Expert Tessera mapping', 'Advanced Tessera mapping', 'Basic Tessera mapping'])
def test_wording_without_a_required_proficiency_sets_no_bound(wording):
    target = target_for(skill(evidence=wording, context=wording, priority='preferred', centrality='peripheral'), goal=goal())
    assert (target.level, target.basis) == (4, 'inferred')
    assert 'The job description asks' not in target.explanation


@pytest.mark.parametrize('proficiency,wording,level', [
    ('beginner', 'Expert Tessera mapping', 3),
    ('intermediate', 'Advanced Tessera mapping', 5),
    ('advanced', 'Basic Tessera mapping', 7),
    ('expert', 'Basic Tessera mapping', 9),
])
def test_structured_proficiency_alone_sets_the_bound(proficiency, wording, level):
    target = target_for(skill(evidence=wording, required_proficiency=proficiency, priority='preferred',
                              centrality='peripheral'), goal=goal())
    assert (target.level, target.basis) == (level, 'job_description')


def test_a_floor_already_met_keeps_the_weighted_basis():
    target = target_for(skill(required_proficiency='intermediate'), goal=goal())
    assert (target.level, target.basis) == (5, 'inferred')


@pytest.mark.parametrize('origin', ['user_declaration', 'generated_guidance', 'market_research'])
def test_only_employer_skills_state_a_bound(origin):
    target = target_for(skill(evidence='Expert Tessera mapping', required_proficiency='expert', origin=origin), goal=goal())
    assert (target.level, target.basis) == (5, 'inferred')


def report(tier=None, *, name='Tessera mapping', cited=('f1',), expired=False, status='completed', findings=None):
    findings = findings or [finding(1, 'Teams use Tessera mapping daily.', ['source1'])]
    categories = {}
    for category, fact in findings if isinstance(findings[0], tuple) else [('internship_insights', f) for f in findings]:
        categories.setdefault(category, NS(status='completed', findings=[])).findings.append(fact)
    ratings = [NS(skill=name, tier=tier, rationale='Interviews test scripting.', finding_ids=list(cited))] if tier else []
    sources = {s for result in categories.values() for f in result.findings for s in f.source_ids}
    return NS(intelligence=NS(status=status, expires_at=now() + timedelta(days=-1 if expired else 1),
                              categories=categories, skill_levels=ratings),
              sources=[NS(source_id=s, url=f'https://example.test/{s}') for s in sorted(sources)])


def finding(index, value, sources):
    return NS(finding_id=f'f{index}', source_ids=list(sources), value=value, scope='exact', confidence='medium',
              conflict_group=None, evidence_type='candidate_reported')


def test_any_research_mention_adds_one_level_and_cites_its_sources():
    wide = report(findings=[finding(1, 'Tessera mapping is used across teams.', ['a', 'b']), finding(2, 'Most staff write tessera mapping.', ['c'])])
    target = target_for(skill(), wide, goal())
    assert (target.level, target.basis) == (6, 'research') and len(target.source_urls) == 3
    probed = report(findings=[('interview_intelligence', finding(1, 'Interviewers ask Tessera mapping questions.', ['a']))])
    assert target_for(skill(), probed, goal()).level == 6
    assert target_for(skill('Facet indexing'), probed, goal()).level == 5


@pytest.mark.parametrize('change', [
    {'value': 'Tessera mapping is not needed.'}, {'scope': 'related_role'}, {'confidence': 'low'},
    {'confidence': 'insufficient_evidence'}, {'evidence_type': 'inferred'}, {'conflict_group': 'contradiction'},
])
def test_unsupported_mentions_cannot_raise_an_unrated_skill(change):
    research = report()
    fact = research.intelligence.categories['internship_insights'].findings[0]
    vars(fact).update(change)
    target = target_for(skill(), research, goal())
    assert (target.level, target.basis, target.source_urls) == (5, 'inferred', [])


def test_research_signals_match_the_skill_name_as_a_phrase_but_not_lookalike_words():
    named = report(findings=[('interview_intelligence', finding(1, 'Interviews test tessera mapping live.', ['a']))])
    assert target_for(skill('Tessera mapping'), named, goal()).level == 6
    symbol = report(findings=[('interview_intelligence', finding(1, 'Expect Flake++ questions.', ['a']))])
    assert target_for(skill('Flake++'), symbol, goal()).level == 6
    assert target_for(skill('Flake'), symbol, goal()).level == 5
    lookalike = report(findings=[('interview_intelligence', finding(1, 'Facet indexing is assessed.', ['a']))])
    assert target_for(skill('Facet index'), lookalike, goal()).level == 5
    reworded = report(findings=[('interview_intelligence', finding(1, 'Candidates map tesserae live.', ['a']))])
    assert target_for(skill('Tessera mapping'), reworded, goal()).level == 5


def test_a_research_rating_counts_once_and_keeps_its_sources_and_rationale():
    target = target_for(skill(), report('peripheral'), goal())
    assert (target.level, target.basis) == (5, 'research') and target.source_urls == ['https://example.test/source1']
    assert target.rating_reason == 'Interviews test scripting.'
    assert target.explanation.startswith('Interviews test scripting. Pip weighed it from the role: treated as a supporting skill')
    uncited = target_for(skill(), report('core', cited=()), goal())
    assert (uncited.level, uncited.basis) == (7, 'inferred') and uncited.rating_reason == 'Interviews test scripting.'


def test_an_employer_floor_binds_even_for_core_skills():
    target = target_for(skill(required_proficiency='expert'), report('core'), goal())
    assert (target.level, target.basis) == (9, 'job_description')


@pytest.mark.parametrize('centrality,level,reason', [
    ('core', 7, 'main duties rely on this skill'), ('supporting', 5, 'duties use this skill regularly'),
])
@pytest.mark.parametrize('priority', ['required', 'preferred'])
def test_a_basic_requirement_never_caps_a_skill_the_duties_use(centrality, level, reason, priority):
    target = target_for(skill(centrality=centrality, priority=priority, required_proficiency='beginner'), goal=goal())
    assert (target.level, target.basis) == (level, 'inferred')
    assert target.explanation.startswith('The job description asks only for basic understanding to apply, but the role’s '
                                         f'{reason}, so the target follows the role.')


@pytest.mark.parametrize('priority,level', [('preferred', 3), ('required', 4)])
def test_a_basic_requirement_caps_a_peripheral_skill_higher_when_required(priority, level):
    target = target_for(skill(priority=priority, centrality='peripheral', required_proficiency='beginner'), goal=goal('Senior Facet Analyst'))
    assert (target.level, target.basis) == (level, 'job_description')
    assert target.explanation.startswith(f'The job description asks only for basic understanding, so the target stops at {level}.')


def test_the_estimate_names_the_employment_type_inferred_by_research():
    research = report('core', name='Facet indexing')
    research.intelligence.employment_type = 'internship'
    target = target_for(skill(), research, goal())
    assert target.level == 6 and 'internship' in target.explanation and not any(ch.isdigit() for ch in target.explanation)


def test_long_stored_rationale_keeps_the_employer_bound_first():
    research = report('supporting')
    research.intelligence.skill_levels[0].rationale = 'Candidate interview feedback. ' * 25
    target = target_for(skill(centrality='peripheral', required_proficiency='beginner'), research, goal(employment='internship'))
    assert (target.level, target.basis) == (4, 'job_description')
    bound = f'The job description asks only for basic understanding, so the target stops at 4. {DUTIES_NOTE}'
    assert target.explanation.startswith(bound) and target.rating_reason.startswith(bound)
    assert len(target.explanation) <= 600 and target.explanation.endswith('…')


def test_a_research_rating_explains_the_employer_demand_examples_and_reason():
    research = report('core', findings=[('interview_intelligence', finding(1, 'Interviewers asked candidates to debug a Tessera mapping script.', ['a', 'b']))])
    rating = research.intelligence.skill_levels[0]
    rating.employer_demand = 'Write and maintain Tessera mapping services independently.'
    rating.reported_examples = [NS(text='Candidates were asked to debug a Tessera mapping script live.', finding_id='f1'),
                                NS(text='Not in this report.', finding_id='missing')]
    target = target_for(skill(), research, goal())
    assert target.employer_demand == 'Write and maintain Tessera mapping services independently.'
    assert [(e.text, e.source_url) for e in target.reported_examples] == [('Candidates were asked to debug a Tessera mapping script live.', 'https://example.test/a')]
    assert target.rating_reason == 'Interviews test scripting.' and target.explanation.startswith('Interviews test scripting.')
    old = report('core'); target = target_for(skill(), old, goal())
    assert (target.employer_demand, target.reported_examples, target.rating_reason) == (None, [], 'Interviews test scripting.')


@pytest.mark.parametrize('research,level', [(report('core', status='failed'), 5),
                                            (report('core', name='Facet indexing'), 6), (None, 5)])
def test_without_a_finished_rating_the_weights_still_set_the_target(research, level):
    assert target_for(skill(), research, goal()).level == level


def test_ratings_saved_before_tiers_drop_their_model_level():
    from app.schemas.opportunity import SkillLevelRating
    legacy = SkillLevelRating.model_validate({'skill': 'Layer checking', 'level': 9, 'rationale': 'Rated before tiers.'})
    assert legacy.tier == 'supporting' and 'level' not in legacy.model_dump()


def test_current_goal_enrichment_keeps_saved_goal_and_source_provenance_intact():
    saved = goal(skills=[skill(evidence='Tessera mapping')])
    current = calibrated_goal(saved, report('core'))
    assert current.skills[0].competence_target.level == 7
    assert saved.skills[0].competence_target is None
    assert current.skills[0].evidence == saved.skills[0].evidence


def test_saving_recomputes_targets_only_for_changed_inputs():
    from app.domain.review import prepare
    before = prepare(goal(skills=[skill(item_id='a', centrality='peripheral'), skill('Layer checking', item_id='b')]), extracted=False, map_skills=False)
    edited = before.model_copy(update={'skills': [before.skills[0].model_copy(update={'priority': 'unspecified'}), before.skills[1]]})
    after = prepare(edited, before, map_skills=False)
    assert [s.competence_target.level for s in before.skills] == [5, 5]
    assert after.skills[0].competence_target.level == 4 and after.skills[1].competence_target == before.skills[1].competence_target
    retitled = prepare(before.model_copy(update={'seniority_level': 'Senior'}), before, map_skills=False)
    assert [s.competence_target.level for s in retitled.skills] == [7, 7]
    employer = prepare(before.model_copy(update={'company': 'Example Facet Works'}), before, map_skills=False)
    assert [s.competence_target.level for s in employer.skills] == [5, 5]


def test_an_unchanged_skill_saved_without_a_target_is_rated_on_save():
    from app.domain.review import prepare
    before = prepare(goal(skills=[skill(item_id='a')]), extracted=False, map_skills=False)
    unrated = before.model_copy(update={'skills': [before.skills[0].model_copy(update={'competence_target': None})]})
    after = prepare(unrated, unrated, map_skills=False)
    assert after.skills[0].competence_target is not None and after.skills[0].competence_target.level == 5


def test_judged_importance_survives_saving_without_lifting_peripheral():
    from app.domain.review import prepare
    judged = skill('Facet indexing', origin='generated_guidance', priority_origin='generated_guidance', centrality='peripheral')
    saved = prepare(goal(skills=[skill(evidence='Tessera mapping required', priority_evidence='Tessera mapping required', centrality='peripheral'), judged]), extracted=True, map_skills=False)
    stated, inferred = saved.skills
    assert (stated.priority_origin, inferred.priority_origin, inferred.priority) == ('employer', 'generated_guidance', 'required')
    assert (stated.competence_target.level, inferred.competence_target.level) == (5, 4)
    assert 'treated as a supporting skill' in stated.competence_target.explanation
    assert 'treated as a supporting skill' not in inferred.competence_target.explanation
    resaved = prepare(saved, saved, map_skills=False)
    assert (resaved.skills[1].priority, resaved.skills[1].priority_origin) == ('required', 'generated_guidance')


def test_saved_guidance_cannot_be_raised_to_required_without_judged_provenance():
    from app.domain.review import prepare
    from app.repositories.goals import GoalError
    before = prepare(goal(skills=[skill('Facet indexing', origin='generated_guidance', priority='suggested', item_id='a')]), extracted=False, map_skills=False)
    raised = before.model_copy(update={'skills': [before.skills[0].model_copy(update={'priority': 'required'})]})
    with pytest.raises(GoalError, match='Something went wrong saving this'):
        prepare(raised, before, map_skills=False)


def test_confirming_judged_importance_recomputes_the_target_explanation():
    from app.domain.review import prepare
    judged = skill('Layer checking', evidence='Uses Layer checking.', priority_origin='generated_guidance', centrality='peripheral')
    saved = prepare(goal(skills=[judged]), extracted=True, map_skills=False)
    confirmed = saved.model_copy(update={'skills': [saved.skills[0].model_copy(update={'priority_evidence': 'I require Layer checking'})]})
    after = prepare(confirmed, saved, map_skills=False)
    assert after.skills[0].priority_origin == 'user_declaration'
    assert (saved.skills[0].competence_target.level, after.skills[0].competence_target.level) == (4, 5)
    assert 'treated as a supporting skill' in after.skills[0].competence_target.explanation


def test_importance_points_follow_the_duty_tier_with_the_required_lift():
    listed = [skill(centrality='core', priority='preferred'), skill('Facet indexing', centrality='supporting'),
              skill('Layer checking', priority='preferred', centrality='peripheral'), skill('Grout sealing', centrality='peripheral'),
              skill('Tile cutting', priority='preferred'),
              skill('Glaze mixing', centrality='peripheral', priority_origin='generated_guidance')]
    assert [s.importance_points for s in listed] == [3, 2, 1, 2, 2, 1]
    assert [s.importance_points for s in calibrated_goal(goal(skills=listed)).skills] == [3, 2, 1, 2, 2, 1]


def test_exploration_points_follow_a_research_raised_tier():
    saved = targeted('career_exploration', [guidance(centrality='peripheral')])
    assert saved.skills[0].importance_points == 1
    assert calibrated_goal(saved, report('core')).skills[0].importance_points == 3
    job = targeted('specific_job', [skill(priority='preferred', centrality='peripheral')])
    assert calibrated_goal(job, report('core')).skills[0].importance_points == 1


@pytest.mark.parametrize('target_type,centrality,points', [
    ('career_exploration', 'peripheral', 3), ('specific_job', None, 3), ('specific_job', 'peripheral', 1),
])
def test_calibrated_points_survive_every_goal_response(target_type, centrality, points):
    owner_id = '11111111-1111-4111-8111-111111111111'
    listed = guidance(centrality=centrality, item_id='a')
    exploring = target_type == 'career_exploration'
    saved = CareerGoal.model_validate({'_id': '0' * 24, 'user_id': owner_id, 'version': 1, 'skill_mapping_version': 'skills-v1',
        'created_at': now(), 'updated_at': now(), 'target_type': target_type, 'field': 'Craft', 'role': 'Facet Analyst',
        'skills': [{**listed.model_dump(), 'version': 1}], 'requirements_source': 'career_exploration' if exploring else 'pasted_jd',
        'generation_version': 'test', 'readiness': 'pending'})
    research = report('core')
    research.model_dump = lambda **_: None
    def current(_, *, for_assessment=False):
        return {'selection_version': 1, 'goal': saved, **({'research_pending': False} if for_assessment else {})}
    goals = NS(current=current, goal_allowance=lambda *_: None)
    app = FastAPI()
    for router in (goals_router, workspace_router, assessment_router):
        app.include_router(router)
    app.dependency_overrides.update({owner: lambda: owner_id, plan: lambda: 'premium'})
    app.state.goal_store = goals
    app.state.workspace_store = NS(goals=goals, row=lambda _: {})
    app.state.research_store = NS(read=lambda *_, **__: research)
    app.state.sub_skills = None
    client = TestClient(app)
    served = [client.get('/api/v1/career/goals/current').json()['goal'],
              client.get('/api/v1/career/workspace').json()['current']['goal'],
              client.get('/api/v1/career/assessment-input').json()['goal']]
    assert [g['skills'][0]['importance_points'] for g in served] == [points] * 3


@pytest.mark.parametrize('title,seniority,employment,expected', [
    ('Product Manager Intern', None, 'unknown', 5),
    ('Junior Product Manager', None, 'full_time', 5),
    ('Project Manager', None, 'internship', 5),
    ('Project Manager', 'Mid-level', 'internship', 6),
])
def test_explicit_role_band_precedes_a_manager_title(title, seniority, employment, expected):
    assert target_for(skill(), goal=goal(title, seniority, employment)).level == expected


def depth_report(depth, tier='supporting', **kwargs):
    result = report(tier, **kwargs)
    result.intelligence.skill_levels[0].expectation = NS(depth=depth)
    return result


@pytest.mark.parametrize('depth,level,reason', [
    ('Explain query trade-offs when writing reports.', 6, 'weighing trade-offs'),
    ('Explain its concepts and handle edge cases in reports.', 7, 'handling edge cases'),
    ('Explain how the internals work.', 7, 'explaining internals'),
])
def test_role_depth_distinguishes_skills_in_the_same_tier(depth, level, reason):
    target = target_for(skill(), depth_report(depth), goal())
    assert (target.level, target.tier, target.basis) == (level, 'supporting', 'research')
    assert reason in target.explanation
    assert target.rating_reason == 'Interviews test scripting.'
    assert target.source_urls == ['https://example.test/source1']


def test_duty_depth_is_specific_to_the_named_skill_and_beats_general_research():
    role = goal(skills=[skill('Flake++'), skill('Flake'), skill('Facet indexing', centrality='core')])
    role.responsibilities = ['Weigh Flake++ trade-offs.', 'Explain the internals of Facet indexing.']
    research = depth_report('Handle edge cases.', name='Flake++')
    first, other, core = calibrated_goal(role, research).skills
    assert [s.competence_target.level for s in (first, other, core)] == [6, 5, 9]
    assert [s.importance_points for s in (first, other, core)] == [2, 2, 3]
    assert 'duties call for weighing trade-offs' in first.competence_target.explanation
    assert 'edge cases' not in first.competence_target.explanation
    assert core.competence_target.basis == 'inferred'


@pytest.mark.parametrize('text', [
    'Learn to explain Tessera mapping internals.',
    'Explain Tessera mapping internals only if needed or requested.',
    'Explain reports without needing to understand Tessera mapping internals.',
    'Explain Tessera mapping internals is not a requirement.',
    'Explain Tessera mapping internal reporting.',
    'Build reports with Tessera mapping.',
])
def test_training_ambiguous_or_unrelated_wording_does_not_set_depth(text):
    role = goal()
    role.responsibilities = [text]
    assert target_for(skill(context=text, evidence=text), depth_report(text), role).level == 5


def test_experience_depth_and_research_are_independent_estimates_never_summed():
    role = goal()
    role.responsibilities = ['Handle edge cases in Tessera mapping.'] * 3
    listed = skill(required_experience_months=12)
    for research in (None, report(), depth_report('Handle edge cases.')):
        target = target_for(listed, research, role)
        assert target.level == 7
        assert target.explanation.count('handling edge cases') == 1
    assert target_for(listed, report(), goal()).level == 7
    experienced = skill(centrality='core', required_experience_months=60)
    assert target_for(experienced, report(), goal()).level == 8
    assert target_for(experienced, depth_report('Explain internals.', 'core'), goal()).level == 9


def test_only_the_current_matching_report_can_supply_expected_depth():
    listed = skill(expectation={'depth': 'Explain internals.', 'research_id': '0' * 24, 'written_at': now(),
                                'examples': [{'name': 'First'}, {'name': 'Second'}]})
    for research in (None, report('supporting'), depth_report('Explain internals.', status='failed')):
        assert target_for(listed, research, goal()).level == 5
    unrelated = depth_report('Explain internals.', name='Facet indexing', findings=[finding(1, 'Facet indexing', ['a'])])
    assert target_for(listed, unrelated, goal()).level == 5
    estimate = target_for(listed, depth_report('Weigh trade-offs.', status='partial', cited=()), goal())
    assert (estimate.level, estimate.basis, estimate.source_urls) == (6, 'inferred', [])


def test_employer_bounds_still_decide_after_depth_and_duration():
    research = depth_report('Handle edge cases.', 'peripheral')
    for proficiency, level in [('beginner', 4), ('expert', 9)]:
        listed = skill(centrality='peripheral', required_proficiency=proficiency, required_experience_months=12)
        target = target_for(listed, research, goal())
        assert (target.level, target.basis) == (level, 'job_description')
        assert 'handling edge cases' not in target.explanation


def test_editing_and_removing_a_duty_recalibrates_saved_skill_and_sub_skills():
    from app.domain.review import prepare
    listed = skill(item_id='a', sub_skills=[{'item_id': 'sub-1', 'name': 'Layouts', 'importance': 'important'}])
    initial = prepare(goal(skills=[listed]), extracted=True, map_skills=False)
    revised = prepare(initial.model_copy(update={'responsibilities': ['Handle Tessera mapping edge cases.']}),
                      initial, map_skills=False)
    removed = prepare(revised.model_copy(update={'responsibilities': []}), revised, map_skills=False)
    for saved, expected in [(initial, 5), (revised, 7), (removed, 5)]:
        parent = saved.skills[0]
        assert parent.competence_target.level == expected
        assert parent.sub_skills[0].competence_target.level == expected - 1
        assert parent.competence_target == calibrated_goal(saved).skills[0].competence_target
