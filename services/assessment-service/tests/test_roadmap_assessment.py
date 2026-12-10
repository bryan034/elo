"""Roadmap assessment: closing plans for the gaps of a current Evaluation, with synthetic data and model answers only."""
import asyncio
import copy
import os
import time
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore, Problem
from app.closing import career_prep, check_plan, close_gaps, draft_batch, interview_inputs, plan_gaps
from app.dev_sample import respond
from app.domain import OutputProblem
from app.main import create_app
from app.schemas import PlanBatch, PlanDraft
from tests.test_assessment import H, OWNER, Sources, workspace_version

ROADMAP = '/internal/v1/assessments/roadmap'


class Planner:
    """Synthetic provider: canned dev-sample answers, recording each closing-plan request."""
    configured = True

    def __init__(self, fail=None, edit=None, error=('The adviser provider could not complete this request.', 503, 'model_provider')):
        self.plan_contexts = []
        self.fail, self.edit, self.error = fail, edit, error

    async def generate(self, schema, instructions, context):
        if issubclass(schema, PlanBatch):
            self.plan_contexts.append(copy.deepcopy(context))
            if self.fail and self.fail(context):
                raise Problem(*self.error)
            answer = respond(schema, context)
            if self.edit:
                self.edit(answer, context)
            return schema.model_validate(answer)
        return schema.model_validate(respond(schema, context))

    def planned_refs(self):
        return [gap['ref'] for context in self.plan_contexts for gap in context['gaps']]


def skill(item_id, name):
    return {'item_id': item_id, 'name': name, 'category': 'Technical', 'priority': 'required', 'origin': 'employer',
            'evidence': name + ' required', 'group_operator': 'all',
            'expectation': {'depth': 'Writes ' + name + ' for production features.', 'research_id': 'r1',
                            'written_at': '2026-11-01T00:00:00+00:00', 'examples': [{'name': name + ' service feature'}]}}


def sources(*names):
    data = Sources()
    data.goal['skills'] = [{**data.goal['skills'][0], 'expectation': skill('req1', 'Python')['expectation'],
                            'competence_target': {'level': 7}}]
    data.goal['skills'] += [skill('req' + str(index + 2), name) for index, name in enumerate(names)]
    return data


def evaluate(client):
    response = client.post('/api/v1/assessments', json={'expected_version': workspace_version(client), 'mutation_id': str(uuid4()), 'allow_partial': True}, headers=H)
    assert response.status_code == 202, response.text
    for _ in range(200):
        state = client.get('/api/v1/assessments/current', headers=H).json()
        if (state['operation'] or {}).get('status') in ('succeeded', 'failed'):
            assert state['operation']['status'] == 'succeeded', state['operation']
            return state['result']
        time.sleep(0.01)
    raise AssertionError('The evaluation did not finish.')


def request(client, result):
    return client.post(ROADMAP, json={'evaluation_id': result['id'], 'evaluation_input_hash': result['input_hash']}, headers=H)


def settle(client):
    for _ in range(200):
        state = client.get(ROADMAP, headers=H).json()
        if state['status'] != 'running':
            return state
        time.sleep(0.01)
    raise AssertionError('The roadmap assessment did not finish.')


def outcome(ref, **fields):
    return {'ref': ref, 'kind': 'job_skill', 'name': ref, 'relevance': 'high', 'match_status': 'supported',
            'demonstrated_score': 6, 'required_score': 6, 'components': [], 'priority': 'required', **fields}


def evaluation(**fields):
    return {'id': 'e1', 'input_hash': 'h1', 'role': 'Developer', 'target_type': 'specific_job', 'inputs': {'goal_id': 'g1'},
            'job_skill_gaps': [], 'interview_prep_gaps': [], 'priorities': [], 'source_snapshot': {}, **fields}


def test_job_skills_get_a_plan_only_when_a_gap_remains_and_follow_the_evaluation_priorities():
    result = evaluation(priorities=['job:below', 'job:unknown'], job_skill_gaps=[
        outcome('job:met'), outcome('job:unused', relevance='none', demonstrated_score=None),
        outcome('job:partial', match_status='partial'), outcome('job:unknown', demonstrated_score=None, match_status='uncertain'),
        outcome('job:below', demonstrated_score=3, priority='preferred'), outcome('job:unrated', relevance=None, demonstrated_score=None)])
    gaps = plan_gaps(result, [])
    assert [gap['input']['ref'] for gap in gaps] == ['job:below', 'job:unknown', 'job:partial', 'job:unrated']
    assert [gap['priority'] for gap in gaps] == [1, 2, 3, 4]
    assert gaps[0]['input']['baseline_level'] == 3 and gaps[0]['input']['final_level'] == 6


