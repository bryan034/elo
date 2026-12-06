"""Career tells Assessment after each committed change to its assessment inputs and never fails the user's write."""
import asyncio
import json
import logging
import os
from contextlib import contextmanager
from datetime import datetime, timezone
from uuid import uuid4
import httpx
import pytest
from bson import ObjectId
from fastapi.testclient import TestClient
from pymongo import MongoClient
from app.assessment.inputs import Changes, collector, inputs_changed
from app.clients.assessment import AssessmentClient
from app.domain.review import MAPPING_VERSION
from app.main import create_app
from app.repositories.goals import GoalError, GoalStore, now
from app.repositories.research import ResearchStore
from app.repositories.reviews import ReviewStore
from app.repositories.workspace import WorkspaceStore
from app.schemas.analysis import Generation, InterviewResearch, context_for
from app.schemas.goals import SaveGoal
from app.schemas.jd import JDExtraction, SaveReview

OWNER = '11111111-1111-4111-8111-111111111111'
TOKEN = 'Bearer synthetic-owner-token'
GENERATION = Generation(provider='fixture', model='fixture', prompt_version='test', generated_at=datetime.now(timezone.utc))
OUTPUT = {'role': 'Analyst', 'field': 'Data', 'company': None, 'skills': [{'name': 'SQL', 'category': 'Technical', 'priority': 'required',
          'origin': 'employer', 'evidence': 'Query data with SQL.'}], 'non_skill_requirements': []}


class Assessment:
    """Synthetic Assessment endpoint that records each notification."""

    def __init__(self, status=202, error=None):
        self.requests, self.status, self.error = [], status, error

    def __call__(self, request):
        self.requests.append(request)
        if self.error: raise self.error
        return httpx.Response(self.status)

    def client(self):
        return AssessmentClient(httpx.AsyncClient(base_url='http://assessment.test', transport=httpx.MockTransport(self)))


FAILURES = [lambda: Assessment(status=503), lambda: Assessment(error=httpx.ConnectError('synthetic outage')),
            lambda: Assessment(error=httpx.ReadTimeout('synthetic delay'))]


def test_notification_forwards_the_owner_bearer_unchanged():
    assessment = Assessment()
    asyncio.run(assessment.client().inputs_changed(TOKEN))
    request, = assessment.requests
    assert (request.method, request.url.path) == ('POST', '/internal/v1/assessments/inputs-changed')
    assert request.headers['authorization'] == TOKEN and json.loads(request.content) == {'source': 'career'}


@pytest.mark.parametrize('failing', FAILURES)
def test_an_unavailable_assessment_is_logged_without_the_bearer(failing, caplog):
    assessment = failing()
    caplog.set_level(logging.WARNING, 'uvicorn.error.assessment')
    asyncio.run(assessment.client().inputs_changed(TOKEN))
    assert len(assessment.requests) == 1 and caplog.records
    assert 'synthetic-owner-token' not in caplog.text


def test_an_unexpected_notification_failure_is_logged_not_raised(caplog):
    caplog.set_level(logging.WARNING, 'uvicorn.error.assessment')
    assessment = Assessment(error=RuntimeError('synthetic fault'))

    async def run():
        client = assessment.client()
        client.schedule(TOKEN)
        await client.close()
        assert not client.tasks

    asyncio.run(run())
    assert 'RuntimeError' in caplog.text and 'synthetic-owner-token' not in caplog.text


def test_changes_coalesce_per_request_and_later_background_changes_notify_each():
    sent = []

    async def run():
        changes = Changes(TOKEN, sent.append, asyncio.get_running_loop())
        bound = collector.set(changes)
        try:
            inputs_changed()
            await asyncio.to_thread(inputs_changed)
        finally:
            collector.reset(bound)
        assert sent == []
        changes.close()
        assert sent == [TOKEN]
        await asyncio.to_thread(changes.mark)
        await asyncio.sleep(0.01)
        assert sent == [TOKEN, TOKEN]
        quiet = Changes(TOKEN, sent.append, asyncio.get_running_loop())
        quiet.close()

    asyncio.run(run())
    inputs_changed()
    assert sent == [TOKEN, TOKEN]


