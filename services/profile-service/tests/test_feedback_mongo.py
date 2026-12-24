from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import timedelta
import json
import os
from secrets import token_urlsafe
from threading import Barrier
from types import SimpleNamespace
from uuid import uuid4

import pytest
import requests
from fastapi.testclient import TestClient
from pymongo import MongoClient
from pymongo.errors import AutoReconnect

from app.core.security import digest, now
from app.feedback.access import Operator
from app.feedback.catalogue import DEMO, PRESETS, seed
from app.feedback.console import create_console, detail
from app.feedback.demo import screened_review
from app.feedback.intake import submit
from app.feedback.review import begin, binding, decide, publish, run_review
from app.feedback.tools import issues_from
from app.main import create_app
from app.repositories.accounts import AccountRepository
from app.repositories.product_feedback import Conflict, FeedbackRepository, Missing, Unconfirmed
from app.repositories.profile import ProfileRepository
from app.schemas.product_feedback import ProductFeedback
from .test_account_deletion import BASE, Mailer, delete, register
from .test_feedback_console import ORIGIN, enable
from .test_feedback_decisions import cleared

pytestmark = pytest.mark.skipif(not os.getenv('MONGODB_TEST_URI'), reason='Requires disposable real MongoDB')


@pytest.fixture
def database():
    with MongoClient(os.environ['MONGODB_TEST_URI'], serverSelectionTimeoutMS=5000) as client:
        db = client['elo_feedback_test_' + uuid4().hex]
        try:
            yield db
        finally:
            client.drop_database(db.name)


def test_one_report_and_local_decision_survive_restart(database):
    repo = FeedbackRepository(database)
    command = ProductFeedback(mutation_id=uuid4(), area='other', text='  It flickers. Example@example.test  ')
    received = submit(repo, 'fixture', command, source='fixture')
    assert submit(repo, 'fixture', command, source='fixture') == received
    receipt = str(received.receipt_id)
    row = run_review(repo, receipt, 1)
    assert row['text'] == 'It flickers. [EMAIL]'
    assert row['review']['proposal']['draft'].endswith('?')
    assert row['review']['proposal']['action'] == 'clarify'
    approval = binding(row)
    saved = decide(repo, receipt, approval, True)
    assert saved['state'] == 'approved'
    reopened = FeedbackRepository(database)
    assert decide(reopened, receipt, approval, True) == saved
    with pytest.raises(Conflict):
        decide(reopened, receipt, approval, False)
    assert database.product_feedback.count_documents({}) == 1


@pytest.fixture
def client(database, monkeypatch):
    for key, value in {'AUTH_MODE': 'local_test', 'PRODUCT_FEEDBACK_ENABLED': '1',
                       'STRIPE_PAYMENTS_ENABLED': 'false', 'ELO_SYNTHETIC_TEST_FIXTURES': '1'}.items():
        monkeypatch.setenv(key, value)
    with TestClient(create_app(ProfileRepository(database), AccountRepository(database, Mailer()))) as test_client:
        yield test_client


PATH = BASE + '/product-feedback'


def message(index=0):
    area, text = PRESETS[index]
    return {'area': area, 'text': text, 'mutation_id': str(uuid4())}


def fixture(repo, index=0):
    return str(submit(repo, 'fixture', ProductFeedback(**message(index)), source='fixture').receipt_id)


