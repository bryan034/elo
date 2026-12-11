"""Background sub-skill fill: eligibility, one pass at a time, attempts, compare-and-swap writes and failures (synthetic providers)."""
import asyncio
import json
import os
import time
from datetime import timedelta
from types import SimpleNamespace as NS
from uuid import uuid4
import httpx
import pytest
from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pymongo import MongoClient
from pymongo.errors import PyMongoError
from app.ai.adapter import AIAdapter
from app.ai.config import AISettings
from app.ai.contracts import AIInput
from app.ai.errors import AIError
from app.ai.recovery import validation_feedback
from app.ai.sub_skill_contracts import SubSkillFill
from app.api.v1.dependencies import owner
from app.api.v1.workspace import router as workspace_router
from app.domain.competence import calibrated_goal
from app.main import create_app
from app.domain.goal_changes import confirmable, revise
from app.domain.sub_skill_fill import (MAX_FAILURES, attempt_key, eligible, model_context, pending, proposals_by_attempt, retry_at,
                                       target_refs, validator, with_sub_skills)
from app.repositories.goals import GoalStore, now
from app.repositories.sub_skill_fills import SubSkillFillStore
from app.schemas.analysis import CareerGoal, TargetSkill
from app.workflows.sub_skill_fill import SubSkillFiller
from tests.test_workspace import AI, Sources, headers, ingest

OWNER = '11111111-1111-4111-8111-111111111111'
CURRENT = '/api/v1/career/goals/current'
NO_DATABASE = NS(with_options=lambda **options: NS(sub_skill_fills=None))
PYTHON = [{'name': 'Functions', 'importance': 'essential'}, {'name': 'OOP', 'importance': 'important'}, {'name': 'Alembic', 'importance': 'supporting'}]


def skill(name, **values):
    return TargetSkill(**{'name': name, 'category': 'Technical', 'priority': 'required', 'origin': 'employer',
                          'evidence': f'{name} is required.', 'priority_evidence': f'{name} is required.', 'item_id': name.lower(), **values})


def goal(*skills, **values):
    stamp = now()
    data = {'_id': str(ObjectId()), 'user_id': OWNER, 'version': 1, 'skill_mapping_version': 'skills-v1', 'created_at': stamp, 'updated_at': stamp,
            'target_type': 'specific_job', 'field': 'Data', 'role': 'Analyst', 'company': 'Example', 'skills': list(skills),
            'requirements_source': 'pasted_jd', 'generation_version': 'test', 'readiness': 'pending', **values}
    return revise(None, CareerGoal.model_validate(data), 'jd', now())[0]


def fill(**by_ref):
    return SubSkillFill.model_validate({'skills': [{'ref': ref, 'sub_skills': subs} for ref, subs in by_ref.items()]})


class Goals:
    """In-memory goal store with the compare-and-swap the filler relies on."""
    def __init__(self, saved):
        self.saved, self.after_save, self.commits, self.conflicts = saved, None, 0, []

    def stored(self, owner):
        return self.saved

    def skills_for_update(self, owner):
        return self.saved, [s.model_dump(mode='python') for s in self.saved.skills]

    def commit_skills(self, owner, goal, stored_skills, revised):
        self.commits += 1
        if self.conflicts:
            self.conflicts.pop(0)(self)
        if self.saved.version != goal.version or stored_skills != [s.model_dump(mode='python') for s in self.saved.skills]:
            return False
        self.saved = self.saved.model_copy(update={'skills': revised.skills, 'changes': revised.changes})
        return True

    def edit(self, **values):
        self.saved = revise(self.saved, self.saved.model_copy(update=values), 'review', now())[0]


class Attempts:
    def __init__(self):
        self.leased, self.rows = False, {}

    def attempts(self, goal_id):
        return dict(self.rows)

    def claim(self, goal_id, owner, token):
        if self.leased:
            return False
        self.leased = True
        return True

    def release(self, goal_id, token):
        self.leased = False

    def record(self, goal_id, token, results, keep):
        self.rows = {**{k: v for k, v in self.rows.items() if k in keep}, **results}
        return True


