from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from elo_shared.runtime import Problem
from pymongo.errors import AutoReconnect

from app import applications
from app.matching import match_experts
from tests.test_bookings import (
    DIRECTORY_ID, OPERATOR, OTHER, OWNER, call, expert, key, ok, race, request_body, slot_body,
    stack, workspace,
)

APPLY = '/expert-application'
CODE = APPLY + '/work-email/code'
VERIFY = APPLY + '/work-email/verify'
SUBMIT = APPLY + '/submit'
REVIEWS = '/operator/expert-applications'
DECIDE = f'{REVIEWS}/{OWNER}/decision'
DETAILS = {
    'bio': 'I can review your SQL project.', 'qualification': 'Private qualification for review',
    'name': 'Example Applicant', 'role': 'Data Analyst', 'field': 'Analytics', 'organisation': 'Example Studio',
    'linkedin_url': 'https://www.linkedin.com/in/synthetic-applicant', 'years_experience': 4,
    'skill_ids': ['language.sql', 'tool.power_bi'], 'custom_skills': ['Prompt design'], 'work_email': 'applicant@studio.example', 'mobile': '+6590000000',
}


class Mail:
    def __init__(self):
        self.sends = []
        self.verifications = []

    async def request(self, token, body):
        identity = (token, body['email'], str(UUID(body['verification_id'])))
        if 'code' in body:
            assert identity == self.sends[-1]
            self.verifications.append(identity)
            if body['code'] != '432198':
                raise Problem('Incorrect code.', 400, 'wrong_code')
            return None
        self.sends.append(identity)
        now = datetime.now(UTC).replace(microsecond=0)
        return {'challenge_id': key(), 'masked_email': 'a***@studio.example',
                'expires_at': now + timedelta(minutes=10), 'resend_at': now + timedelta(minutes=1)}


@pytest.fixture
def pilot(stack):
    client, store, database, upstream = stack
    mail = Mail()
    client.app.state.work_email = mail
    return client, store, database, mail


def mutation(version, **fields):
    return {'expected_version': version, 'mutation_id': key(), **fields}


def save(client, version=0, actor=OWNER, **changes):
    return ok(call(client, 'PUT', APPLY, actor, mutation(version, details={**DETAILS, **changes})))


def send(client, row, actor=OWNER):
    return ok(call(client, 'POST', CODE, actor, mutation(row['version'])))


def proof(row, code='432198'):
    return mutation(row['version'], challenge_id=row['challenge']['challenge_id'], code=code)


def verify(client, draft, actor=OWNER):
    return ok(call(client, 'POST', VERIFY, actor, proof(send(client, draft, actor))))


def submitted(client, actor=OWNER):
    verified = verify(client, save(client, actor=actor), actor)
    command = mutation(verified['version'], adult_attested=True)
    return ok(call(client, 'POST', SUBMIT, actor, command))


def profile_command(account_id=OWNER, **changes):
    profile = {field: DETAILS[field] for field in ('role', 'field', 'organisation', 'linkedin_url', 'name')}
    return {'account_id': account_id, **profile, **changes}


def assert_private(payload):
    for value in ('mobile', 'work_email', 'qualification', DETAILS['qualification'], 'challenge_id', 'verification_id', DETAILS['work_email'], DETAILS['mobile']):
        assert value not in str(payload)


