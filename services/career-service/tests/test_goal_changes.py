"""One goal per account: what counts as a new target, per-skill versions, the change log and the migration."""
import os
from datetime import timedelta
from uuid import uuid4
import pytest
from bson import ObjectId
from pymongo import MongoClient
from app.domain.goal_changes import CHANGE_LOG_LIMIT, confirmable, revise, same_target, trimmed, with_research
from app.repositories.goals import GoalStore, now
from app.schemas.analysis import CareerGoal, TargetSkill

OWNER = '11111111-1111-4111-8111-111111111111'


def skill(name='SQL', **values):
    return TargetSkill(**{'name': name, 'category': 'Technical', 'priority': 'required', 'origin': 'employer',
                          'evidence': f'{name} is required.', 'priority_evidence': f'{name} is required.', 'item_id': name.lower(), **values})


def goal(**values):
    stamp = now()
    data = {'_id': str(ObjectId()), 'user_id': OWNER, 'version': 1, 'skill_mapping_version': 'skills-v1', 'created_at': stamp,
            'updated_at': stamp, 'target_type': 'specific_job', 'field': 'Data', 'role': 'Analyst', 'skills': [skill()],
            'requirements_source': 'pasted_jd', 'generation_version': 'test', 'readiness': 'pending', **values}
    return CareerGoal.model_validate(data)


def first():
    return revise(None, goal(), 'jd', now())[0]


def test_the_first_goal_starts_every_version_at_one():
    saved = first()
    assert (saved.version, saved.target_revision, saved.skills[0].version) == (1, 1, 1)
    assert saved.changes[0].kind == 'new_target' and saved.changes[0].skills[0].change == 'added'


@pytest.mark.parametrize('values', [{'role': 'Engineer'}, {'company': 'Example'}, {'field': 'Finance'}, {'seniority_level': 'Senior'},
                                    {'employment_type': 'internship'}])
def test_target_fields_start_a_new_target(values):
    saved = first()
    revised, new_target = revise(saved, goal(**values), 'review', now())
    assert new_target and revised.target_revision == 2 and revised.id == saved.id and revised.changes[-1].kind == 'new_target'


def test_every_job_description_upload_is_a_new_target_even_with_the_same_content():
    saved = first()
    revised, new_target = revise(saved, goal(), 'jd', now())
    assert new_target and revised.target_revision == 2 and revised.version == 2


def test_refinements_bump_only_the_changed_skills():
    saved = first()
    revised, new_target = revise(saved, goal(skills=[skill(required_experience_months=12), skill('Python', priority='preferred')], location='Singapore'), 'chat', now())
    assert not new_target and revised.target_revision == 1 and revised.version == 2
    assert [(s.name, s.version) for s in revised.skills] == [('SQL', 2), ('Python', 1)]
    entry = revised.changes[-1]
    assert (entry.kind, entry.source, entry.fields) == ('refinement', 'chat', ['location'])
    assert [(c.name, c.change, c.fields, c.from_version, c.to_version) for c in entry.skills] == [
        ('SQL', 'edited', ['required_experience_months'], 1, 2), ('Python', 'added', [], None, 1)]
    removed, _ = revise(revised, goal(skills=[skill(required_experience_months=12)], location='Singapore'), 'review', now())
    assert [(c.name, c.change, c.from_version) for c in removed.changes[-1].skills] == [('Python', 'removed', 1)]


def test_derived_targets_and_identical_content_change_nothing():
    saved = first()
    assert revise(saved, goal(skills=[skill(competence_target={'level': 9, 'basis': 'inferred', 'explanation': 'Weighed.'})]), 'review', now()) == (None, False)


def test_research_reuse_follows_the_target_not_the_version():
    saved = first()
    refined, _ = revise(saved, goal(location='Singapore'), 'review', now())
    assert same_target(refined, 1) and same_target(refined, 2)
    replaced, _ = revise(refined, goal(role='Engineer'), 'review', now())
    assert not same_target(replaced, 1) and not same_target(replaced, 2) and same_target(replaced, 3)


def test_the_change_log_keeps_the_newest_entries():
    saved = first()
    for index in range(CHANGE_LOG_LIMIT + 5):
        saved, _ = revise(saved, goal(location=f'Place {index}'), 'review', now())
    assert len(saved.changes) == CHANGE_LOG_LIMIT and saved.changes[-1].version == saved.version
    assert len(trimmed([{'note': 'x' * 2000}] * 150)) < 150


@pytest.fixture
def database():
    uri = os.getenv('MONGODB_TEST_URI')
    if not uri:
        pytest.skip('Requires disposable MongoDB')
    client = MongoClient(uri, serverSelectionTimeoutMS=3000)
    name = 'elo_goal_changes_test_' + uuid4().hex
    try:
        yield client[name]
    finally:
        client.drop_database(name)
        client.close()


def test_migration_keeps_the_selected_goal_and_deletes_the_goals_it_replaced(database):
    old, current = goal(), goal(role='Engineer')
    other_owner = goal(user_id='22222222-2222-4222-8222-222222222222')
    for value in (old, current, other_owner):
        database.career_goals.insert_one({**value.model_dump(mode='python', by_alias=True, exclude={'target_revision', 'changes'}), '_id': ObjectId(value.id)})
    draft = {'_id': ObjectId(), 'user_id': OWNER, 'record_type': 'exploration_draft'}
    database.career_goals.insert_one(draft)
    database.career_state.insert_one({'_id': OWNER, 'version': 3, 'goal_id': ObjectId(current.id)})
    store = GoalStore(database)
    store.ensure_indexes()
    store.ensure_indexes()
    rows = list(database.career_goals.find({'user_id': OWNER}))
    assert {str(r['_id']) for r in rows} == {current.id, str(draft['_id'])}
    kept = store.stored(OWNER)
    assert kept.id == current.id and kept.target_revision == 1 and kept.changes[0].kind == 'migration'
    assert all(s.version == 1 for s in kept.skills)
    assert database.career_goals.count_documents({'user_id': other_owner.user_id}) == 0
    with pytest.raises(Exception):
        database.career_goals.insert_one({'_id': ObjectId(), 'user_id': OWNER, 'record_type': 'goal'})


