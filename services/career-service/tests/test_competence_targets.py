"""Role targets on the shared 1-10 scale: elo weighs every level; the research model only sorts skills into tiers."""
from datetime import timedelta
from types import SimpleNamespace as NS
import pytest
from app.domain.competence import target_for, calibrated_goal
from app.repositories.goals import now
from app.schemas.jd import JDExtraction, ReviewSkill


def skill(name='Python', **values):
    return ReviewSkill(**{'name': name, 'category': 'Technical', 'priority': 'required', 'origin': 'employer', **values})


def goal(role='Analyst', seniority=None, employment='unknown', skills=(), company=None, field=None):
    return JDExtraction(role=role, field=field, company=company, seniority_level=seniority, employment_type=employment, skills=list(skills))


@pytest.mark.parametrize('role,seniority,employment,base', [
    ('Analyst', None, 'unknown', 5), ('Analyst', None, 'internship', 5), ('Analyst', 'Senior', 'full_time', 7),
    ('Senior Data Engineer', None, 'full_time', 7), ('Graduate Analyst', None, 'full_time', 5), ('Analyst', 'Mid-level', 'full_time', 6),
    ('Lead Engineer', None, 'unknown', 7), ('Principal Engineer', None, 'unknown', 7), ('Software Engineering Intern', None, 'unknown', 5)])
def test_the_role_band_sets_the_baseline(role, seniority, employment, base):
    target = target_for(skill('Excel', priority='unspecified', evidence='Excel'), None, goal(role, seniority, employment))
    assert (target.level, target.basis) == (base + 1, 'inferred') and 'weighed it from the role' in target.explanation


def test_priority_and_experience_move_the_score():
    role = goal('Machine Learning Engineer', 'Graduate')
    assert [target_for(skill('SQL', priority=p), None, role).level for p in ('required', 'preferred', 'unspecified', 'conflicting')] == [8, 7, 6, 6]
    assert [target_for(skill('SQL', priority='unspecified', required_experience_months=m), None, role).level
            for m in (0, 11, 12, 36, 37)] == [7, 7, 8, 8, 9]


def rated(tier, name='SQL'):
    return report(tier, name=name, cited=())


@pytest.mark.parametrize('tier,level', [('core', 8), ('supporting', 6), ('peripheral', 5)])
def test_centrality_counts_only_when_priority_does_not_flag_the_skill(tier, level):
    role = goal('Data Analyst', 'Graduate')
    guidance = skill('SQL', priority='suggested', origin='generated_guidance')
    assert target_for(guidance, rated(tier), role).level == level
    assert target_for(skill('SQL', priority='unspecified'), rated(tier), role).level == level
    assert target_for(skill('SQL'), rated(tier), role).level == 8
    assert target_for(skill('SQL', priority='preferred'), rated(tier), role).level == 7


def test_unrated_skills_count_as_supporting():
    target = target_for(skill('SQL', priority='suggested', origin='generated_guidance'), None, goal('Data Analyst', 'Graduate'))
    assert target.level == 6 and 'a supporting skill' in target.explanation


def test_targets_spread_instead_of_clustering():
    research = report(findings=[finding(1, 'Interns write SQL and Python daily.', ['a'])])
    research.intelligence.skill_levels = [NS(skill=n, tier=t, rationale='Judged from the role.', finding_ids=[])
                                          for n, t in (('SQL', 'core'), ('Python', 'supporting'), ('Tableau', 'peripheral'))]
    role = goal('Data Analyst Intern', employment='internship')
    levels = [target_for(skill(n, priority='suggested', origin='generated_guidance'), research, role).level for n in ('SQL', 'Python', 'Tableau')]
    assert levels == [9, 7, 5]


@pytest.mark.parametrize('role,seniority,required,preferred', [
    ('Analyst', 'Graduate', 8, 7), ('Analyst', 'Mid-level', 8, 7), ('Senior Analyst', None, 9, 8), ('Lead Analyst', None, 9, 8)])
def test_priority_weighs_less_above_entry_level(role, seniority, required, preferred):
    role_goal = goal(role, seniority, 'full_time')
    assert [target_for(skill('SQL', priority=p), None, role_goal).level for p in ('required', 'preferred')] == [required, preferred]


def test_weights_add_up_and_clamp_at_the_top_of_the_scale():
    senior = goal('Senior Data Engineer', employment='full_time')
    assert target_for(skill('SQL', required_experience_months=24), None, senior).level == 10
    assert target_for(skill('SQL', required_experience_months=60), report(name='Java'), senior).level == 10
    assert target_for(skill('SQL', priority='unspecified'), rated('peripheral'), senior).level == 7


@pytest.mark.parametrize('text,proficiency,level,basis', [
    ('Expert Python knowledge', None, 9, 'job_description'), ('Advanced Python', None, 8, 'inferred'),
    ('Python', 'intermediate', 8, 'inferred'), ('Basic Python', None, 3, 'job_description'), ('Python', 'beginner', 3, 'job_description')])