def test_locked_applicant_verified_submission_and_public_listing(pilot):
    client, store, database, mail = pilot
    assert ok(call(client, 'GET', APPLY + '/status')) == {'status': 'none'}
    start = ok(call(client, 'GET', APPLY))
    assert (start['version'], start['details'], start['email_verified']) == (0, None, False)
    assert {'id': 'language.sql', 'name': 'SQL'} in start['skills']
    partial = save(client, work_email=None, mobile=None, linkedin_url=None, skill_ids=[], custom_skills=[])
    assert partial['status'] == 'draft'
    assert call(client, 'POST', CODE, body=mutation(partial['version'])).status_code == 422
    assert call(client, 'GET', f'{REVIEWS}/{OWNER}', OPERATOR).status_code == 404
    assert ok(call(client, 'GET', APPLY, OTHER)) == start
    assert call(client, 'PUT', APPLY, OTHER, mutation(partial['version'], details=DETAILS)).status_code == 409
    assert call(client, 'GET', REVIEWS).status_code == 403

    command = mutation(partial['version'], details={**DETAILS, 'work_email': ' Applicant@STUDIO.example '})
    draft = ok(call(client, 'PUT', APPLY, body=command))
    assert draft['details'] == DETAILS
    assert ok(call(client, 'PUT', APPLY, body=command)) == draft
    altered = {**command, 'details': {**DETAILS, 'role': 'Architect'}}
    assert call(client, 'PUT', APPLY, body=altered).status_code == 409
    assert ok(call(client, 'GET', APPLY)) == draft
    assert call(client, 'POST', SUBMIT, body=mutation(draft['version'], adult_attested=True)).status_code == 409
    request_code = mutation(draft['version'])
    pending = ok(call(client, 'POST', CODE, body=request_code))
    assert ok(call(client, 'POST', CODE, body=request_code)) == pending
    assert len(mail.sends) == 1 and mail.sends[0][:2] == ('Bearer ' + OWNER, DETAILS['work_email'])
    assert call(client, 'POST', CODE, body=mutation(pending['version'])).status_code == 429
    assert call(client, 'POST', VERIFY, body=proof(pending, '000000')).status_code == 400
    assert not ok(call(client, 'GET', APPLY))['email_verified']
    confirm = proof(pending)
    verified = ok(call(client, 'POST', VERIFY, body=confirm))
    assert verified['email_verified'] and verified['challenge'] is None
    assert ok(call(client, 'POST', VERIFY, body=confirm)) == verified
    assert call(client, 'POST', SUBMIT, body=mutation(verified['version'], adult_attested=1)).status_code == 422
    submit = mutation(verified['version'], adult_attested=True)
    ready = ok(call(client, 'POST', SUBMIT, body=submit))
    assert ready['status'] == 'submitted' and ready['version'] > verified['version']
    assert ok(call(client, 'POST', SUBMIT, body=submit)) == ready
    assert 'expires_at' not in database.expert_applications.find_one({'_id': OWNER})
    assert call(client, 'PUT', APPLY, body=mutation(ready['version'], details=DETAILS)).status_code == 409
    assert call(client, 'POST', CODE, body=mutation(ready['version'])).status_code == 409
    queue = ok(call(client, 'GET', REVIEWS, OPERATOR))
    assert len(queue) == 1 and queue[0]['account_id'] == OWNER
    assert_private(queue)
    assert call(client, 'GET', f'{REVIEWS}/{OWNER}', OTHER).status_code == 403
    review = ok(call(client, 'GET', f'{REVIEWS}/{OWNER}', OPERATOR))
    assert review['details'] == DETAILS
    assert_private(workspace(client))
    approve = mutation(review['version'], decision='approve')
    assert call(client, 'POST', DECIDE, OTHER, approve).status_code == 403
    approved = ok(call(client, 'POST', DECIDE, OPERATOR, approve))
    assert ok(call(client, 'POST', DECIDE, OPERATOR, approve)) == approved
    assert approved['status'] == 'approved' and approved['expert_id'] != OWNER
    assert_private(approved)
    assert ok(call(client, 'GET', REVIEWS, OPERATOR)) == []
    assert ok(call(client, 'GET', APPLY + '/status')) == {'status': 'approved'}
    client.app.state.upstream.premium.remove(OWNER)
    host = workspace(client)
    assert (host['access'], host['expert_inbox'], host['expert_application_status']) == (
        'locked', True, 'approved')
    assert ok(call(client, 'GET', '/expert/requests')) == []
    assert_private(host)
    assert database.wallets.count_documents({'_id': OWNER}) == 0
    assert_private(database.experts.find_one({'account_id': OWNER}))
    result = workspace(client, OTHER)
    assert_private(result)
    assert result['recommendation'] is None
    listing, = result['experts']
    assert listing['linkedin_url'] == review['details']['linkedin_url']
    assert ok(call(client, 'GET', '/expert/listing'))['expert'] == listing
    assert (listing['id'], listing['verified'], listing['years_experience'], listing['open_slots']) == (
        approved['expert_id'], True, 4, 0)
    assert listing['skills'] == [{'id': 'language.sql', 'name': 'SQL'}, {'id': 'tool.power_bi', 'name': 'Power BI'},
                                 {'id': 'custom.prompt-design', 'name': 'Prompt design'}]

    path = f'/experts/{listing["id"]}/slots'
    offer = ok(call(client, 'POST', '/operator' + path, OPERATOR, slot_body()))
    client.app.state.upstream.premium.add(OWNER)
    assert workspace(client)['experts'] == []
    assert call(client, 'GET', path).status_code == 403
    booking = {**request_body(offer), 'expert_id': listing['id']}
    assert call(client, 'POST', '/bookings', body=booking).json()['code'] == 'self_booking'
    assert workspace(client)['bookings'] == []
    assert ok(call(client, 'GET', path, OTHER)) == [offer]
    assert_private(ok(call(client, 'POST', '/bookings', OTHER, booking)))
    assert_private(ok(call(client, 'GET', '/expert/requests')))