def test_interview_plans_use_every_research_field_career_prep_and_evaluation_gaps_per_round():
    findings = [
        {'field': 'recruitment_stages', 'value': 'Online test, then two interviews.', 'scope': 'exact'},
        {'field': 'interview_questions', 'value': 'Explain a SQL join.', 'round_number': 1, 'round_name': 'Technical screen', 'scope': 'exact'},
        {'field': 'round_format', 'value': '45 minute video call.', 'round_number': 1, 'scope': 'exact'},
        {'field': 'difficulty', 'value': 'Rated hard.', 'round_number': 2, 'scope': 'similar'}]
    result = evaluation(
        source_snapshot={'research': {'intelligence': {'categories': {'interview_intelligence': {'findings': findings}}}}},
        interview_prep_gaps=[{'ref': 'interview:f1', 'kind': 'interview_preparation', 'name': 'Explain a SQL join.', 'field': 'interview_questions',
                              'round_number': 1, 'match_status': 'uncertain', 'recommendation': 'Practise out loud.'}])
    suggestions = [{'round_number': 2, 'field': 'interview_questions', 'value': 'Walk through a system you built.', 'prep': 'Pick one project.'},
                   {'round_number': 3, 'field': 'round_duration', 'value': 'About an hour.'}]
    plans = interview_inputs(result, suggestions)
    assert [(plan['ref'], plan['name']) for plan in plans] == [
        ('interview:round-1', 'Technical screen'), ('interview:round-2', 'Interview round 2'), ('interview:round-3', 'Interview round 3')]
    first = plans[0]
    assert [f['field'] for f in first['findings']] == ['interview_questions', 'round_format']
    assert first['gaps'][0]['recommendation'] == 'Practise out loud.'
    assert first['process']['findings'][0]['field'] == 'recruitment_stages'
    assert plans[1]['suggestions'][0]['prep'] == 'Pick one project.' and plans[1]['findings'][0]['field'] == 'difficulty'
    whole = interview_inputs(evaluation(source_snapshot={'research': {'intelligence': {'categories': {'interview_intelligence': {
        'findings': [findings[0]]}}}}}), [])
    assert [plan['ref'] for plan in whole] == ['interview:process'] and 'process' not in whole[0]
    assert interview_inputs(evaluation(), []) == []
    gaps = plan_gaps(evaluation(job_skill_gaps=[outcome('job:a', demonstrated_score=None)]), suggestions)
    assert [gap['input']['ref'] for gap in gaps] == ['job:a', 'interview:round-2', 'interview:round-3']


def test_career_prep_is_optional_and_untrusted():
    class Career:
        def __init__(self, answer):
            self.answer, self.paths = answer, []

        async def read(self, service, path, token, params=None):
            self.paths.append((service, path))
            if isinstance(self.answer, Problem):
                raise self.answer
            return self.answer

    items = [{'round_number': 1, 'field': 'interview_questions', 'value': 'Why this team?'}, 'not an item']
    ready = Career({'status': 'ready', 'suggestions': {'goal_id': 'g1', 'items': items}})
    assert asyncio.run(career_prep(ready, 'Bearer t', 'g1')) == items[:1]
    assert ready.paths == [('career', '/api/v1/career/goals/g1/interview-prep')]
    assert asyncio.run(career_prep(Career({'status': 'ready', 'suggestions': {'goal_id': 'other', 'items': items}}), 'Bearer t', 'g1')) == []
    assert asyncio.run(career_prep(Career({'status': 'missing', 'suggestions': None}), 'Bearer t', 'g1')) == []
    assert asyncio.run(career_prep(Career(Problem('Unavailable.', 503, 'upstream')), 'Bearer t', 'g1')) == []
    assert asyncio.run(career_prep(ready, 'Bearer t', '../profile')) == [] and len(ready.paths) == 1
    with pytest.raises(Problem):
        asyncio.run(career_prep(Career(Problem('Sign in.', 401, 'session')), 'Bearer t', 'g1'))


def job_gap(ref='job:a', baseline=3, target=6, examples=('Payments API',)):
    result = evaluation(job_skill_gaps=[outcome(ref, demonstrated_score=baseline, required_score=target, match_status='partial',
                                                expectation={'depth': 'Designs APIs.', 'examples': [{'name': e} for e in examples]})])
    return plan_gaps(result, [])[0]