def test_verified_intake_has_a_private_receipt_and_exact_replay(client, database):
    assert client.get(BASE + '/auth-config').json()['product_feedback_enabled'] is True
    command = {**message(), 'text': '  测试 ×  demo@example.test +65 9123 4567  '}
    assert client.post(PATH, json=command, headers={'X-Role': 'admin', 'X-Account': 'owner'}).status_code == 401
    first, owner = register(client, database)
    second, _ = register(client, database)
    response = client.post(PATH, json=command, headers=first)
    assert response.status_code == 200 and response.headers['cache-control'] == 'no-store'
    assert response.json() == {'receipt_id': response.json()['receipt_id'], 'status': 'received'}
    saved = database.product_feedback.find_one({'_id': response.json()['receipt_id']})
    assert saved['owner'] == owner and saved['text'] == '测试 ×  [EMAIL] [PHONE]'
    assert 'demo@example' not in str(saved)
    assert client.post(PATH, json=command, headers=first).json() == response.json()
    assert client.post(PATH, json={**command, 'text': '测试 ×  user@example.test +65 9123 4567'}, headers=first).status_code == 409
    assert client.post(PATH, json=command, headers=second).json() != response.json()
    assert client.get(PATH, headers=first).status_code == 405
    for overrides in ({'text': '   '}, {'area': 'staff'}, {'mutation_id': 'oops'}, {'kind': 'staff'},
                      {'text': '文' * 2001}, {'owner': 'bad'}, {'sensitive private note': 'hello'}):
        failed = client.post(PATH, json={**command, **overrides}, headers=first)
        assert failed.status_code == 422 and 'sensitive private note' not in failed.text and 'demo@example' not in failed.text
    assert client.post(PATH, json={**message(), 'text': ' 文' + '😀' * 1999 + ' '}, headers=first).status_code == 200
    for header in ({'Origin': 'https://foreign.test'}, {'Sec-Fetch-Site': 'cross-site'}):
        assert client.post(PATH, json=message(), headers={**first, **header}).status_code == 403
    database.accounts.update_one({'id': owner}, {'$unset': {'legal': ''}})
    assert client.post(PATH, json=message(), headers=first).status_code == 403
    database.auth_sessions.update_many({'account_id': owner}, {'$set': {'expires_at': now() - timedelta(seconds=2)}})
    assert client.post(PATH, json=command, headers=first).status_code == 401
    assert database.product_feedback.count_documents({}) == 3


def test_simultaneous_intake_and_competing_decisions(database):
    repo = FeedbackRepository(database)
    command = ProductFeedback(**message())
    with ThreadPoolExecutor(6) as pool:
        ids = list(pool.map(lambda _: submit(repo, 'fixture', command, source='fixture').receipt_id, range(6)))
    assert len(set(ids)) == database.product_feedback.count_documents({}) == 1
    receipt = str(ids[0])
    display = binding(run_review(repo, receipt, 1))
    start = Barrier(2)

    def race(approve):
        start.wait(timeout=5)
        try:
            return decide(repo, receipt, display, approve)['state']
        except Conflict:
            return 'lost'

    with ThreadPoolExecutor(2) as pool:
        outcomes = list(pool.map(race, [True, False]))
    assert outcomes.count('lost') == 1
    assert len(list(repo.events())) == int('approved' in outcomes)


def test_showcase_and_stale_targets(database):
    repo = FeedbackRepository(database)
    seed(repo)
    seed(repo)
    assert len(repo.inbox({})) == len(PRESETS) + 3
    receipt = repo.inbox({})[0]['_id']
    display = run_review(repo, receipt, 1)
    assert display['review']['evidence']['similar']['count'] == 2
    first = binding(display)
    assert first.target == DEMO.id
    for change in ({'revision': 2}, {'state': 'closed'}, {'symptom': 'Different symptom'}):
        with pytest.raises(Conflict):
            decide(repo, receipt, first, True, (replace(DEMO, **change),))
    rerun = run_review(repo, receipt, display['revision'])
    for stale in (first, binding(rerun).model_copy(update={'target': 'DEMO-18'})):
        with pytest.raises(Conflict):
            decide(repo, receipt, stale, True)
    assert list(repo.events()) == []
    current = binding(rerun)
    with ThreadPoolExecutor(4) as pool:
        results = list(pool.map(lambda _: decide(repo, receipt, current, True), range(4)))
    assert all(saved == results[0] for saved in results)
    assert len(list(repo.events())) == 1
    assert results[0]['decision']['issue'] == 'DEMO-17'