def test_mailbox_proof_tracks_the_applicant_address_and_employer(pilot):
    client, _, _, mail = pilot
    pending = send(client, save(client))
    other = send(client, save(client, actor=OTHER), OTHER)
    assert call(client, 'POST', VERIFY, OTHER, {**proof(pending), 'expected_version': other['version']}).status_code == 409
    assert not mail.verifications
    revision = save(client, pending['version'], organisation='Studio Two')
    assert revision['challenge'] is None
    assert call(client, 'POST', VERIFY, body={**proof(pending), 'expected_version': revision['version']}).status_code == 409
    verified = verify(client, revision)
    assert mail.sends[0][2] != mail.sends[-1][2]
    revised = save(client, verified['version'], organisation='Studio Two', role='Analyst', mobile=None)
    assert revised['email_verified']
    renamed = save(client, revised['version'], organisation='Studio Three')
    assert not renamed['email_verified']
    verified = verify(client, renamed)
    changed = save(client, verified['version'], organisation='Studio Three', work_email='another@studio.example')
    assert not changed['email_verified']
    assert call(client, 'POST', SUBMIT, body=mutation(changed['version'], adult_attested=True)).status_code == 409


def test_retry_verification_after_profile_succeeded_and_storage_failed(pilot, monkeypatch):
    client, _, database, mail = pilot
    row = send(client, save(client))
    command = proof(row)

    def interrupt(*_, **kwargs):
        raise AutoReconnect('Interrupted after Profile verified the code.')

    with monkeypatch.context() as patch:
        patch.setattr(applications, 'save_revision', interrupt)
        assert call(client, 'POST', VERIFY, body=command).status_code == 503
    assert ok(call(client, 'GET', APPLY)) == row
    assert ok(call(client, 'POST', VERIFY, body=command))['email_verified']
    assert mail.verifications == [mail.sends[0], mail.sends[0]]
    stored = database.expert_applications.find_one({'_id': OWNER})
    assert 'code' not in stored and 'code_hash' not in stored
    assert stored['challenge'] is None


def test_versioned_decline_can_be_revised_and_resubmitted(pilot):
    client, _, database, _ = pilot
    row = submitted(client)
    reject = mutation(row['version'], decision='decline')
    assert call(client, 'POST', DECIDE, OPERATOR, reject).status_code == 422
    reject['reason'] = 'Please confirm the public role.'
    declined = ok(call(client, 'POST', DECIDE, OPERATOR, reject))
    assert ok(call(client, 'POST', DECIDE, OPERATOR, reject)) == declined
    owner = ok(call(client, 'GET', APPLY))
    assert owner['status'] == 'declined' and owner['reason'] == reject['reason']
    assert not database.experts.find_one({'account_id': OWNER})
    retained = database.expert_applications.find_one({'_id': OWNER})
    assert timedelta(days=29) < retained['expires_at'] - datetime.now(UTC) <= timedelta(days=30)
    revised = save(client, owner['version'], role='Senior Data Analyst')
    assert revised['status'] == 'draft' and revised['reason'] is None and revised['email_verified']
    assert call(client, 'GET', f'{REVIEWS}/{OWNER}', OPERATOR).status_code == 404
    current = ok(call(client, 'POST', SUBMIT, body=mutation(revised['version'], adult_attested=True)))
    assert call(client, 'POST', DECIDE, OPERATOR, reject).status_code == 409
    assert ok(call(client, 'POST', DECIDE, OPERATOR, mutation(current['version'], decision='approve')))['expert_id']
    assert database.experts.find_one({'account_id': OWNER})['role'] == 'Senior Data Analyst'


