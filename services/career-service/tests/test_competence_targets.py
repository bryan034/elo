"""Role targets on the shared understanding scale."""
from datetime import timedelta
from types import SimpleNamespace as NS

import pytest

from app.domain.competence import calibrated_goal, target_for
from app.repositories.goals import now
from app.schemas.jd import JDExtraction, ReviewSkill


def skill(name='Tessera mapping', **values):
    return ReviewSkill(**{'name': name, 'category': 'Technical', 'priority': 'required', 'origin': 'employer', **values})


def goal(role='Facet Analyst', seniority=None, employment='unknown', skills=(), company=None, field=None):
    return JDExtraction(role=role, field=field, company=company, seniority_level=seniority, employment_type=employment, skills=list(skills))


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


def test_a_fresh_rating_can_lift_the_skill_centrality():
    listed = skill(priority='preferred', centrality='peripheral')
    assert target_for(listed, goal=goal()).level == 4
    assert target_for(listed, report('core'), goal()).level == 7
    assert target_for(listed, report('core', status='partial'), goal()).level == 7
    assert target_for(listed, report('core', expired=True), goal()).level == 4


@pytest.mark.parametrize('centrality,rating,level', [('core', 'supporting', 7), ('core', 'peripheral', 7), ('supporting', 'peripheral', 5)])
def test_a_fresh_rating_never_lowers_the_duty_judged_centrality(centrality, rating, level):
    listed = skill(priority='preferred', centrality=centrality)
    assert target_for(listed, report(rating), goal()).level == level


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


@pytest.mark.parametrize('wording,level,basis', [
    ('Expert Tessera mapping', 9, 'job_description'),
    ('Authoritative Tessera mapping', 9, 'job_description'),
    ('Advanced Tessera mapping', 7, 'job_description'),
    ('In-depth Tessera mapping', 7, 'job_description'),
    ('Proficient in Tessera mapping', 5, 'job_description'),
    ('Working knowledge of Tessera mapping', 5, 'job_description'),
    ('Basic Tessera mapping', 3, 'job_description'),
    ('Foundational Tessera mapping', 3, 'job_description'),
    ('Basic technical proficiency in Tessera mapping', 3, 'job_description'),
    ('Basic through advanced Tessera mapping', 4, 'inferred'),
    ('Exposure through mastery of Tessera mapping', 4, 'inferred'),
])
def test_stated_employer_wording_is_a_floor_or_basic_ceiling(wording, level, basis):
    target = target_for(skill(evidence=wording, priority='preferred', centrality='peripheral'), goal=goal())
    assert (target.level, target.basis) == (level, basis)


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
    target = target_for(skill(evidence='Proficiency in Tessera mapping'), goal=goal())
    assert (target.level, target.basis) == (5, 'inferred')


@pytest.mark.parametrize('evidence,context,name,level,basis', [
    ('Proficient in Facet indexing and basic proficiency in Tessera mapping', None, 'Tessera mapping', 4, 'job_description'),
    ('Expert Facet indexing, advanced Layer checking or Tessera mapping', None, 'Tessera mapping', 7, 'job_description'),
    ('Basic Layer checking, Tessera mapping and Facet indexing', None, 'Layer checking', 4, 'job_description'),
    ('Basic Layer checking, Tessera mapping and Facet indexing', None, 'Tessera mapping', 4, 'job_description'),
    ('Basic Layer checking, Tessera mapping and Facet indexing', None, 'Facet indexing', 4, 'job_description'),
    ('Expert Facet indexing.', 'Tessera mapping', 'Tessera mapping', 5, 'inferred'),
    ('Expert Facet indexing; Tessera mapping', None, 'Tessera mapping', 5, 'inferred'),
    ('Expert Facet indexing\nTessera mapping', None, 'Tessera mapping', 5, 'inferred'),
    ('Facet indexing', 'Expert Facet indexing but basic Tessera mapping', 'Tessera mapping', 4, 'job_description'),
    ('Tessera mapping while advanced Facet indexing', None, 'Tessera mapping', 5, 'inferred'),
    ('Basic exposure to the tools', None, 'Tessera mapping', 4, 'job_description'),
    ('Basic exposure in the lab and advanced use in the workshop', None, 'Tessera mapping', 5, 'inferred'),
])
def test_wording_bounds_are_scoped_to_the_skill_clause(evidence, context, name, level, basis):
    target = target_for(skill(name, evidence=evidence, context=context), goal=goal())
    assert (target.level, target.basis) == (level, basis)