class Goals:
    """Stands in for GoalStore: a successful deletion commits; a stale one is rejected before writing."""

    def __init__(self, stale=False):
        self.stale = stale

    def delete_current(self, owner, key, goal_id, expected_version):
        if self.stale: raise GoalError('Your career goal changed. Reload before deleting it.')
        inputs_changed()
        return {'selection_version': expected_version + 1, 'goal': None}

    def current(self, owner):
        return {'selection_version': 1, 'goal': None}

    def goal_allowance(self, owner, plan):
        return None


def run_api(assessment, goals):
    def profile(request):
        return httpx.Response(200, json={'id': OWNER, 'email_verified': True} if request.url.path.endswith('/session') else {'onboarding_complete': True})
    app = create_app(profile_client=httpx.AsyncClient(base_url='http://profile.test', transport=httpx.MockTransport(profile)),
                     assessment_client=assessment.client())
    with TestClient(app) as client:
        client.app.state.goal_store = goals
        deleted = client.request('DELETE', '/api/v1/career/goals/current', json={'goal_id': str(ObjectId()), 'expected_selection_version': 1},
                                 headers={'Authorization': TOKEN, 'Idempotency-Key': str(uuid4())})
        read = client.get('/api/v1/career/goals/current', headers={'Authorization': TOKEN})
    assert read.status_code == 200
    return deleted


@pytest.mark.parametrize('endpoint', [Assessment, *FAILURES])
def test_a_committed_write_notifies_once_and_a_failing_assessment_never_fails_it(endpoint):
    assessment = endpoint()
    response = run_api(assessment, Goals())
    assert response.status_code == 200 and response.json()['selection_version'] == 2
    request, = assessment.requests
    assert request.headers['authorization'] == TOKEN


def test_a_rejected_write_and_a_read_do_not_notify():
    assessment = Assessment()
    assert run_api(assessment, Goals(stale=True)).status_code == 409
    assert assessment.requests == []


@contextmanager
def request_scope():
    sent = []
    changes = Changes(TOKEN, sent.append, None)
    bound = collector.set(changes)
    try:
        yield sent
    finally:
        collector.reset(bound)
        changes.close()


@pytest.fixture
def stores():
    uri = os.getenv('MONGODB_TEST_URI')
    if not uri: pytest.skip('Requires disposable MongoDB')
    mongo = MongoClient(uri, serverSelectionTimeoutMS=3000)
    db = mongo['elo_assessment_notify_test_' + uuid4().hex]
    try:
        goals = GoalStore(db)
        goals.ensure_indexes()
        yield ReviewStore(db), goals, ResearchStore(db)
    finally:
        mongo.drop_database(db.name)
        mongo.close()


def confirmation(reviews, goals):
    key = str(uuid4())
    review = reviews.create(OWNER, str(uuid4()), 'synthetic-digest', JDExtraction.model_validate(OUTPUT), GENERATION, 'text')
    content = review.content
    command = SaveGoal(target_type=review.target_type, role=content.role, field=content.field, company=content.company, location=content.location,
                       seniority_level=content.seniority_level, job_url=content.job_url, employment_type=content.employment_type,
                       review_id=review.id, expected_review_version=review.version, expected_selection_version=0)
    goal = reviews.goal(review, OWNER, key, command)
    return lambda: goals.confirm(OWNER, key, command, goal)


def confirm(reviews, goals):
    return confirmation(reviews, goals)()


def save(reviews, review, content):
    return reviews.save(review.id, OWNER, str(uuid4()), SaveReview.model_validate({'expected_version': review.version, 'content': content}))