def test_an_operator_must_not_approve_their_own_application(pilot):
    client, _, database, _ = pilot
    row = submitted(client, OPERATOR)
    assert ok(call(client, 'GET', REVIEWS, OPERATOR)) == []
    command = mutation(row['version'], decision='approve')
    assert call(client, 'POST', f'{REVIEWS}/{OPERATOR}/decision', OPERATOR, command).status_code == 403
    assert call(client, 'PUT', '/operator/experts/manual', OPERATOR, profile_command(OPERATOR)).status_code == 409
    assert database.experts.count_documents({}) == 0


def test_concurrent_approval_and_decline_pick_one_winner(pilot):
    client, store, database, _ = pilot
    row = submitted(client)
    approve = mutation(row['version'], decision='approve')
    decline = mutation(row['version'], decision='decline', reason='Confirm the employer.')
    results = race(
        lambda: call(client, 'POST', DECIDE, OPERATOR, approve),
        lambda: call(client, 'POST', DECIDE, OPERATOR, decline),
    )
    assert sorted(response.status_code for response in results) == [200, 409]
    winner, = [ok(result) for result in results if result.status_code == 200]
    store.recover()
    assert ok(call(client, 'GET', APPLY))['status'] == winner['status']
    assert database.experts.count_documents({'account_id': OWNER}) == int(winner['status'] == 'approved')


def test_parallel_duplicate_approval_returns_one_stable_listing(pilot):
    client, _, database, _ = pilot
    row = submitted(client)
    approve = mutation(row['version'], decision='approve')

    def decide():
        return call(client, 'POST', DECIDE, OPERATOR, approve)

    first, second = race(decide, decide)
    assert ok(first) == ok(second)
    assert database.experts.count_documents({'account_id': OWNER}) == 1
    assert database.experts.find_one({'account_id': OWNER})['_id'] == ok(first)['expert_id']


@pytest.mark.parametrize('when', ['after_read', 'before_insert', 'after_insert', 'after_approval'])
def test_erasure_wins_against_an_in_flight_publication(pilot, monkeypatch, when):
    client, store, database, _ = pilot
    command = mutation(submitted(client)['version'], decision='approve')
    applications = store.applications

    def pause(_row):
        raise AutoReconnect('Synthetic interruption before publication')

    with monkeypatch.context() as patch:
        patch.setattr(applications, 'publish', pause)
        assert call(client, 'POST', DECIDE, OPERATOR, command).status_code == 503
    assert database.expert_applications.find_one({'_id': OWNER})['status'] == 'approving'
    publish = applications.publish
    insert = applications.experts.find_one_and_update
    approve = applications.records.update_one

    def resume(snapshot):
        if when == 'after_read':
            store.delete_account(OWNER)
        return publish(snapshot)

    def stage(*args, **kwargs):
        if when == 'before_insert':
            store.delete_account(OWNER)
        result = insert(*args, **kwargs)
        assert not workspace(client, OTHER)['experts']
        if when == 'after_insert':
            store.delete_account(OWNER)
        return result

    def complete(*args, **kwargs):
        result = approve(*args, **kwargs)
        if when == 'after_approval':
            store.delete_account(OWNER)
        return result

    with monkeypatch.context() as patch:
        patch.setattr(applications, 'publish', resume)
        patch.setattr(applications.experts, 'find_one_and_update', stage)
        patch.setattr(applications.records, 'update_one', complete)
        store.recover()
    for _ in range(2):
        assert not database.expert_applications.count_documents({'_id': OWNER})
        assert not database.experts.count_documents({'account_id': OWNER})
        assert not workspace(client, OTHER)['experts']
        store.recover()


@pytest.mark.parametrize('erased', [False, True])
def test_interrupted_publication_keeps_staged_profiles_hidden_until_reconciled(pilot, monkeypatch, erased):
    client, store, database, _ = pilot
    command = mutation(submitted(client)['version'], decision='approve')
    records = store.applications.records
    approve = records.update_one

    def lost_acknowledgement(*args, **kwargs):
        approve(*args, **kwargs)
        raise AutoReconnect('Synthetic interruption after approval')

    with monkeypatch.context() as patch:
        patch.setattr(records, 'update_one', lost_acknowledgement)
        assert call(client, 'POST', DECIDE, OPERATOR, command).status_code == 503
    assert not workspace(client, OTHER)['experts']
    if erased:
        database.expert_applications.delete_one({'_id': OWNER})
    store.recover()
    store.recover()
    assert database.experts.count_documents({'account_id': OWNER}) == int(not erased)
    assert len(workspace(client, OTHER)['experts']) == int(not erased)


