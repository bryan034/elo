"""Development sample goal is a ready, reviewed goal the Assessment can use."""
import os
from uuid import uuid4
import pytest
from pymongo import MongoClient
from app.dev_sample import sample_goal, save_sample_goal
from app.repositories.goals import GoalStore

OWNER = '11111111-1111-4111-8111-111111111111'


def test_sample_goal_is_ready_with_registry_identities():
    goal = sample_goal(OWNER)
    assert goal.readiness == 'ready' and goal.generation and not goal.requirements_need_review
    identities = {skill.name: skill.canonical_skill_id for skill in goal.skills}
    assert identities['Python'] == 'language.python' and identities['SQL'] == 'language.sql'
    assert all(skill.skill_id for skill in goal.skills)


@pytest.fixture
def database():
    uri = os.getenv('MONGODB_TEST_URI')
    if not uri: pytest.skip('Set MONGODB_TEST_URI to a disposable MongoDB.')
    client = MongoClient(uri, serverSelectionTimeoutMS=3000)
    name = 'elo_career_sample_test_' + uuid4().hex
    try:
        yield client[name]
    finally:
        client.drop_database(name); client.close()


def test_saving_the_sample_selects_it_and_replaces_the_previous_goal_in_place(database):
    store = GoalStore(database)
    first = save_sample_goal(store, OWNER)
    second = save_sample_goal(store, OWNER)
    assert second['goal'].role == 'Junior Data Analyst' and second['goal'].id == first['goal'].id
    assert second['goal'].version == first['goal'].version + 1 and second['goal'].target_revision == 2
    assert database.career_goals.count_documents({'user_id': OWNER}) == 1
    assert second['selection_version'] == first['selection_version'] + 1
    assert not second['dependent_results_need_review']