def test_persisting_a_new_target_keeps_the_goal_id_and_replays_safely(database):
    store = GoalStore(database)
    store.ensure_indexes()
    draft = goal(source_review_id=str(ObjectId()), source_review_version=1)
    saved, new_target = store.persist_target(draft, 'jd')
    assert new_target and str(saved['_id']) == draft.id
    replacement = goal(role='Engineer', source_review_id=str(ObjectId()), source_review_version=1, created_at=now() + timedelta(seconds=1), updated_at=now() + timedelta(seconds=1))
    replaced, new_target = store.persist_target(replacement, 'jd')
    assert new_target and str(replaced['_id']) == draft.id and replaced['target_revision'] == 2
    again, _ = store.persist_target(replacement, 'jd')
    assert again['version'] == replaced['version'] and database.career_goals.count_documents({'user_id': OWNER}) == 1


RESEARCH_ID = str(ObjectId())


def expectation(depth='Explain joins and weigh query trade-offs.', examples=('Window functions', 'Query plans')):
    return {'depth': depth, 'examples': [{'name': name, 'source_url': None} for name in examples], 'research_id': RESEARCH_ID, 'written_at': now()}


def researched():
    saved = with_research(first(), {'sql': expectation()}, now())
    assert saved is not None
    return saved


def test_research_writes_expectations_by_name_without_a_new_goal_version():
    saved = first()
    written = with_research(saved, {' SQL ': expectation(), 'Python': expectation()}, now())
    assert (written.version, written.target_revision, written.skills[0].version) == (saved.version, saved.target_revision, 2)
    assert written.skills[0].expectation.depth == 'Explain joins and weigh query trade-offs.'
    entry = written.changes[-1]
    assert (entry.kind, entry.source, entry.version, entry.fields) == ('research', 'research', saved.version, [])
    assert [(c.name, c.change, c.fields, c.from_version, c.to_version) for c in entry.skills] == [('SQL', 'edited', ['expectation'], 1, 2)]
    assert same_target(written, saved.version)


def test_rewriting_the_same_expectation_changes_nothing_and_a_new_one_bumps_the_skill():
    saved = researched()
    assert with_research(saved, {'SQL': {**expectation(), 'research_id': str(ObjectId())}}, now()) is None
    assert with_research(saved, {'SQL': {**expectation(), 'examples': [{'name': 'Only one'}]}}, now()) is None
    rewritten = with_research(saved, {'SQL': expectation(examples=('CTEs', 'Indexes', 'Joins'))}, now())
    assert rewritten.skills[0].version == 3 and [e.name for e in rewritten.skills[0].expectation.examples] == ['CTEs', 'Indexes', 'Joins']


def test_user_edits_never_count_or_change_the_expectation_and_the_confirmation_ignores_it():
    saved = researched()
    assert revise(saved, goal(skills=[skill()]), 'review', now()) == (None, False)
    assert revise(saved, goal(skills=[skill(expectation=expectation('Forged.'))]), 'chat', now()) == (None, False)
    refined, new_target = revise(saved, goal(skills=[skill(required_experience_months=6), skill('Python')], location='Singapore'), 'chat', now())
    assert not new_target and refined.skills[0].expectation == saved.skills[0].expectation and refined.skills[1].expectation is None
    unresearched = first()
    assert confirmable(unresearched) == confirmable(with_research(unresearched, {'SQL': expectation()}, now()))
    replaced, new_target = revise(saved, goal(role='Engineer'), 'review', now())
    assert new_target and replaced.skills[0].expectation is None


def test_recording_research_skips_a_changed_target_and_retries_once_after_a_concurrent_change(database):
    store = GoalStore(database)
    store.ensure_indexes()
    saved, _ = store.persist_target(goal(source_review_id=str(ObjectId()), source_review_version=1), 'jd')
    goal_id = str(saved['_id'])
    assert store.record_research(OWNER, goal_id, 2, {'SQL': expectation()}) is None
    assert store.stored(OWNER).skills[0].expectation is None
    find = store.goals.find_one
    calls = []
    def concurrent(query, *args, **kwargs):
        row = find(query, *args, **kwargs)
        if not calls:
            calls.append(1)
            store.goals.update_one({'_id': row['_id']}, {'$set': {'location': 'Singapore', 'skills.0.version': 5}})
        return row
    store.goals.find_one = concurrent
    written = store.record_research(OWNER, goal_id, 1, {'SQL': expectation()})
    store.goals.find_one = find
    stored = store.stored(OWNER)
    assert written is not None and stored.version == saved['version'] and stored.location == 'Singapore'
    assert stored.skills[0].version == 6 and stored.skills[0].expectation.examples[0].name == 'Window functions'
    assert stored.changes[-1].kind == 'research'
    assert store.record_research(OWNER, goal_id, 1, {'SQL': expectation()}) is None


def test_a_refinement_keeps_the_requirement_reference_when_the_source_item_id_changes():
    saved = first()
    changed, _ = revise(saved, goal(skills=[skill(item_id='new-source-id', required_experience_months=24)]), 'chat', now())
    assert changed.skills[0].item_id == saved.skills[0].item_id
    assert changed.skills[0].version == 2