def test_publication_recovers_without_reactivating_or_overwriting(pilot, monkeypatch):
    client, store, database, _ = pilot
    row = submitted(client)
    approve = mutation(row['version'], decision='approve')

    def interrupt(*_, **kwargs):
        raise AutoReconnect('Interrupted publication')

    with monkeypatch.context() as patch:
        patch.setattr(store.applications, 'publish', interrupt)
        assert call(client, 'POST', DECIDE, OPERATOR, approve).status_code == 503
    saved = database.expert_applications.find_one({'_id': OWNER})
    assert saved['status'] == 'approving' and saved['expert_id']
    assert database.experts.count_documents({}) == 0
    assert workspace(client)['expert_application_status'] == 'submitted'
    assert call(client, 'POST', DECIDE, OPERATOR,
                mutation(saved['version'], decision='decline', reason='Other')).status_code == 409
    with monkeypatch.context() as patch:
        patch.setattr(store.applications.records, 'update_one', interrupt)
        assert call(client, 'POST', DECIDE, OPERATOR, approve).status_code == 503
    assert database.experts.find_one({'account_id': OWNER})['_id'] == saved['expert_id']
    path = f'/operator/experts/{saved["expert_id"]}'
    assert call(client, 'PUT', path, OPERATOR, profile_command(organisation='Another')).status_code == 409
    assert ok(call(client, 'PUT', path, OPERATOR, profile_command(active=False)))['id'] == saved['expert_id']
    ok(call(client, 'PUT', path, OPERATOR, profile_command(aliases=['Data'])))
    store.recover()
    assert ok(call(client, 'POST', DECIDE, OPERATOR, approve))['expert_id'] == saved['expert_id']
    assert database.experts.count_documents({'account_id': OWNER}) == 1
    assert database.experts.find_one({'account_id': OWNER})['aliases'] == ['Data']
    assert ok(call(client, 'GET', APPLY + '/status')) == {'status': 'inactive'}
    assert ok(call(client, 'GET', APPLY))['details']['mobile'] is None
    assert workspace(client)['expert_inbox'] is True
    assert workspace(client, OTHER)['experts'] == []


def test_deactivation_interruption_does_not_leave_an_inactive_phone(pilot, monkeypatch):
    client, store, database, _ = pilot
    row = submitted(client)
    receipt = ok(call(client, 'POST', DECIDE, OPERATOR, mutation(row['version'], decision='approve')))
    path = f'/operator/experts/{receipt["expert_id"]}'

    def interrupt(*_, **kwargs):
        raise AutoReconnect('Interrupted deactivation')

    with monkeypatch.context() as patch:
        patch.setattr(store.applications.records, 'update_one', interrupt)
        assert call(client, 'PUT', path, OPERATOR, profile_command(active=False)).status_code == 503
    assert database.experts.find_one({'account_id': OWNER})['active']
    with monkeypatch.context() as patch:
        patch.setattr(store.applications.experts, 'find_one_and_update', interrupt)
        assert call(client, 'PUT', path, OPERATOR, profile_command(active=False)).status_code == 503
    assert database.experts.find_one({'account_id': OWNER})['active']
    assert database.expert_applications.find_one({'_id': OWNER})['details']['mobile'] is None
    ok(call(client, 'PUT', path, OPERATOR, profile_command(active=False)))
    assert ok(call(client, 'GET', APPLY))['status'] == 'inactive'
    ok(call(client, 'PUT', path, OPERATOR, profile_command(active=True)))
    store.recover()
    assert ok(call(client, 'GET', APPLY))['status'] == 'approved'
    assert ok(call(client, 'GET', f'{REVIEWS}/{OWNER}', OPERATOR))['details']['mobile'] is None


def test_private_reads_repair_an_inactive_listing_with_a_stale_contact(pilot):
    client, _, database, _ = pilot
    row = submitted(client)
    ok(call(client, 'POST', DECIDE, OPERATOR, mutation(row['version'], decision='approve')))
    database.experts.update_one({'account_id': OWNER}, {'$set': {'active': False}})
    for path, actor in ((APPLY, OWNER), (f'{REVIEWS}/{OWNER}', OPERATOR)):
        database.expert_applications.update_one({'_id': OWNER}, {'$set': {'details.mobile': DETAILS['mobile']}})
        assert ok(call(client, 'GET', path, actor))['details']['mobile'] is None
        assert database.expert_applications.find_one({'_id': OWNER})['details']['mobile'] is None