def test_stated_employer_wording_is_a_floor_or_basic_ceiling(text, proficiency, level, basis):
    target = target_for(skill(evidence=text, required_proficiency=proficiency), None, goal('Analyst', employment='internship'))
    assert (target.level, target.basis) == (level, basis)
    assert target_for(skill(evidence='Basic Python'), None, goal('Analyst', 'Senior')).level == 3


def test_only_employer_skills_state_a_bound():
    target = target_for(skill(evidence='Expert Python', origin='user_declaration'), None, goal())
    assert (target.level, target.basis) == (8, 'inferred')


def report(tier=None, *, name='Python', cited=('f1',), expired=False, status='completed', findings=None):
    findings = findings or [NS(finding_id='f1', source_ids=['source1'], value='Teams use Python daily.')]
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
    wide = report(findings=[finding(1, 'Python is used across teams.', ['a', 'b']), finding(2, 'Most staff write python.', ['c'])])
    target = target_for(skill(), wide, goal())
    assert (target.level, target.basis) == (9, 'research') and len(target.source_urls) == 3
    probed = report(findings=[('interview_intelligence', finding(1, 'Interviewers ask Python questions.', ['a']))])
    assert target_for(skill(), probed, goal()).level == 9
    assert target_for(skill('Java'), probed, goal()).level == 8


def test_research_signals_match_the_skill_name_as_a_phrase_but_not_lookalike_words():
    named = report(findings=[('interview_intelligence', finding(1, 'Interviews test quantitative problem solving live.', ['a']))])
    assert target_for(skill('Quantitative problem solving'), named, goal()).level == 9
    symbol = report(findings=[('interview_intelligence', finding(1, 'Expect C++ questions.', ['a']))])
    assert target_for(skill('C++'), symbol, goal()).level == 9
    assert target_for(skill('C'), symbol, goal()).level == 8
    lookalike = report(findings=[('interview_intelligence', finding(1, 'Excellent communication is assessed.', ['a']))])
    assert target_for(skill('Excel'), lookalike, goal()).level == 8
    reworded = report(findings=[('interview_intelligence', finding(1, 'Candidates solve quantitative problems live.', ['a']))])
    assert target_for(skill('Quantitative problem solving'), reworded, goal()).level == 8


def test_a_research_rating_gives_its_reason_but_elo_weighs_the_level():
    target = target_for(skill(), report('peripheral'), goal())
    assert (target.level, target.basis) == (9, 'research') and target.source_urls == ['https://example.test/source1']
    assert target.rating_reason == 'Interviews test scripting.'
    assert target.explanation.startswith('Interviews test scripting. Pip weighed it from the role: required by the employer')
    uncited = target_for(skill(), report('core', cited=()), goal())
    assert (uncited.level, uncited.basis) == (9, 'inferred') and uncited.rating_reason == 'Interviews test scripting.'


def test_a_level_the_employer_states_still_bounds_the_weighed_level():
    assert target_for(skill(evidence='Expert Python'), report('core'), goal()).level == 9
    capped = target_for(skill(evidence='Basic Python'), report('core'), goal())
    assert (capped.level, capped.basis) == (3, 'job_description')


def test_the_estimate_names_the_employment_type_inferred_by_research():
    research = report('core', name='Java')
    research.intelligence.employment_type = 'internship'
    target = target_for(skill(), research, goal())
    assert target.level == 9 and 'internship' in target.explanation and not any(ch.isdigit() for ch in target.explanation)


def test_long_stored_rationale_keeps_the_employer_bound_first():
    research = report('core')
    research.intelligence.skill_levels[0].rationale = 'Candidate interview feedback. ' * 25
    target = target_for(skill(evidence='Basic Python'), research, goal(employment='internship'))
    assert (target.level, target.basis) == (3, 'job_description')
    assert target.explanation.startswith('The job description asks only for basic understanding (3).')
    assert target.rating_reason.startswith('The job description asks only for basic understanding (3).')
    assert len(target.explanation) <= 600 and target.explanation.endswith('…')


def test_a_research_rating_explains_the_employer_demand_examples_and_reason():
    research = report('core', findings=[('interview_intelligence', finding(1, 'Interviewers asked candidates to debug a Python script.', ['a', 'b']))])
    rating = research.intelligence.skill_levels[0]
    rating.employer_demand = 'Write and maintain Python services independently.'
    rating.reported_examples = [NS(text='Candidates were asked to debug a Python script live.', finding_id='f1'),
                                NS(text='Not in this report.', finding_id='missing')]
    target = target_for(skill(), research, goal())
    assert target.employer_demand == 'Write and maintain Python services independently.'
    assert [(e.text, e.source_url) for e in target.reported_examples] == [('Candidates were asked to debug a Python script live.', 'https://example.test/a')]
    assert target.rating_reason == 'Interviews test scripting.' and target.explanation.startswith('Interviews test scripting.')
    old = report('core'); target = target_for(skill(), old, goal())
    assert (target.employer_demand, target.reported_examples, target.rating_reason) == (None, [], 'Interviews test scripting.')