@pytest.mark.parametrize('origin', ['user_declaration', 'generated_guidance', 'market_research'])
def test_only_employer_skills_state_a_bound(origin):
    target = target_for(skill(evidence='Expert Tessera mapping', required_proficiency='expert', origin=origin), goal=goal())
    assert (target.level, target.basis) == (5, 'inferred')


def report(tier=None, *, name='Tessera mapping', cited=('f1',), expired=False, status='completed', findings=None):
    findings = findings or [NS(finding_id='f1', source_ids=['source1'], value='Teams use Tessera mapping daily.')]
    categories = {}
    for category, finding in findings if isinstance(findings[0], tuple) else [('internship_insights', f) for f in findings]:
        categories.setdefault(category, NS(findings=[])).findings.append(finding)
    ratings = [NS(skill=name, tier=tier, rationale='Interviews test scripting.', finding_ids=list(cited))] if tier else []
    sources = {s for result in categories.values() for f in result.findings for s in f.source_ids}
    return NS(intelligence=NS(status=status, expires_at=now() + timedelta(days=-1 if expired else 1),
                              categories=categories, skill_levels=ratings),
              sources=[NS(source_id=s, url=f'https://example.test/{s}') for s in sorted(sources)])


def finding(index, value, sources):
    return NS(finding_id=f'f{index}', source_ids=list(sources), value=value)


def test_any_research_mention_adds_one_level_and_cites_its_sources():
    wide = report(findings=[finding(1, 'Tessera mapping is used across teams.', ['a', 'b']), finding(2, 'Most staff write tessera mapping.', ['c'])])
    target = target_for(skill(), wide, goal())
    assert (target.level, target.basis) == (6, 'research') and len(target.source_urls) == 3
    probed = report(findings=[('interview_intelligence', finding(1, 'Interviewers ask Tessera mapping questions.', ['a']))])
    assert target_for(skill(), probed, goal()).level == 6
    assert target_for(skill('Facet indexing'), probed, goal()).level == 5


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
    target = target_for(skill(evidence='Expert Tessera mapping'), report('core'), goal())
    assert (target.level, target.basis) == (9, 'job_description')


@pytest.mark.parametrize('rating,basis', [(None, 'inferred'), ('core', 'research')])
def test_core_skills_skip_the_basic_ceiling_and_explain_why(rating, basis):
    listed = skill(centrality='supporting' if rating else 'core', required_proficiency='beginner')
    target = target_for(listed, report(rating) if rating else None, goal())
    assert (target.level, target.basis) == (7, basis)
    assert 'asks for basic understanding to apply' in target.explanation
    assert 'main duties rely on this skill, so the target aims higher' in target.explanation


def test_a_fresh_supporting_rating_keeps_a_listed_core_skill_above_the_basic_ceiling():
    target = target_for(skill(centrality='core', evidence='Basic Tessera mapping'), report('supporting'), goal())
    assert (target.level, target.basis) == (7, 'research')
    assert 'main duties rely on this skill' in target.explanation


@pytest.mark.parametrize('centrality,level', [('peripheral', 3), ('supporting', 4)])
def test_basic_wording_caps_supporting_skills_one_level_above_peripheral(centrality, level):
    target = target_for(skill(evidence='Basic technical proficiency in Tessera mapping', priority='preferred', centrality=centrality), goal=goal())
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
    target = target_for(skill(evidence='Basic Tessera mapping'), research, goal(employment='internship'))
    assert (target.level, target.basis) == (4, 'job_description')
    assert target.explanation.startswith('The job description asks only for basic understanding, so the target stops at 4.')
    assert target.rating_reason.startswith('The job description asks only for basic understanding, so the target stops at 4.')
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


@pytest.mark.parametrize('research,level', [(report('core', expired=True), 5), (report('core', status='failed'), 5),
                                            (report('core', name='Facet indexing'), 6), (None, 5)])
def test_without_a_fresh_rating_the_weights_still_set_the_target(research, level):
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
    with pytest.raises(GoalError, match='Guidance must be suggested'):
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