def test_curated_put_replaces_omitted_optional_values_with_defaults(pilot):
    client, _, database, _ = pilot
    expert(client, account_id=OWNER)
    path = f'/operator/experts/{DIRECTORY_ID}'
    ok(call(client, 'PUT', path, OPERATOR, profile_command(active=False, aliases=['Analyst'])))
    replacement = profile_command()
    del replacement['linkedin_url']
    assert ok(call(client, 'PUT', path, OPERATOR, replacement))['linkedin_url'] is None
    stored = database.experts.find_one({'account_id': OWNER})
    assert stored['aliases'] == [] and stored['active']


def test_curated_assignments_take_precedence_even_when_inactive(pilot):
    client, _, database, _ = pilot
    legacy = expert(client, account_id=OWNER)
    assert (legacy['verified'], legacy['skills'], legacy['years_experience']) == (False, [], None)
    assert workspace(client, OTHER)['experts'][0]['verified'] is False
    assert ok(call(client, 'GET', APPLY + '/status')) == {'status': 'listed'}
    for status in ('listed', 'inactive'):
        assert workspace(client)['expert_application_status'] == status
        assert call(client, 'PUT', APPLY, body=mutation(0, details=DETAILS)).status_code == 409
        database.experts.update_one({'_id': DIRECTORY_ID}, {'$set': {'active': False}})
    assert database.experts.count_documents({}) == 1
    assert ok(call(client, 'GET', '/expert/requests')) == []


def test_expired_drafts_and_declines_clear_contact_details(pilot):
    client, _, database, _ = pilot
    row = submitted(client)
    ok(call(client, 'POST', DECIDE, OPERATOR, mutation(row['version'], decision='decline', reason='Review your role.')))
    save(client, actor=OTHER)
    assert database.expert_applications.count_documents({'expires_at': {'$exists': True}}) == 2
    database.expert_applications.update_many({}, {'$set': {'expires_at': datetime.now(UTC) - timedelta(hours=1)}})
    for actor in (OWNER, OTHER):
        assert ok(call(client, 'GET', APPLY, actor))['details'] is None
    assert database.expert_applications.count_documents({}) == 0
    new = submitted(client)
    assert new['version'] != row['version']
    assert call(client, 'POST', DECIDE, OPERATOR, mutation(row['version'], decision='approve')).status_code == 409


def bookable(experts, counts, goal):
    return match_experts(experts, counts, goal).recommendation


def test_recommendation_uses_distinct_canonical_skills_and_only_available_experts():
    base = {'role': 'Developer', 'aliases': [], 'field': 'Technology'}
    experts = [
        {**base, '_id': 'role', 'skill_ids': ['language.sql']},
        {**base, '_id': 'skills', 'role': 'Engineer', 'skill_ids': ['language.sql', 'tool.power_bi']},
        {**base, '_id': 'field', 'role': 'Architect'},
    ]
    counts = {'role': 1, 'skills': 1, 'field': 1}
    sql = {'canonical_skill_id': 'language.sql'}
    goal = {'role': 'Developer', 'field': 'Technology',
            'skills': [sql, sql, {'canonical_skill_id': 'tool.power_bi'}, {'canonical_skill_id': None}, 'bad']}
    selected = bookable(experts, counts, goal)
    assert selected.expert_id == 'skills'
    assert [skill.name for skill in selected.matched_skills] == ['SQL', 'Power BI']
    assert bookable(experts, counts, {**goal, 'skills': [sql]}).expert_id == 'role'
    assert bookable(experts, {'role': 1}, goal).expert_id == 'role'
    assert bookable(experts, {'field': 1}, goal).expert_id == 'field'
    assert bookable(experts, counts, {'role': 'Cook', 'field': 'Hospitality'}) is None
    assert bookable(experts, {}, goal) is None
    assert bookable(experts, counts, {}) is None


def test_long_career_role_keeps_skill_matching_available():
    expert = {'_id': 'analyst', 'role': 'Analyst', 'aliases': [], 'field': 'Data', 'skill_ids': ['language.sql']}
    goal = {'role': 'X' * 160, 'skills': [{'canonical_skill_id': 'language.sql'}]}
    selected = bookable([expert], {'analyst': 1}, goal)
    assert selected.role == goal['role'] and selected.expert_id == 'analyst'
    assert bookable([expert], {'analyst': 1}, {**goal, 'role': 'Y' * 161}) is None


