import asyncio
import json
import os
from types import SimpleNamespace
from uuid import uuid4

import pytest
from bson import ObjectId
from pymongo import MongoClient

from app.ai.errors import AIError
from app.ai.sub_skill_contracts import MAX_FILL_SKILLS, SubSkillFill
from app.domain.sub_skill_fill import attempt_key
from app.repositories.goals import GoalStore, now
from app.schemas.analysis import CareerGoal, mongo_document
from app.workflows.sub_skill_fill import SubSkillFiller, fill_batches


@pytest.mark.parametrize('count', [1, 11, 12, 13, 60, 61, 121, 200])
def test_fill_batches_cover_every_target_in_order_and_fit_the_provider_contract(count):
    targets = list(range(count))
    batches = list(fill_batches(targets))
    assert [target for batch in batches for target in batch] == targets
    assert max(map(len, batches)) <= MAX_FILL_SKILLS
    assert (len(batches) == 1) == (count < 12)


@pytest.fixture
def goal_store():
    uri = os.getenv('MONGODB_TEST_URI')
    if not uri:
        pytest.skip('Requires disposable MongoDB')
    with MongoClient(uri, serverSelectionTimeoutMS=3000) as client:
        db = client['elo_sub_skill_test_' + uuid4().hex]
        try:
            store = GoalStore(db)
            store.ensure_indexes()
            goal = CareerGoal(_id=str(ObjectId()), version=1, user_id=str(uuid4()), role='Analyst', field='Data',
                target_type='specific_job', requirements_source='pasted_jd', readiness='pending',
                skill_mapping_version='v1', generation_version='v1', created_at=now(), updated_at=now(),
                skills=[dict(name=f'Skill {i}', item_id=f'item-{i}', category='Technical', priority='required',
                             origin='employer') for i in range(61)])
            db.career_goals.insert_one({**mongo_document(goal), 'record_type': 'goal'})
            yield store, goal
        finally:
            client.drop_database(db.name)


@pytest.mark.parametrize('failure', [False, True])
def test_fill_joins_batches_in_goal_order_and_only_backs_off_failed_skills(goal_store, failure):
    store, goal = goal_store
    calls = []

    async def exercise():
        together = asyncio.Barrier(2)

        async def generate(request, operation, current_revision):
            await current_revision()
            data = json.loads(request.context)
            assert len(data['skills']) == 61
            refs = [item['ref'] for item in data['fill']]
            calls.append(refs)
            await asyncio.wait_for(together.wait(), timeout=3)
            if refs[0] == '0' and failure:
                raise AIError('timeout')
            return SimpleNamespace(data=SubSkillFill(skills=[{'ref': ref, 'sub_skills': [
                {'name': 'Shared concept', 'importance': 'essential'},
                {'name': 'Technique ' + ref, 'importance': 'important'}]} for ref in refs]))

        app = SimpleNamespace(state=SimpleNamespace(goal_store=store, ai=SimpleNamespace(generate=generate)))
        filler = SubSkillFiller(app, store.db)
        await filler.run(goal.user_id)
        await filler.run(goal.user_id)
        return filler.store.attempts(goal.id)

    attempts = asyncio.run(exercise())
    assert len(calls) == 2
    assert sorted(int(ref) for batch in calls for ref in batch) == list(range(61))
    latest = store.stored(goal.user_id)
    assert latest.version == goal.version and len(latest.changes) == 1
    first_success = 31 if failure else 0
    for index, skill in enumerate(latest.skills):
        attempt = attempts[attempt_key(goal.skills[index])]
        if index < first_success:
            assert not skill.sub_skills and attempt['state'] == 'failed' and attempt['failures'] == 1
        else:
            expected = ['Shared concept'] if index == first_success else []
            assert [item.name for item in skill.sub_skills] == [*expected, f'Technique {index}']
            assert attempt['state'] == 'done' and skill.version == 2


def test_fill_preserves_a_skill_edited_during_generation(goal_store):
    store, goal = goal_store

    async def generate(request, operation, current_revision):
        refs = [item['ref'] for item in json.loads(request.context)['fill']]
        if '0' in refs:
            store.goals.update_one({'user_id': goal.user_id}, {'$set': {'skills.0.name': 'New name', 'skills.0.version': 2}})
        return SimpleNamespace(data=SubSkillFill(skills=[{'ref': ref, 'sub_skills': [
            {'name': 'Technique ' + ref, 'importance': 'essential'}]} for ref in refs]))

    async def exercise():
        app = SimpleNamespace(state=SimpleNamespace(goal_store=store, ai=SimpleNamespace(generate=generate)))
        await SubSkillFiller(app, store.db).run(goal.user_id)

    asyncio.run(exercise())
    edited, *others = store.stored(goal.user_id).skills
    assert edited.name == 'New name' and not edited.sub_skills
    assert all(skill.sub_skills for skill in others)


def test_stale_batch_discards_the_pass_without_consuming_retries(goal_store):
    store, goal = goal_store

    async def generate(request, operation, current_revision):
        refs = [item['ref'] for item in json.loads(request.context)['fill']]
        if '0' not in refs:
            store.goals.update_one({'user_id': goal.user_id}, {'$inc': {'version': 1}})
            await current_revision()
        return SimpleNamespace(data=SubSkillFill(skills=[{'ref': ref, 'sub_skills': [
            {'name': 'Technique ' + ref, 'importance': 'essential'}]} for ref in refs]))

    async def exercise():
        app = SimpleNamespace(state=SimpleNamespace(goal_store=store, ai=SimpleNamespace(generate=generate)))
        filler = SubSkillFiller(app, store.db)
        await filler.run(goal.user_id)
        assert not filler.store.attempts(goal.id)

    asyncio.run(exercise())
    assert not any(skill.sub_skills for skill in store.stored(goal.user_id).skills)