class Model:
    def __init__(self, *answers):
        self.answers, self.calls, self.gate, self.feedback, self.during = list(answers), [], None, [], None

    async def generate(self, request, operation, *, current_revision, validate_output=None):
        assert request.stage == 'sub_skill_fill' and operation.stage == 'sub_skill_fill'
        self.calls.append(json.loads(request.context))
        self.feedback.append(validation_feedback.get())
        if self.gate:
            await self.gate.wait()
        if self.during and len(self.calls) == 1:
            self.during()
        await current_revision()
        answer = self.answers.pop(0) if self.answers else None
        if isinstance(answer, BaseException):
            raise answer
        if callable(answer):
            answer = answer(self.calls[-1])
        return NS(data=answer)


def filler(saved, *answers, attempts=None):
    goals, model = Goals(saved), Model(*answers)
    value = SubSkillFiller(NS(state=NS(ai=model, goal_store=goals)), NO_DATABASE)
    value.store = attempts or Attempts()
    goals.after_save = value.notify_threadsafe
    return value, goals, model


def run(coro):
    return asyncio.run(coro)


async def fills(saved, *answers, **options):
    value, goals, model = filler(saved, *answers, **options)
    await value.run(OWNER)
    return value, goals, model


def names(saved):
    return {s.name: [(sub.item_id, sub.name, sub.importance) for sub in s.sub_skills] for s in saved.skills}


def test_an_old_goal_without_sub_skills_gets_them_written_without_a_new_goal_version():
    saved = goal(skill('Python'), skill('SQL'), skill('Git'))
    _, goals, model = run(fills(saved, fill(**{'0': PYTHON, '1': [{'name': 'Joins', 'importance': 'essential'}], '2': []})))
    stored = goals.saved
    assert names(stored) == {'Python': [('sub-1', 'Functions', 'essential'), ('sub-2', 'OOP', 'important'), ('sub-3', 'Alembic', 'supporting')],
                             'SQL': [('sub-1', 'Joins', 'essential')], 'Git': []}
    assert (stored.version, stored.target_revision) == (saved.version, saved.target_revision)
    assert [s.version for s in stored.skills] == [2, 2, 1]
    entry = stored.changes[-1]
    assert (entry.kind, entry.version, entry.fields) == ('research', saved.version, []) and [(c.name, c.fields) for c in entry.skills] == [('Python', ['sub_skills']), ('SQL', ['sub_skills'])]
    python = calibrated_goal(stored).skills[0]
    level = python.competence_target.level
    assert [s.competence_target.level for s in python.sub_skills] == [level, level - 1, level - 2]
    assert stored.skills[0].sub_skills[1].competence_target.level == level - 1
    assert model.calls[0]['role'] == 'Analyst' and [s['name'] for s in model.calls[0]['fill']] == ['Python', 'SQL', 'Git']
    assert model.calls[0]['fill'][0]['evidence'] == 'Python is required.' and model.calls[0]['fill'][0]['priority'] == 'required'


def test_a_confirmed_goal_stays_confirmed_after_the_fill():
    saved = goal(skill('Python'))
    _, goals, _ = run(fills(saved, fill(**{'0': PYTHON})))
    assert goals.saved.skills[0].sub_skills and confirmable(goals.saved) == confirmable(saved)


def test_an_atomic_answer_is_recorded_and_not_asked_again_until_the_skill_changes():
    saved = goal(skill('Git'))
    attempts = Attempts()

    async def scenario():
        value, goals, model = filler(saved, fill(**{'0': []}), fill(**{'0': PYTHON}), attempts=attempts)
        await value.run(OWNER)
        await value.run(OWNER)
        assert len(model.calls) == 1 and goals.saved.skills[0].sub_skills == []
        skills = [goals.saved.skills[0].model_copy(update={'priority': 'preferred'})]
        goals.edit(skills=skills)
        await value.run(OWNER)
        return model.calls, goals.saved

    calls, stored = run(scenario())
    assert len(calls) == 2 and [s.name for s in stored.skills[0].sub_skills] == ['Functions', 'OOP', 'Alembic']