def step(id, level=None, *, diagnostic=False, proves=None, tasks=('t',)):
    return {'id': id, 'title': 'Step ' + id, 'done_when': 'Done.', 'diagnostic': diagnostic, 'level_after': level, 'proves_example': proves,
            'tasks': [{'id': id + '-' + task, 'title': 'Solve LeetCode 175 and 176', 'est_minutes': 60} for task in tasks]}


def draft(ref, *steps):
    return PlanDraft.model_validate({'ref': ref, 'baseline_summary': 'Now.', 'target_summary': 'Then.', 'steps': list(steps)})


def test_a_valid_plan_takes_levels_from_the_evaluation_and_depth_from_the_expectation():
    gap = job_gap()
    plan = check_plan(draft('job:a', step('a', 4), step('b', 6, proves='Payments API')), gap)
    assert plan['baseline'] == {'level': 3, 'summary': 'Now.'} and plan['target'] == {'level': 6, 'summary': 'Designs APIs.'}
    assert plan['priority'] == 1 and plan['input_hash'] == gap['input_hash'] and plan['kind'] == 'job_skill'


@pytest.mark.parametrize('gap,steps,message', [
    (job_gap(), [step('a', 4), step('a', 6, proves='Payments API')], 'step ids'),
    (job_gap(), [step('a', 4, tasks=('x',)), step('b', 6, proves='Payments API', tasks=('y', 'y'))], 'task ids'),
    (job_gap(), [step('a', 5), step('b', 4), step('c', 6, proves='Payments API')], 'never decrease'),
    (job_gap(), [step('a', 4), step('b', 5, proves='Payments API')], 'level_after 6'),
    (job_gap(), [step('a'), step('b', 6, proves='Payments API')], 'need level_after'),
    (job_gap(), [step('a', 4), step('b', 6, proves='Another example')], 'copied exactly'),
    (job_gap(), [step('a', 4), step('b', 6)], 'at least one step'),
    (job_gap(baseline=None), [step('a', 4), step('b', 6, proves='Payments API')], 'diagnostic'),
    (plan_gaps(evaluation(source_snapshot={'research': {'intelligence': {'categories': {'interview_intelligence': {
        'findings': [{'field': 'difficulty', 'value': 'Hard.'}]}}}}}), [])[0], [step('a', diagnostic=True), step('b', 3)], 'level_after null')])
def test_invalid_plans_are_rejected_with_repair_feedback(gap, steps, message):
    with pytest.raises(OutputProblem) as error:
        check_plan(draft(gap['input']['ref'], *steps), gap)
    assert message in error.value.feedback


class Scripted:
    configured = True

    def __init__(self, *answers):
        self.answers, self.contexts = list(answers), []

    async def generate(self, schema, instructions, context):
        self.contexts.append(copy.deepcopy(context))
        return schema.model_validate(self.answers.pop(0))


def answer(*drafts):
    return {'plans': [d.model_dump(mode='json') for d in drafts]}


def test_one_repair_call_fixes_only_rejected_plans_and_a_plan_that_still_fails_is_left_out():
    gaps = plan_gaps(evaluation(job_skill_gaps=[outcome(ref, demonstrated_score=3, match_status='partial') for ref in ('job:a', 'job:b', 'job:c')]), [])
    good = lambda ref: draft(ref, step('a', 4), step('b', 6))
    bad = lambda ref: draft(ref, step('a', 6), step('b', 4))
    model = Scripted(answer(good('job:a'), bad('job:b'), bad('job:c')), answer(good('job:b'), bad('job:c')))
    drafted = asyncio.run(draft_batch(model, gaps))
    assert [plan['ref'] for plan in drafted['plans']] == ['job:a', 'job:b'] and drafted['failed'] == ['job:c']
    repair = model.contexts[1]
    assert [gap['ref'] for gap in repair['gaps']] == ['job:b', 'job:c']
    assert len(repair['validation_feedback']) == 2 and 'never decrease' in repair['validation_feedback'][0]
    assert [plan['ref'] for plan in repair['previous_output']] == ['job:b', 'job:c']

    saved = []

    async def save(stage):
        saved.append(stage)
    model = Scripted(answer(good('job:a'), bad('job:b'), bad('job:c')), answer(good('job:b'), bad('job:c')))
    plans, status = asyncio.run(close_gaps(model, gaps, None, {}, save))
    assert status == 'partial' and [plan['ref'] for plan in plans] == ['job:a', 'job:b'] and saved == ['planned_1']