@pytest.mark.parametrize('research,level', [(report('core', expired=True), 8), (report('core', status='failed'), 8),
                                            (report('core', name='JavaScript'), 9), (None, 8)])
def test_without_a_fresh_rating_the_weights_still_set_the_target(research, level):
    assert target_for(skill(), research, goal()).level == level


def test_ratings_saved_before_tiers_drop_their_model_level():
    from app.schemas.opportunity import SkillLevelRating
    legacy = SkillLevelRating.model_validate({'skill': 'SQL', 'level': 9, 'rationale': 'Rated before tiers.'})
    assert legacy.tier == 'supporting' and 'level' not in legacy.model_dump()


def test_current_goal_enrichment_keeps_saved_goal_and_source_provenance_intact():
    saved = goal(skills=[skill(evidence='Python')])
    current = calibrated_goal(saved, report('core'))
    assert current.skills[0].competence_target.level == 9
    assert saved.skills[0].competence_target is None
    assert current.skills[0].evidence == saved.skills[0].evidence


def test_saving_recomputes_targets_only_for_changed_inputs():
    from app.domain.review import prepare
    before = prepare(goal(skills=[skill(item_id='a'), skill('SQL', item_id='b')]), extracted=False, map_skills=False)
    edited = before.model_copy(update={'skills': [before.skills[0].model_copy(update={'priority': 'unspecified'}), before.skills[1]]})
    after = prepare(edited, before, map_skills=False)
    assert [s.competence_target.level for s in before.skills] == [8, 8]
    assert after.skills[0].competence_target.level == 6 and after.skills[1].competence_target == before.skills[1].competence_target
    retitled = prepare(before.model_copy(update={'seniority_level': 'Senior'}), before, map_skills=False)
    assert [s.competence_target.level for s in retitled.skills] == [9, 9]
    employer = prepare(before.model_copy(update={'company': 'Jane Street'}), before, map_skills=False)
    assert [s.competence_target.level for s in employer.skills] == [8, 8]


def test_an_unchanged_skill_saved_without_a_target_is_rated_on_save():
    from app.domain.review import prepare
    before = prepare(goal(skills=[skill(item_id='a')]), extracted=False, map_skills=False)
    unrated = before.model_copy(update={'skills': [before.skills[0].model_copy(update={'competence_target': None})]})
    after = prepare(unrated, unrated, map_skills=False)
    assert after.skills[0].competence_target is not None and after.skills[0].competence_target.level == 8


def test_judged_importance_survives_saving_and_weighs_like_required_with_its_own_reason():
    from app.domain.review import prepare
    judged = skill('Statistics', origin='generated_guidance', priority_origin='generated_guidance')
    saved = prepare(goal(skills=[skill(evidence='Python required', priority_evidence='Python required'), judged]), extracted=True, map_skills=False)
    stated, inferred = saved.skills
    assert (stated.priority_origin, inferred.priority_origin, inferred.priority) == ('employer', 'generated_guidance', 'required')
    assert stated.competence_target.level == inferred.competence_target.level == 8
    assert 'judged important for the role' in inferred.competence_target.explanation
    assert 'required by the employer' not in inferred.competence_target.explanation
    resaved = prepare(saved, saved, map_skills=False)
    assert (resaved.skills[1].priority, resaved.skills[1].priority_origin) == ('required', 'generated_guidance')


def test_saved_guidance_cannot_be_raised_to_required_without_judged_provenance():
    from app.domain.review import prepare
    from app.repositories.goals import GoalError
    before = prepare(goal(skills=[skill('Statistics', origin='generated_guidance', priority='suggested', item_id='a')]), extracted=False, map_skills=False)
    raised = before.model_copy(update={'skills': [before.skills[0].model_copy(update={'priority': 'required'})]})
    with pytest.raises(GoalError, match='Guidance must be suggested'):
        prepare(raised, before, map_skills=False)


def test_confirming_judged_importance_recomputes_the_target_explanation():
    from app.domain.review import prepare
    judged = skill('SQL', evidence='Uses SQL.', priority_origin='generated_guidance')
    saved = prepare(goal(skills=[judged]), extracted=True, map_skills=False)
    confirmed = saved.model_copy(update={'skills': [saved.skills[0].model_copy(update={'priority_evidence': 'I require SQL'})]})
    after = prepare(confirmed, saved, map_skills=False)
    assert after.skills[0].priority_origin == 'user_declaration'
    assert 'judged important for the role' not in after.skills[0].competence_target.explanation