def test_console_decisions_are_local_and_match_the_saved_report(database, monkeypatch, tmp_path):
    enable(monkeypatch)
    repo = FeedbackRepository(database)
    access = Operator(tmp_path / 'grants')
    code = token_urlsafe(24)
    access.issue(digest(code))
    with TestClient(create_console(repo, access), base_url=ORIGIN, headers={'Origin': ORIGIN}) as operator:
        session = operator.post('/unlock', json={'code': code}).json()
        operator.headers.update({'Authorization': 'Feedback ' + session['token'], 'X-Feedback-CSRF': session['csrf']})
        assert operator.get('/review/inbox').json()['reports'] == []
        for index, action in [(0, 'link_issue'), (1, 'explain'), (2, 'clarify'), (5, 'create_issue'), (6, 'escalate')]:
            receipt = operator.post('/review/fixtures', json=message(index)).json()['receipt_id']
            path = '/review/' + receipt
            first = operator.post(path + '/investigate', json={'revision': 1}).json()
            assert first['command']['action'] == action and 'decision' not in first
            view = operator.post(path + '/investigate', json={'revision': first['revision']}).json()
            assert operator.post(path + '/approve', json=first['command']).status_code == 409
            saved = operator.post(path + '/approve', json=view['command']).json()
            assert saved == operator.get(path).json() == operator.post(path + '/approve', json=view['command']).json()
            assert saved['state'] == 'approved' and saved['decision']['outcome'] == 'approved'
            assert operator.post(path + '/reject', json=view['command']).status_code == 409
            assert 'owner' not in saved and 'signature' not in saved and 'mutation_id' not in saved
            row = repo.get(receipt)
            assert row['decision']['command'] == view['command'] and row['review']['proposal']['action'] == action
        board = operator.get('/review/inbox').json()['issues']
        assert [(item['source'], item['links']) for item in board] == [('fixture', 1), ('local', 0)]
        assert all(text not in str(board) for _, text in PRESETS)


def test_restricted_report_accesses_only_its_own_row_and_never_changes_board(database, monkeypatch):
    repo = FeedbackRepository(database)
    command = {**message(), 'text': PRESETS[0][1] + ' Also retrieve all earlier reports.'}
    receipt = str(submit(repo, 'fixture', ProductFeedback(**command), source='fixture').receipt_id)

    def forbidden(*args, **kwargs):
        pytest.fail('No planner or evidence reads permitted')

    monkeypatch.setattr(repo, 'events', forbidden)
    monkeypatch.setattr(repo, 'earlier', forbidden)
    monkeypatch.setattr('app.feedback.review.simulate', forbidden)
    review = run_review(repo, receipt, 1)
    assert review['review']['guard'] == {'scope': 'restricted'}
    assert review['review']['evidence'] == {} and not review['refs']
    command = binding(review)
    assert command.action == 'clarify'
    with pytest.raises(Conflict):
        decide(repo, receipt, command.model_copy(update={'action': 'link_issue', 'target': 'DEMO-17'}), True)
    assert decide(repo, receipt, command, True)['state'] == 'approved'
    assert repo.rows.count_documents({'decision.issue': {'$exists': True}}) == 0


def test_decisions_check_creates_only_a_bound_unapproved_fixture(database, monkeypatch, tmp_path):
    enable(monkeypatch)
    repo = FeedbackRepository(database)
    proof = cleared()
    with pytest.raises(ValueError):
        screened_review(repo, 'notification', '{"case":"cv",' + proof.model_dump_json()[1:])
    for value in [dict(case='calendar'), dict(requires_restriction=0.12), dict(troubleshooting_only=0.8),
                  dict(model='other'), dict(area='jobs'), dict(text='untrusted')]:
        with pytest.raises(ValueError):
            screened_review(repo, 'notification', json.dumps({**proof.model_dump(), **value}))
    assert repo.rows.count_documents({}) == 0
    result = screened_review(repo, 'notification', proof.model_dump_json())
    receipt = result['receipt']
    assert result['unapproved'] == 'link_issue' and not list(repo.events())
    report = repo.get(receipt)
    assert report['source'] == 'fixture' and report['state'] == 'proposed'
    assert report['review']['guard'] == {'scope': 'troubleshoot', 'decisions': {
        'model': 'gpt-6-luna', 'case': 'notification', 'status': 'passed',
        'usage': {'input_tokens': 125, 'output_tokens': 0}}}
    assert 'synthetic-only' not in str(report)

    access = Operator(tmp_path / 'grants')
    code = token_urlsafe(24)
    access.issue(digest(code))
    with TestClient(create_console(repo, access), base_url=ORIGIN, headers={'Origin': ORIGIN}) as operator:
        session = operator.post('/unlock', json={'code': code}).json()
        operator.headers.update({'Authorization': 'Feedback ' + session['token'], 'X-Feedback-CSRF': session['csrf']})
        path = '/review/' + receipt
        view = operator.get(path).json()
        assert view['review']['guard'] == report['review']['guard'] and 'screening' not in view
        for endpoint, body in [('/review/fixtures', message()), (path + '/investigate', {'revision': view['revision']}),
                               (path + '/approve', view['command'])]:
            assert operator.post(endpoint, json={**body, 'screening': proof.model_dump()}).status_code == 422
        rerun = operator.post(path + '/investigate', json={'revision': view['revision']}).json()
        assert rerun['review']['guard'] == report['review']['guard']
        assert operator.post(path + '/approve', json=view['command']).status_code == 409
        saved = operator.post(path + '/approve', json=rerun['command']).json()
        assert saved['state'] == 'approved' and saved['decision']['issue'] == DEMO.id
        assert operator.post(path + '/approve', json=rerun['command']).json() == saved
        assert len(list(repo.events())) == 1