def test_a_ready_evaluation_is_planned_in_the_background_then_reused_until_a_gap_changes():
    data = sources('SQL', 'Go', 'Rust', 'Java')
    model = Planner()
    with TestClient(create_app(MemoryStore(), data, model)) as client:
        assert client.get(ROADMAP, headers=H).json() == {'status': 'missing', 'stage': None, 'assessment': None, 'error': None}
        result = evaluate(client)
        started = request(client, result)
        assert started.status_code == 202 and started.json()['status'] == 'running'
        state = settle(client)
        assert state['status'] == 'ready', state
        assessment = state['assessment']
        refs = [plan['ref'] for plan in assessment['plans']]
        assert assessment['status'] == 'complete' and assessment['evaluation_id'] == result['id']
        assert set(refs) == {gap['ref'] for gap in result['job_skill_gaps']} and len(refs) == 5
        assert [plan['priority'] for plan in assessment['plans']] == [1, 2, 3, 4, 5]
        python = next(plan for plan in assessment['plans'] if plan['name'] == 'Python')
        assert python['target']['summary'] == 'Writes Python for production features.'
        assert any(step['proves_example'] == 'Python service feature' for step in python['steps'])
        assert len(model.plan_contexts) == 2

        again = request(client, result)
        assert again.status_code == 200 and again.json()['assessment']['id'] == assessment['id'] and len(model.plan_contexts) == 2

        data.goal['skills'].append(skill('req9', 'Docker'))
        data.goal['version'] += 1
        changed = evaluate(client)
        assert request(client, changed).status_code == 202
        updated = settle(client)['assessment']
        assert model.planned_refs()[-1:] == ['job:req9'] and len(model.plan_contexts) == 3
        assert updated['id'] != assessment['id'] and len(updated['plans']) == 6
        kept = {plan['ref']: plan for plan in updated['plans']}
        assert all(kept[plan['ref']]['steps'] == plan['steps'] for plan in assessment['plans'])


def test_only_the_owners_current_evaluation_can_be_planned():
    data = sources()
    with TestClient(create_app(MemoryStore(), data, Planner())) as client:
        assert client.post(ROADMAP, json={'evaluation_id': 'none', 'evaluation_input_hash': 'none'}, headers=H).json()['code'] == 'evaluation_changed'
        result = evaluate(client)
        wrong = client.post(ROADMAP, json={'evaluation_id': result['id'], 'evaluation_input_hash': 'other'}, headers=H)
        assert wrong.status_code == 409 and wrong.json()['code'] == 'evaluation_changed'
        data.source['cv_version'] += 1
        outdated = request(client, result)
        assert outdated.status_code == 409 and outdated.json()['code'] == 'evaluation_changed'


def test_a_gap_whose_model_call_still_fails_is_left_out_and_the_assessment_finishes():
    data = sources('SQL', 'Go', 'Rust', 'Java')
    model = Planner(fail=lambda context: any(gap['name'] == 'Java' for gap in context['gaps']))
    with TestClient(create_app(MemoryStore(), data, model)) as client:
        result = evaluate(client)
        assert request(client, result).status_code == 202
        state = settle(client)
        assert state['status'] == 'ready' and state['assessment']['status'] == 'partial'
        planned = {plan['name'] for plan in state['assessment']['plans']}
        assert 'Java' not in planned and {'SQL', 'Go', 'Rust'} <= planned


def test_a_failed_operation_reports_its_error_and_a_retry_skips_finished_batches():
    data = sources('SQL', 'Go', 'Rust', 'Java')
    failing = {'on': True}
    model = Planner(fail=lambda context: failing['on'] and any(gap['name'] == 'Java' for gap in context['gaps']),
                    error=('The adviser is waiting for provider capacity.', 429, 'model_quota'))
    with TestClient(create_app(MemoryStore(), data, model)) as client:
        result = evaluate(client)
        assert request(client, result).status_code == 202
        state = settle(client)
        assert state['status'] == 'failed' and state['error']['code'] == 'model_quota' and state['assessment'] is None
        assert len(model.plan_contexts) == 2
        failing['on'] = False
        assert request(client, result).status_code == 202
        state = settle(client)
        assert state['status'] == 'ready' and len(state['assessment']['plans']) == 5
        assert len(model.plan_contexts) == 3 and any(gap['name'] == 'Java' for gap in model.plan_contexts[-1]['gaps'])