def test_names_repeated_anywhere_in_the_goal_are_dropped_and_existing_sub_skills_are_never_removed():
    git = skill('Git', sub_skills=[{'item_id': 'sub-1', 'name': 'Branching', 'importance': 'essential'}])
    saved = goal(skill('Python'), skill('Java'), skill('SQL'), git)
    answer = fill(**{'0': [{'name': 'Functions', 'importance': 'essential'}, {'name': 'branching', 'importance': 'important'}, {'name': 'SQL', 'importance': 'important'}, {'name': 'OOP', 'importance': 'supporting'}],
                     '1': [{'name': 'oop', 'importance': 'essential'}, {'name': 'functions', 'importance': 'important'}, {'name': 'Streams', 'importance': 'important'}],
                     '2': [{'name': 'Joins', 'importance': 'essential'}]})
    _, goals, model = run(fills(saved, answer))
    assert names(goals.saved) == {'Python': [('sub-1', 'Functions', 'essential'), ('sub-2', 'OOP', 'supporting')], 'Java': [('sub-1', 'Streams', 'important')],
                                  'SQL': [('sub-1', 'Joins', 'essential')], 'Git': [('sub-1', 'Branching', 'essential')]}
    assert [s['ref'] for s in model.calls[0]['fill']] == ['0', '1', '2']
    assert model.calls[0]['skills'][3] == {'ref': '3', 'name': 'Git', 'sub_skills': [{'name': 'Branching', 'importance': 'essential'}]}


def test_a_skill_the_user_adds_is_filled_after_the_save_and_existing_sub_skills_stay():
    python = skill('Python', sub_skills=[{'item_id': 'sub-1', 'name': 'Functions', 'importance': 'essential'}])
    saved = goal(python)

    async def scenario():
        value, goals, model = filler(saved, fill(**{'1': [{'name': 'Pivots', 'importance': 'essential'}]}))
        goals.saved = revise(goals.saved, goals.saved.model_copy(update={'skills': [*goals.saved.skills, skill('Excel')]}), 'chat', now())[0]
        goals.after_save(OWNER)
        await asyncio.sleep(0)
        await asyncio.gather(*value.tasks.values())
        return goals.saved, model

    stored, model = run(scenario())
    assert names(stored) == {'Python': [('sub-1', 'Functions', 'essential')], 'Excel': [('sub-1', 'Pivots', 'essential')]}
    assert [s['name'] for s in model.calls[0]['fill']] == ['Excel']


def test_launching_while_a_pass_runs_does_not_start_a_second_model_call_and_reruns_once_afterwards():
    saved = goal(skill('Python'))

    async def scenario():
        value, goals, model = filler(saved, fill(**{'0': PYTHON}))
        model.gate = asyncio.Event()
        value.launch(OWNER)
        await asyncio.sleep(0.01)
        value.launch(OWNER)
        value.launch(OWNER)
        assert len(value.tasks) == 1 and len(model.calls) == 1
        model.gate.set()
        await asyncio.gather(*value.tasks.values())
        return model.calls, goals.saved

    calls, stored = run(scenario())
    assert len(calls) == 1 and stored.skills[0].sub_skills


def test_two_processes_never_fill_the_same_goal_at_once():
    saved = goal(skill('Python'))
    attempts = Attempts()

    async def scenario():
        first, goals, model = filler(saved, fill(**{'0': PYTHON}), attempts=attempts)
        second = SubSkillFiller(NS(state=NS(ai=model, goal_store=goals)), NO_DATABASE)
        second.store = attempts
        model.gate = asyncio.Event()
        running = asyncio.gather(first.run(OWNER), second.run(OWNER))
        await asyncio.sleep(0.01)
        model.gate.set()
        await running
        return model.calls

    assert len(run(scenario())) == 1