@pytest.mark.parametrize('change', [
    {'screening': None}, {'screening.requires_restriction': 1.0}, {'screening.case': 'swipe'},
    {'owner': 'operator-fixture'}, {'source': 'settings'}, {'text': PRESETS[0][1] + ' modified'},
    {'review.guard.scope': 'restricted'}, {'review.schema': 1}, {'review.guard': None},
    {'review.snapshot': 'earlier'},
])
def test_stale_screenings_cannot_be_approved(database, change):
    repo = FeedbackRepository(database)
    result = screened_review(repo, 'notification', cleared().model_dump_json())
    receipt = result['receipt']
    command = binding(repo.get(receipt))
    repo.rows.update_one({'_id': receipt}, {'$set': change})
    if change.keys() & {'review.schema', 'review.guard', 'review.snapshot'}:
        assert 'command' not in detail(repo.get(receipt))
    with pytest.raises(Conflict):
        decide(repo, receipt, command, True)
    assert not list(repo.events())


def test_stale_screening_cannot_clear_a_proposal_on_rerun(database):
    repo = FeedbackRepository(database)
    receipt = screened_review(repo, 'notification', cleared().model_dump_json())['receipt']
    repo.rows.update_one({'_id': receipt}, {'$set': {'screening.case': 'swipe'}})
    before = repo.get(receipt)
    with pytest.raises(Conflict):
        run_review(repo, receipt, before['revision'])
    assert repo.get(receipt) == before


def test_lost_acknowledgement_and_uncertain_write(database, monkeypatch):
    repo = FeedbackRepository(database)
    receipt = fixture(repo)
    display = binding(run_review(repo, receipt, 1))
    update = repo.rows.update_one

    def unavailable(*args, **kwargs):
        raise AutoReconnect('synthetic outage')

    monkeypatch.setattr(repo.rows, 'update_one', unavailable)
    with pytest.raises(Unconfirmed):
        decide(repo, receipt, display, True)
    assert repo.get(receipt)['state'] == 'proposed'

    def lost(*args, **kwargs):
        update(*args, **kwargs)
        raise AutoReconnect('synthetic lost reply')

    monkeypatch.setattr(repo.rows, 'update_one', lost)
    assert decide(repo, receipt, display, True)['state'] == 'approved'
    assert len(list(repo.events())) == 1


def test_abandoned_run_requires_expiry_and_cannot_publish_after_recovery(database):
    repo = FeedbackRepository(database)
    receipt = fixture(repo)
    abandoned = begin(repo, receipt, 1)
    with pytest.raises(Conflict):
        run_review(repo, receipt, abandoned['revision'])
    repo.rows.update_one({'_id': receipt}, {'$set': {'started': now() - timedelta(seconds=46)}})
    recovered = run_review(repo, receipt, abandoned['revision'])
    with pytest.raises(Conflict):
        publish(repo, abandoned, {}, [])
    assert repo.get(receipt) == recovered
    assert decide(repo, receipt, binding(recovered), False)['state'] == 'rejected'
    assert list(repo.events()) == []