def test_goal_creation_and_edits_notify_once_and_replays_stale_or_unchanged_edits_do_not(stores):
    reviews, goals, _ = stores
    create = confirmation(reviews, goals)
    with request_scope() as sent:
        goal = create()['goal']
    assert sent == [TOKEN]
    with request_scope() as sent:
        assert create()['goal'] == goal
    assert sent == []
    saved = reviews.get(goal.id, OWNER)
    content = saved.content.model_dump(mode='json')
    content['skills'][0]['required_experience_months'] = 12
    with request_scope() as sent:
        edited = save(reviews, saved, content)
    assert sent == [TOKEN] and edited.version == saved.version + 1
    with request_scope() as sent, pytest.raises(GoalError):
        save(reviews, saved, content)
    assert sent == []
    with request_scope() as sent:
        assert save(reviews, edited, edited.content.model_dump(mode='json')).version == edited.version
    assert sent == []


def test_goal_deletion_notifies_and_a_stale_deletion_does_not(stores):
    reviews, goals, _ = stores
    current = confirm(reviews, goals)
    with request_scope() as sent, pytest.raises(GoalError):
        goals.delete_current(OWNER, str(uuid4()), current['goal'].id, current['selection_version'] + 1)
    assert sent == []
    with request_scope() as sent:
        goals.delete_current(OWNER, str(uuid4()), current['goal'].id, current['selection_version'])
    assert sent == [TOKEN]


def test_research_completion_notifies_and_repeated_or_rejected_attachments_do_not(stores):
    reviews, goals, research = stores
    current = confirm(reviews, goals)
    goal, selection = current['goal'], current['selection_version']
    context = context_for(goal)
    started = research.begin(context, False)
    stamp = now()
    record = research.finish(context, started['token'], InterviewResearch(_id=str(ObjectId()), version=started['version'],
        skill_mapping_version=MAPPING_VERSION, created_at=stamp, updated_at=stamp, **context.model_dump(), sources=[], skills=[],
        research_status='no_findings', last_researched_at=stamp, generation=GENERATION))
    attach = lambda selection: research.attach(OWNER, goal.id, selection, str(uuid4()), 'synthetic-digest', record, goal_version=goal.version)
    with request_scope() as sent:
        attach(selection)
    assert sent == [TOKEN]
    with request_scope() as sent:
        attach(selection)
    assert sent == []
    with request_scope() as sent, pytest.raises(GoalError):
        attach(selection + 1)
    assert sent == []
    expectation = {'depth': 'Explain joins.', 'examples': [{'name': name, 'source_url': None} for name in ('Window functions', 'Query plans')], 'research_id': record.id, 'written_at': now()}
    with request_scope() as sent:
        assert goals.record_research(OWNER, goal.id, goal.target_revision, {'SQL': expectation}) is not None
    assert sent == [TOKEN]
    with request_scope() as sent:
        assert goals.record_research(OWNER, goal.id, goal.target_revision, {'SQL': expectation}) is None
    assert sent == []


def test_workspace_research_publication_notifies_after_the_readiness_gate_opens(stores):
    reviews, goals, _ = stores
    current = confirm(reviews, goals)
    goal = current['goal']
    workspace = WorkspaceStore(goals, reviews)
    workspace.adopt_goal(OWNER, goal.id, reviews.get(goal.id, OWNER))
    run = workspace.row(OWNER)['workspace']['run_id']
    assert goals.current(OWNER, for_assessment=True)['research_pending']
    with request_scope() as sent:
        workspace.phase(OWNER, goal.id, run, 'researching')
    assert sent == []
    with request_scope() as sent:
        workspace.phase(OWNER, goal.id, run, 'ready')
        assert not goals.current(OWNER, for_assessment=True)['research_pending']
    assert sent == [TOKEN]
    with request_scope() as sent:
        workspace.phase(OWNER, goal.id, run, 'ready')
    assert sent == []