def test_a_concurrent_goal_change_loses_nothing_and_is_written_over():
    saved = goal(skill('Python'), skill('SQL'))

    def concurrent(goals):
        goals.edit(location='Singapore', skills=[goals.saved.skills[0], goals.saved.skills[1].model_copy(update={'priority': 'preferred'})])

    async def scenario():
        value, goals, model = filler(saved, fill(**{'0': PYTHON, '1': [{'name': 'Joins', 'importance': 'essential'}]}), fill(**{'1': [{'name': 'Joins', 'importance': 'essential'}]}))
        goals.conflicts.append(concurrent)
        await value.run(OWNER)
        first = [skill.name for skill in pending(goals.saved, value.store.rows, now())]
        await value.run(OWNER)
        return goals, model, first

    goals, model, first = run(scenario())
    stored = goals.saved
    assert goals.commits == 3 and stored.location == 'Singapore' and stored.version == 2
    assert first == ['SQL'] and stored.skills[1].priority == 'preferred'
    assert [s.name for s in stored.skills[0].sub_skills] == ['Functions', 'OOP', 'Alembic'] and [s.name for s in stored.skills[1].sub_skills] == ['Joins']
    assert len(model.calls) == 2 and [s['name'] for s in model.calls[1]['fill']] == ['SQL']


def test_a_goal_that_keeps_changing_leaves_the_skills_eligible():
    saved = goal(skill('Python'))

    async def scenario():
        value, goals, model = filler(saved, fill(**{'0': PYTHON}))
        goals.conflicts.extend(lambda g: g.edit(location=str(uuid4())) for _ in range(3))
        await value.run(OWNER)
        return value, goals

    value, goals = run(scenario())
    assert goals.commits == 3 and goals.saved.skills[0].sub_skills == []
    assert pending(goals.saved, value.store.attempts(goals.saved.id), now()) == [goals.saved.skills[0]]


def test_a_goal_edited_while_the_model_runs_drops_the_answer_and_fills_the_new_version():
    saved = goal(skill('Python'))

    async def scenario():
        value, goals, model = filler(saved, fill(**{'0': PYTHON}), fill(**{'0': PYTHON}))

        def saved_again():
            goals.edit(location='Singapore')
            value.launch(OWNER)

        model.during = saved_again
        value.launch(OWNER)
        await asyncio.gather(*value.tasks.values())
        return model, goals

    model, goals = run(scenario())
    assert len(model.calls) == 2 and goals.saved.location == 'Singapore' and goals.saved.skills[0].sub_skills
    assert goals.saved.skills[0].version == 2


@pytest.mark.parametrize('error', [AIError('unavailable', True), AIError('timeout', True), AIError('rate_limited', True), RuntimeError('boom'), TimeoutError()])
def test_a_provider_failure_writes_nothing_raises_nothing_and_backs_off_before_a_bounded_retry(error):
    saved = goal(skill('Python'))
    value, goals, model = run(fills(saved, error))
    key = attempt_key(saved.skills[0])
    row = value.store.rows[key]
    assert goals.saved.skills[0].sub_skills == [] and (row['state'], row['failures']) == ('failed', 1) and not value.store.leased
    assert pending(saved, value.store.rows, now()) == []
    assert pending(saved, value.store.rows, now() + timedelta(minutes=2)) == [saved.skills[0]]
    assert retry_at(1, now()) < retry_at(2, now())

    async def retried():
        value.store.rows[key] = {**row, 'retry_at': now() - timedelta(seconds=1)}
        model.answers.append(fill(**{'0': PYTHON}))
        await value.run(OWNER)

    run(retried())
    assert goals.saved.skills[0].sub_skills and value.store.rows[key]['state'] == 'done'