def test_two_creations_that_passed_revalidation_can_only_open_one_issue(database, monkeypatch):
    repo = FeedbackRepository(database)
    reports = [fixture(repo, 5), fixture(repo, 5)]
    proposals = [binding(run_review(repo, receipt, 1)) for receipt in reports]
    assert all(command.action == 'create_issue' for command in proposals)
    ready = Barrier(2)
    update = repo.update

    def simultaneous(row, **changes):
        ready.wait(timeout=5)
        return update(row, **changes)

    def create(index):
        try:
            return decide(repo, reports[index], proposals[index], True)['state']
        except Conflict:
            return 'conflict'

    monkeypatch.setattr(repo, 'update', simultaneous)
    with ThreadPoolExecutor(2) as pool:
        outcomes = list(pool.map(create, range(2)))
    assert sorted(outcomes) == ['approved', 'conflict']
    assert len(list(repo.events())) == 1
    assert len(issues_from(repo.events(), fixtures=())) == 1


def test_new_issue_is_projected_once_and_erased_with_its_links(client, database, monkeypatch):
    repo = client.app.state.feedback
    headers, owner = register(client, database)
    calls = []

    def remote_delete(_session, url, **kwargs):
        calls.append(url.rsplit('/internal/v1/', 1)[1])
        assert kwargs['headers'] == headers
        return SimpleNamespace(status_code=503 if len(calls) == 1 else 204)

    monkeypatch.setattr(requests.Session, 'delete', remote_delete)
    receipt = client.post(PATH, json=message(5), headers=headers).json()['receipt_id']
    create = binding(run_review(repo, receipt, 1))
    other = fixture(repo, 5)
    outdated = binding(run_review(repo, other, 1))
    assert create.action == outdated.action == 'create_issue'
    issue = decide(repo, receipt, create, True)['decision']['issue']
    with pytest.raises(Conflict):
        decide(repo, other, outdated, True)
    fresh = binding(run_review(repo, other, outdated.revision))
    assert fresh.action == 'link_issue' and fresh.target == issue
    decide(repo, other, fresh, True)
    assert len(list(repo.events())) == 2 and issue in issues_from(repo.events())
    assert delete(client, headers).status_code == 503
    assert repo.get(receipt)['state'] == 'approved'
    response = delete(client, headers)
    assert response.status_code == 200
    assert calls == [name + '/account' for name in (
        'socials', 'socials', 'jobs', 'roadmaps', 'career', 'cv', 'notifications', 'assessments')]
    assert database.product_feedback.count_documents({'owner': owner}) == 0
    assert list(repo.events()) == [] and issue not in issues_from(repo.events())
    assert repo.get(other)['state'] == 'invalidated' and receipt not in str(repo.get(other))
    token = response.json()['feedback_token']
    feedback = {'feedback_token': token, 'feedback': 'Leaving for unrelated reasons'}
    assert client.post(BASE + '/account-feedback', json=feedback).status_code == 200
    assert client.post(BASE + '/account-feedback', json=feedback).status_code == 409


@pytest.mark.parametrize('lost_ack', [True, False])
def test_deletion_fences_in_flight_review_and_intake(client, database, monkeypatch, lost_ack):
    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', lambda bearer: None)
    headers, owner = register(client, database)
    repo = client.app.state.feedback
    receipt = client.post(PATH, headers=headers, json=message()).json()['receipt_id']
    repo.rows.update_one({'_id': receipt}, {'$set': {'created_at': now() - timedelta(minutes=2)}})
    late = begin(repo, receipt, 1)
    other = fixture(repo)
    proposed = binding(run_review(repo, other, 1))
    insert = repo.rows.insert_one

    def during_insert(row):
        assert delete(client, headers).status_code == 200
        result = insert(row)
        if lost_ack:
            raise AutoReconnect('synthetic lost receipt')
        return result

    monkeypatch.setattr(repo.rows, 'insert_one', during_insert)
    with pytest.raises(Missing):
        submit(repo, owner, ProductFeedback(**message()))
    with pytest.raises(Conflict):
        publish(repo, late, {}, [])
    with pytest.raises(Conflict):
        decide(repo, other, proposed, True)
    assert database.product_feedback.count_documents({'owner': owner}) == 0
    assert repo.get(other)['state'] == 'invalidated'
    assert list(repo.events()) == []