def test_interview_rounds_are_planned_after_job_skills_with_unavailable_career_prep():
    class Researched(Sources):
        async def read(self, service, path, token, params=None):
            if path.endswith('/interview-prep'):
                raise Problem('Career is unavailable.', 503, 'upstream')
            answer = await super().read(service, path, token, params)
            if service == 'career':
                answer['research'] = {'_id': 'r1', 'version': 1, 'intelligence': {'categories': {'interview_intelligence': {
                    'status': 'completed', 'findings': [
                        {'finding_id': 'f0000000000000001', 'field': 'interview_questions', 'value': 'Explain a Python generator.',
                         'round_number': 1, 'round_name': 'Technical screen', 'scope': 'exact'},
                        {'finding_id': 'f0000000000000002', 'field': 'round_format', 'value': 'Panel of three, 60 minutes.',
                         'round_number': 2, 'scope': 'exact'}]}}}}
            return answer

    model = Planner()
    with TestClient(create_app(MemoryStore(), Researched(), model)) as client:
        result = evaluate(client)
        assert request(client, result).status_code == 202
        plans = settle(client)['assessment']['plans']
    assert [plan['ref'] for plan in plans][-2:] == ['interview:round-1', 'interview:round-2']
    interview = plans[-1]
    assert interview['kind'] == 'interview_preparation' and interview['target']['level'] is None
    assert all(step['level_after'] is None for step in interview['steps']) and interview['steps'][0]['diagnostic']


@pytest.mark.skipif(not os.getenv('MONGODB_TEST_URI'), reason='Set MONGODB_TEST_URI to a disposable MongoDB.')
def test_saved_assessments_are_immutable_and_their_workspace_is_apart_from_the_evaluation_in_mongodb():
    from pymongo import MongoClient
    from elo_shared.runtime import Store
    from app.closing_store import ClosingStore
    with MongoClient(os.environ['MONGODB_TEST_URI'], tz_aware=True) as client:
        name = 'elo_assessment_test_' + uuid4().hex
        try:
            closing = ClosingStore(client[name])
            assert closing.latest(OWNER) is None
            first = {'id': 'a1', 'request_hash': 'r1', 'evaluation_id': 'e1', 'evaluation_input_hash': 'h1', 'input_hash': 'i1',
                     'created_at': '2026-12-01T00:00:00+00:00', 'status': 'complete', 'plans': []}
            closing.save_result(OWNER, first)
            closing.save_result(OWNER, {**first, 'id': 'a2', 'request_hash': 'r2', 'input_hash': 'i2', 'created_at': '2026-12-02T00:00:00+00:00'})
            assert closing.latest(OWNER)['id'] == 'a2' and 'request_hash' not in closing.latest(OWNER)
            with pytest.raises(Problem):
                closing.save_result(OWNER, {**first, 'request_hash': 'other'})
            assert closing.latest('someone-else') is None
            closing.cas(OWNER, 0, closing.load(OWNER))
            assert Store(client[name], 'skill_gap_analyses').load(OWNER)['version'] == 0 and closing.load(OWNER)['version'] == 1
            assert client[name]['roadmap_assessments'].count_documents({'user_id': OWNER}) == 2
        finally:
            client.drop_database(name)


def test_sample_plans_come_from_development_data_and_are_refused_outside_development(monkeypatch):
    monkeypatch.delenv('APP_ENV', raising=False)
    model = Planner(fail=lambda context: True)
    with TestClient(create_app(MemoryStore(), sources('SQL'), model)) as client:
        result = evaluate(client)
        refused = client.post(ROADMAP, json={'evaluation_id': result['id'], 'evaluation_input_hash': result['input_hash'], 'sample': True}, headers=H)
        assert refused.status_code == 403 and refused.json()['code'] == 'sample_unavailable'
    monkeypatch.setenv('APP_ENV', 'development')
    model = Planner(fail=lambda context: True)
    with TestClient(create_app(MemoryStore(), sources('SQL'), model)) as client:
        result = evaluate(client)
        started = client.post(ROADMAP, json={'evaluation_id': result['id'], 'evaluation_input_hash': result['input_hash'], 'sample': True}, headers=H)
        assert started.status_code == 202, started.text
        state = settle(client)
        assert state['status'] == 'ready' and len(state['assessment']['plans']) == 2 and model.plan_contexts == []