def test_retries_stop_after_the_failure_limit_for_that_skill_version():
    saved = goal(skill('Python'))
    attempts = {attempt_key(saved.skills[0]): {'state': 'failed', 'failures': MAX_FAILURES, 'retry_at': now() - timedelta(days=1)}}
    assert not eligible(saved.skills[0], attempts, now())
    attempts[attempt_key(saved.skills[0])]['failures'] = MAX_FAILURES - 1
    assert eligible(saved.skills[0], attempts, now())


def test_workspace_reports_only_current_skill_breakdowns_with_exhausted_retries():
    missing = [f'Skill {index}' for index in range(45)]
    saved = goal(*(skill(name) for name in missing),
        skill('Still retrying'), skill('Atomic'), skill('Edited'), skill('Pending'),
        skill('Already filled', sub_skills=[{'item_id': 'sub-1', 'name': 'Functions', 'importance': 'essential'}]))
    attempts = Attempts()
    failure = {'state': 'failed', 'failures': MAX_FAILURES, 'retry_at': now() + timedelta(minutes=5)}
    for listed in saved.skills:
        if listed.name in missing or listed.name in ('Already filled', 'Edited'):
            attempts.rows[attempt_key(listed)] = failure
        elif listed.name == 'Still retrying':
            attempts.rows[attempt_key(listed)] = {**failure, 'failures': MAX_FAILURES - 1}
        elif listed.name == 'Atomic':
            attempts.rows[attempt_key(listed)] = {'state': 'done', 'failures': 0, 'retry_at': None}
    edited_skills = [listed.model_copy(update={'priority': 'preferred'}) if listed.name == 'Edited' else listed
                     for listed in saved.skills]
    saved, _ = revise(saved, saved.model_copy(update={'skills': edited_skills}), 'review', now())

    app = FastAPI()
    app.include_router(workspace_router)
    app.dependency_overrides[owner] = lambda: OWNER
    app.state.workspace_store = NS(row=lambda _: {'workspace': {'phase': 'ready', 'kind': 'jd'}},
        rows=NS(update_one=lambda *_: None), goals=NS(current=lambda _: {'goal': saved, 'selection_version': 1}))
    app.state.research_store = None
    app.state.sub_skills = NS(store=attempts, ensure=lambda *_: None)

    with TestClient(app) as client:
        for path in ('/api/v1/career/workspace', '/api/v1/career/workspace/progress'):
            response = client.get(path)
            assert response.status_code == 200
            assert response.json()['unretrieved'] == [{'title': 'Skills breakdown', 'items': missing}]


def test_a_disabled_provider_is_skipped_without_recording_an_attempt():
    saved = goal(skill('Python'))
    value, goals, model = run(fills(saved, AIError('not_configured')))
    assert value.store.rows == {} and goals.saved.skills[0].sub_skills == []


def test_a_storage_outage_ends_the_pass_quietly_and_releases_nothing_it_does_not_hold():
    saved = goal(skill('Python'))

    async def scenario():
        value, goals, model = filler(saved)

        def unavailable(owner):
            raise PyMongoError('down')

        goals.stored = unavailable
        await value.run(OWNER)
        return model

    assert run(scenario()).calls == []


def test_invalid_output_is_repaired_once_with_validation_feedback_then_recorded_as_a_failure():
    saved = goal(skill('Python'), skill('SQL'))
    value, goals, model = run(fills(saved, fill(**{'0': PYTHON}), fill(**{'0': PYTHON, '1': []})))
    assert len(model.calls) == 2 and model.feedback[0] is None
    assert model.feedback[1]['reason'] == 'provenance' and model.feedback[1]['fields'] == ['skills', 'ref']
    assert goals.saved.skills[0].sub_skills and validation_feedback.get() is None
    value, goals, model = run(fills(saved, fill(**{'0': PYTHON}), fill(**{'9': PYTHON, '1': []})))
    assert len(model.calls) == 2 and goals.saved.skills[0].sub_skills == []
    assert {row['failures'] for row in value.store.rows.values()} == {1}