def test_only_verified_login_emails_can_review_and_review_does_not_grant_operator_rights(pilot, monkeypatch):
    from fastapi.testclient import TestClient

    from app.main import create_app

    client, store, _, _ = pilot
    upstream = client.app.state.upstream
    row = submitted(client)
    approve = mutation(row['version'], decision='approve')
    for allowed in ('', ' , ', DETAILS['work_email'], 'other-id@example.test.invalid'):
        monkeypatch.setenv('SOCIALS_REVIEWER_EMAILS', allowed)
        with TestClient(create_app(store=store, upstream=upstream, operator_ids={OTHER}, recover=False)) as test:
            assert not workspace(test, OTHER)['operator']
            assert call(test, 'GET', REVIEWS, OTHER).status_code == 403
            assert call(test, 'GET', f'{REVIEWS}/{OWNER}', OTHER).status_code == 403
            assert call(test, 'POST', DECIDE, OTHER, approve).status_code == 403

    monkeypatch.setenv('SOCIALS_REVIEWER_EMAILS', ' reviewer@example.test, OtHer-ID@EXAMPLE.test ,')
    with TestClient(create_app(store=store, upstream=upstream, operator_ids=set(), recover=False)) as test:
        upstream.unverified.add(OTHER)
        assert not workspace(test, OTHER)['operator']
        assert call(test, 'GET', REVIEWS, OTHER).status_code == 403
        assert call(test, 'POST', DECIDE, OTHER, approve).status_code == 403
        upstream.unverified.clear()
        assert workspace(test, OTHER)['operator']
        assert ok(call(test, 'GET', REVIEWS, OTHER))[0]['account_id'] == OWNER
        assert ok(call(test, 'GET', f'{REVIEWS}/{OWNER}', OTHER))['details'] == DETAILS
        assert call(test, 'GET', '/operator/reports', OTHER).status_code == 403
        assert call(test, 'PUT', '/operator/experts/manual', OTHER, profile_command(OTHER)).status_code == 403
        assert ok(call(test, 'POST', DECIDE, OTHER, approve))['status'] == 'approved'


def test_submission_requires_a_linkedin_profile(pilot):
    client, *_ = pilot
    verified = verify(client, save(client, linkedin_url=None, work_email='applicant@gmail.com'))
    response = call(client, 'POST', SUBMIT, body=mutation(verified['version'], adult_attested=True))
    assert response.status_code == 422
    with_profile = save(client, verified['version'], linkedin_url=DETAILS['linkedin_url'], work_email='applicant@gmail.com')
    assert with_profile['email_verified']
    assert ok(call(client, 'POST', SUBMIT, body=mutation(with_profile['version'], adult_attested=True)))['status'] == 'submitted'


@pytest.mark.parametrize('changes', [
    {'custom_skills': ['Prompt design engineering']},
    {'custom_skills': ['Prompt <b>']},
    {'custom_skills': ['RAG', 'rag']},
    {'custom_skills': ['sql'], 'skill_ids': ['language.sql']},
    {'skill_ids': ['language.sql', 'tool.power_bi', 'language.python'], 'custom_skills': ['A', 'B', 'C']},
])
def test_custom_skills_are_short_distinct_and_share_the_five_skill_limit(pilot, changes):
    client, *_ = pilot
    body = mutation(0, details={**DETAILS, **changes})
    assert call(client, 'PUT', APPLY, body=body).status_code == 422


def test_five_skills_across_the_list_and_custom_names_are_accepted(pilot):
    client, *_ = pilot
    saved = save(client, skill_ids=['language.sql', 'tool.power_bi', 'language.python'], custom_skills=['  Prompt   design ', 'RAG'])
    assert saved['details']['custom_skills'] == ['Prompt design', 'RAG']


@pytest.mark.parametrize('changes', [{'bio': ''}, {'skill_ids': [], 'custom_skills': []}])
def test_submission_requires_a_bio_and_a_skill(pilot, changes):
    client, *_ = pilot
    verified = verify(client, save(client, **changes))
    response = call(client, 'POST', SUBMIT, body=mutation(verified['version'], adult_attested=True))
    assert response.status_code == 422 and response.json()['code'] == 'profile_incomplete'