@pytest.mark.parametrize('refs', [{'0': [], '1': []}, {'0': []}, {'0': [], '1': [], '2': []}])
def test_the_model_must_answer_for_exactly_the_requested_skills(refs):
    saved = goal(skill('Python'), skill('SQL'))
    check = validator(target_refs(saved, saved.skills))
    answer = fill(**refs)
    if set(refs) == {'0', '1'}:
        check(answer)
    else:
        with pytest.raises(AIError):
            check(answer)
    with pytest.raises(AIError):
        check(SubSkillFill.model_validate({'skills': [{'ref': '0', 'sub_skills': []}, {'ref': '0', 'sub_skills': []}, {'ref': '1', 'sub_skills': []}]}))


def test_the_provider_contract_is_small_and_strict():
    schema = SubSkillFill.model_json_schema()
    assert set(schema['$defs']['FilledSkill']['properties']) == {'ref', 'sub_skills'}
    assert set(schema['$defs']['ExtractedSubSkill']['properties']) == {'name', 'importance'}
    with pytest.raises(ValueError):
        fill(**{'0': [{'name': f'Part {i}', 'importance': 'supporting'} for i in range(9)]})
    with pytest.raises(ValueError):
        SubSkillFill.model_validate({'skills': [{'ref': '0', 'sub_skills': [], 'item_id': 'sub-1'}]})


def test_the_fill_prompt_carries_the_sub_skill_rules_without_asking_for_learning_items():
    adapter = AIAdapter(AISettings(enabled=True, model='synthetic', api_key='synthetic', base_url='https://example.test/v1',
                                   response_mode='json_schema_strict', context_tokens=16384), None)
    saved = goal(skill('Python'))
    payload = adapter._payload(AIInput(stage='sub_skill_fill', context=model_context(saved, saved.skills)))
    text = payload['messages'][0]['content']
    assert 'near-synonym' in text and 'the sub_skills it needs, 2 to 8' in text and 'ref copied exactly' in text and 'learning_items' not in text
    assert "role's summary and responsibilities" in text
    assert payload['response_format']['json_schema']['name'] == 'sub_skill_fill'
    assert json.loads(payload['messages'][1]['content'])['context']['fill'][0]['name'] == 'Python'


def test_the_fill_context_carries_the_duties_each_skill_serves():
    duty = 'Build data pipelines that feed weekly reports. ' * 10
    saved = goal(skill('Python', centrality='core', context='Writes the pipeline code.'), skill('SQL'),
                 summary='Analyst who automates reporting.', responsibilities=[duty, 'Present findings to managers.'])
    context = json.loads(model_context(saved, saved.skills[:1]))
    assert context['summary'] == 'Analyst who automates reporting.'
    assert context['responsibilities'] == [duty.strip()[:300], 'Present findings to managers.']
    assert context['fill'] == [{'ref': '0', 'name': 'Python', 'category': 'Technical', 'priority': 'required', 'centrality': 'core',
                                'evidence': 'Python is required.', 'context': 'Writes the pipeline code.'}]
    plain = goal(skill('SQL'))
    bare = json.loads(model_context(plain, plain.skills))
    assert bare['summary'] is None and bare['responsibilities'] == []
    assert bare['fill'][0]['centrality'] is None and bare['fill'][0]['context'] is None


def test_with_sub_skills_ignores_proposals_for_another_skill_version_or_a_skill_that_gained_sub_skills():
    saved = goal(skill('Python'), skill('SQL'))
    proposals = proposals_by_attempt(saved, saved.skills, fill(**{'0': PYTHON, '1': [{'name': 'Joins', 'importance': 'essential'}]}))
    moved = saved.model_copy(update={'skills': [saved.skills[0].model_copy(update={'version': 5}), saved.skills[1]]})
    written = with_sub_skills(moved, proposals, now())
    assert [s.name for s in written.skills[0].sub_skills] == [] and [s.name for s in written.skills[1].sub_skills] == ['Joins']
    full = written.skills[1]
    assert with_sub_skills(written.model_copy(update={'skills': [written.skills[0], full]}), proposals, now()) is None


@pytest.fixture
def database():
    uri = os.getenv('MONGODB_TEST_URI')
    if not uri:
        pytest.skip('Requires disposable MongoDB')
    client = MongoClient(uri, serverSelectionTimeoutMS=3000)
    name = 'elo_sub_skill_fill_test_' + uuid4().hex
    try:
        yield client[name]
    finally:
        client.drop_database(name)
        client.close()


def test_mongodb_leases_one_pass_at_a_time_and_prunes_attempts(database):
    store = SubSkillFillStore(database)
    assert store.claim('g', OWNER, 'a') and not store.claim('g', OWNER, 'b')
    assert store.record('g', 'a', {'k1': {'state': 'done'}, 'k2': {'state': 'done'}}, {'k1', 'k2'})
    assert not store.record('g', 'b', {'k3': {'state': 'done'}}, {'k3'})
    store.release('g', 'a')
    assert store.claim('g', OWNER, 'b')
    store.record('g', 'b', {'k3': {'state': 'failed', 'failures': 1, 'retry_at': now() - timedelta(seconds=1)}}, {'k1', 'k3'})
    assert set(store.attempts('g')) == {'k1', 'k3'} and store.attempts('missing') == {}
    assert store.attempts('g')['k3']['retry_at'] <= now()
    database.sub_skill_fills.update_one({'_id': 'g'}, {'$set': {'lease_until': now() - timedelta(seconds=1)}})
    assert store.claim('g', OWNER, 'c')


def test_mongodb_goal_saves_start_the_fill_and_a_changed_goal_rejects_the_stale_write(database):
    store = GoalStore(database)
    store.ensure_indexes()
    first = goal(skill('Python'))
    draft = first.model_copy(update={'source_review_id': str(ObjectId()), 'source_review_version': 1})
    notified = []
    store.after_save = notified.append
    payload, _ = store.persist_target(draft, 'jd')
    assert notified == [OWNER]
    saved, stored_skills = store.skills_for_update(OWNER)
    revised = with_sub_skills(saved, proposals_by_attempt(saved, saved.skills, fill(**{'0': PYTHON})), now())
    database.career_goals.update_one({'_id': payload['_id']}, {'$set': {'location': 'Singapore', 'version': 2}})
    assert not store.commit_skills(OWNER, saved, stored_skills, revised)
    saved, stored_skills = store.skills_for_update(OWNER)
    revised = with_sub_skills(saved, proposals_by_attempt(saved, saved.skills, fill(**{'0': PYTHON})), now())
    assert store.commit_skills(OWNER, saved, stored_skills, revised)
    final = store.stored(OWNER)
    assert final.version == 2 and final.location == 'Singapore' and len(final.skills[0].sub_skills) == 3 and final.changes[-1].kind == 'research'


def test_mongodb_fill_runs_after_a_save_and_a_read_of_an_old_goal(database):
    store = GoalStore(database)
    store.ensure_indexes()

    async def scenario():
        model = Model(fill(**{'0': PYTHON}), fill(**{'1': [{'name': 'Joins', 'importance': 'essential'}]}))
        value = SubSkillFiller(NS(state=NS(ai=model, goal_store=store)), database)
        store.after_save = value.notify_threadsafe
        draft = goal(skill('Python')).model_copy(update={'source_review_id': str(ObjectId()), 'source_review_version': 1})
        await asyncio.to_thread(store.persist_target, draft, 'jd')
        await asyncio.sleep(0.05)
        await asyncio.gather(*value.tasks.values())
        assert [s.name for s in store.stored(OWNER).skills[0].sub_skills] == ['Functions', 'OOP', 'Alembic']
        old = store.stored(OWNER)
        database.career_goals.update_one({'user_id': OWNER, 'record_type': 'goal'}, {'$push': {'skills': skill('SQL').model_dump(mode='python')}})
        value.ensure(OWNER, store.stored(OWNER))
        await asyncio.gather(*value.tasks.values())
        return old, model

    old, model = run(scenario())
    final = store.stored(OWNER)
    assert [s.name for s in final.skills[1].sub_skills] == ['Joins'] and [s.name for s in final.skills[0].sub_skills] == ['Functions', 'OOP', 'Alembic']
    assert len(model.calls) == 2 and [s['name'] for s in model.calls[1]['fill']] == ['SQL']
    assert database.sub_skill_fills.count_documents({}) == 1
    store.finish_delete(OWNER, old.id)
    assert database.sub_skill_fills.count_documents({}) == 0


class FillingAI(AI):
    async def generate(self, request, operation, **kwargs):
        if request.stage != 'sub_skill_fill':
            return await super().generate(request, operation, **kwargs)
        self.calls.append(request)
        refs = [item['ref'] for item in json.loads(request.context)['fill']]
        return NS(data=fill(**{ref: [{'name': 'Joins', 'importance': 'essential'}, {'name': 'Window functions', 'importance': 'supporting'}] for ref in refs}))


@pytest.fixture
def app_flow():
    uri = os.getenv('MONGODB_TEST_URI')
    if not uri:
        pytest.skip('Requires disposable MongoDB')
    mongo = MongoClient(uri, serverSelectionTimeoutMS=3000)
    db, ai = mongo['elo_sub_skill_fill_app_' + uuid4().hex], FillingAI()

    def profile(req):
        if not req.url.path.endswith('/session'):
            return httpx.Response(200, json={'onboarding_complete': True})
        return httpx.Response(200, json={'id': OWNER, 'email_verified': True, 'account_type': 'premium'})

    upstream = httpx.AsyncClient(base_url='http://profile.test', transport=httpx.MockTransport(profile))
    try:
        with TestClient(create_app(database=db, ai=ai, research_client=Sources(), profile_client=upstream)) as client:
            yield client, db, ai
    finally:
        mongo.drop_database(db.name)
        mongo.close()


def wait_for(check, seconds=5):
    deadline = now() + timedelta(seconds=seconds)
    while now() < deadline:
        value = check()
        if value:
            return value
        time.sleep(0.05)
    return check()


def test_saving_a_goal_fills_its_skills_and_reading_an_old_goal_fills_it_again(app_flow):
    client, db, ai = app_flow
    assert ingest((client, db, ai), 'SQL is required.').status_code == 202
    row = wait_for(lambda: next((r for r in [db.career_goals.find_one({'record_type': 'goal'})] if r and r['skills'][0]['sub_skills']), None))
    assert [s['name'] for s in row['skills'][0]['sub_skills']] == ['Joins', 'Window functions']
    assert row['skills'][0]['version'] == 2 and row['changes'][-1]['skills'][0]['fields'] == ['sub_skills']
    current = client.get(CURRENT, headers=headers()).json()['goal']
    parent = current['skills'][0]['competence_target']['level']
    assert [(s['name'], s['competence_target']['level']) for s in current['skills'][0]['sub_skills']] == [('Joins', parent), ('Window functions', max(1, parent - 2))]
    assert sum(1 for call in ai.calls if call.stage == 'sub_skill_fill') == 1
    client.get(CURRENT, headers=headers())
    assert sum(1 for call in ai.calls if call.stage == 'sub_skill_fill') == 1

    db.career_goals.update_one({'record_type': 'goal'}, {'$set': {'skills.0.sub_skills': []}})
    db.sub_skill_fills.delete_many({})
    client.get(CURRENT, headers=headers())
    row = wait_for(lambda: next((r for r in [db.career_goals.find_one({'record_type': 'goal'})] if r and r['skills'][0]['sub_skills']), None))
    assert row and sum(1 for call in ai.calls if call.stage == 'sub_skill_fill') == 2
