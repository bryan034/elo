"""Deleting an account erases it everywhere and keeps only the departure record."""
import os
from datetime import timedelta
from secrets import token_urlsafe
from types import SimpleNamespace
from uuid import uuid4

import pytest
import requests
from fastapi.testclient import TestClient
from pymongo import MongoClient
from pymongo.errors import AutoReconnect

from app.core.security import now
from app.main import create_app
from app.repositories.accounts import AccountRepository
from app.repositories.profile import ProfileRepository
from app.domain.legal import PRIVACY_VERSION, TERMS_VERSION

pytestmark = pytest.mark.skipif(not os.getenv('MONGODB_TEST_URI'), reason='Requires disposable real MongoDB')
BASE = '/api/v1/profile'


class Mailer:
    def send_otp(self, email, code):
        self.code = code


@pytest.fixture
def setup(monkeypatch):
    monkeypatch.setenv('AUTH_MODE', 'local_test')
    mongo = MongoClient(os.environ['MONGODB_TEST_URI'], serverSelectionTimeoutMS=5000)
    database = mongo['elo_deletion_test_' + uuid4().hex]
    purges, refusing = [], set()

    def delete(_session, url, **kwargs):
        purges.append(url)
        return SimpleNamespace(status_code=503 if any(name in url for name in refusing) else 204)

    monkeypatch.setattr(requests.Session, 'delete', delete)
    accounts = AccountRepository(database, Mailer())
    with TestClient(create_app(ProfileRepository(database), accounts)) as client:
        yield client, database, purges, refusing
    mongo.drop_database(database.name)
    mongo.close()


def register(client, database, email=None):
    attempt = {'flow_id': token_urlsafe(32), 'attempt_id': token_urlsafe(32)}
    assert client.post(BASE + '/auth/attempts', json={**attempt, 'generation': 1, 'intent': 'register'}).status_code == 200
    token = token_urlsafe(32)
    pending = client.post(BASE + '/auth/complete', json={**attempt, 'session_token': token,
        'email': email or uuid4().hex + '@example.test', 'password': 'Synthetic passphrase 2026!', 'legal': {
        'terms_version': TERMS_VERSION, 'privacy_version': PRIVACY_VERSION, 'marketing_emails': False}})
    verified = client.post(BASE + '/auth/verify-email', json={**attempt, 'session_token': token,
        'challenge_id': pending.json()['challenge_id'], 'code': client.app.state.accounts.mailer.code})
    assert verified.status_code == 200, verified.text
    database.accounts.update_one({'id': verified.json()['id']}, {'$set': {'created_at': now() - timedelta(days=40)}})
    return {'Authorization': 'Bearer ' + token}, verified.json()['id']


def delete(client, headers, body=None):
    return client.request('DELETE', BASE + '/account', headers=headers, json=body or {'confirmation': 'DELETE'})


def test_email_grant_applies_on_verification_and_is_erased_on_deletion(setup):
    from app.repositories.premium_access import change_access
    from app.schemas.premium_access import AddEmail

    client, database, _, _ = setup
    email = 'future@example.test'
    change_access(database.accounts, AddEmail(action='add_email', email=email))
    headers, _ = register(client, database, email)
    assert client.get(BASE + '/auth/session', headers=headers).json()['account_type'] == 'premium'
    assert delete(client, headers).status_code == 200
    assert database.premium_domains.find_one({'_id': email}) is None


def test_deleting_erases_the_account_and_records_one_piece_of_feedback(setup):
    client, database, purges, _ = setup
    headers, account = register(client, database)
    owner = database.accounts.find_one({'id': account})['owner']
    database.profile_versions.insert_one({'owner': owner, 'version': 1, 'mutation_id': str(uuid4())})
    database.daily_activity.insert_one({'account_id': account})
    database.purchase_interest.insert_one({'account_id': account})

    response = delete(client, headers)

    assert response.status_code == 200, response.text
    assert [url.rsplit('/internal/v1/', 1)[1] for url in purges] == [
        f'{name}/account' for name in ('socials', 'jobs', 'roadmaps', 'career', 'cv', 'notifications', 'assessments')]
    for name in ('accounts', 'auth_sessions', 'auth_flows', 'profile_versions', 'purchase_interest', 'daily_activity'):
        assert database[name].count_documents({}) == 0, name
    assert client.get(BASE + '/auth/session', headers=headers).status_code == 401
    row = database.deletion_feedback.find_one({'_id': account})
    assert (row['user_id'], row['feedback'], row['account_age_days'], row['premium']) == (account, None, 40, False)
    body = {'feedback_token': response.json()['feedback_token'], 'feedback': '  Too many steps.  '}
    assert client.post(BASE + '/account-feedback', json=body).status_code == 200
    assert client.post(BASE + '/account-feedback', json=body).status_code == 409
    assert database.deletion_feedback.find_one({'_id': account})['feedback'] == 'Too many steps.'


def test_a_refused_service_keeps_the_account_so_deletion_can_be_repeated(setup):
    client, database, _, refusing = setup
    headers, account = register(client, database)
    database.accounts.update_one({'id': account}, {'$set': {'account_type': 'premium'}})
    refusing.add('/career/')

    response = delete(client, headers)

    assert response.status_code == 503 and 'Try again' in response.json()['detail']
    assert database.accounts.count_documents({'id': account}) == 1
    assert database.deletion_feedback.count_documents({}) == 0
    refusing.clear()
    assert delete(client, headers).status_code == 200
    assert database.deletion_feedback.find_one({'_id': account})['premium'] is True


def test_deletion_needs_a_session_and_the_confirmation_word(setup):
    client, database, purges, _ = setup
    headers, account = register(client, database)
    assert client.get(BASE + '/auth/session', headers=headers).status_code == 200
    before = database.accounts.find_one({'id': account})

    assert delete(client, {}).status_code == 401
    assert delete(client, headers, {'confirmation': 'delete'}).status_code == 422
    assert purges == [] and database.accounts.count_documents({'id': account}) == 1
    assert database.accounts.find_one({'id': account}) == before
    assert database.deletion_feedback.count_documents({}) == 0


@pytest.mark.parametrize('collection,operation', [
    ('profile_versions', 'delete_many'), ('profile_mutations', 'delete_many'),
    ('capability_mutations', 'delete_many'), ('daily_activity', 'delete_many'),
    ('purchase_interest', 'delete_many'), ('premium_invites', 'delete_many'), ('premium_domains', 'delete_one'),
    ('auth_flows', 'delete_many'), ('auth_sessions', 'delete_many'), ('password_resets', 'delete_many'),
    ('deletion_feedback', 'update_one'), ('accounts', 'delete_one'),
])
@pytest.mark.parametrize('after_write', [False, True])
def test_interrupted_final_cleanup_can_resume_without_an_active_session(setup, monkeypatch, collection, operation, after_write):
    client, database, purges, _ = setup
    headers, account = register(client, database)
    target = database[collection]
    write = getattr(type(target), operation)

    def interrupt(current, *args, **kwargs):
        if current.full_name != target.full_name:
            return write(current, *args, **kwargs)
        if after_write:
            write(current, *args, **kwargs)
        raise AutoReconnect('Interrupted final cleanup')

    with monkeypatch.context() as patch:
        patch.setattr(type(target), operation, interrupt)
        failed = delete(client, headers)
        assert failed.status_code == 503 and 'may already be removed' in failed.json()['detail']
    assert len(purges) == 7
    assert client.get(BASE + '/auth/session', headers=headers).status_code == 401
    assert delete(client, {'Authorization': 'Bearer ' + token_urlsafe(32)}).status_code == 401
    assert delete(client, headers, {'confirmation': 'Cancel'}).status_code == 422
    if collection != 'accounts' or not after_write:
        assert database.accounts.count_documents({'id': account}) == 1
    retry = delete(client, headers)
    assert retry.status_code == 200, retry.text
    assert len(purges) == 7
    assert database.deletion_feedback.count_documents({'_id': account}) == 1
    for name in ('accounts', 'auth_sessions', 'auth_flows', 'password_resets'):
        assert database[name].count_documents({}) == 0
    assert delete(client, headers).json() == retry.json()
    body = {**retry.json(), 'feedback': 'Leaving the pilot.'}
    assert client.post(BASE + '/account-feedback', json=body).status_code == 200
    assert delete(client, headers).status_code == 401
    assert client.post(BASE + '/account-feedback', json=body).status_code == 409


def test_restart_finishes_erasure_after_the_session_is_gone(setup, monkeypatch):
    client, database, purges, _ = setup
    headers, account = register(client, database)
    remove = type(database.accounts).delete_one

    def interrupt(current, *args, **kwargs):
        if current.full_name == database.accounts.full_name:
            raise AutoReconnect('Interrupted before account removal')
        return remove(current, *args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(type(database.accounts), 'delete_one', interrupt)
        assert delete(client, headers).status_code == 503
    assert not database.auth_sessions.count_documents({'account_id': account})
    AccountRepository(database, Mailer())
    assert not database.accounts.count_documents({'id': account})
    assert delete(client, headers).status_code == 200
    assert len(purges) == 7


def test_an_unreachable_subscription_blocks_deletion(setup):
    client, database, purges, _ = setup
    headers, account = register(client, database)
    database.accounts.update_one({'id': account}, {'$set': {'billing': {
        'customer_id': 'cus_synthetic', 'livemode': False, 'subscription_state': 'active'}}})

    assert delete(client, headers).status_code == 503
    assert purges == [] and database.accounts.count_documents({'id': account}) == 1


@pytest.mark.parametrize('configured_mode', [None, False])
def test_pending_checkout_requires_the_matching_customer_to_be_closed_before_erasure(setup, configured_mode):
    client, database, purges, _ = setup
    headers, account = register(client, database)
    billing = {'customer_id': 'cus_synthetic', 'livemode': True, 'subscription_state': 'none',
               'checkout': {'key': 'pending', 'session_id': 'cs_synthetic'}}
    database.accounts.update_one({'id': account}, {'$set': {'billing': billing}})
    closed = []
    stripe = SimpleNamespace(settings=SimpleNamespace(livemode=configured_mode), delete_customer=closed.append)
    if configured_mode is not None:
        client.app.state.billing = SimpleNamespace(stripe=stripe)

    assert delete(client, headers).status_code == 503
    assert closed == [] and purges == []
    assert database.accounts.find_one({'id': account})['billing'] == billing
    assert client.get(BASE + '/auth/session', headers=headers).status_code == 200

    stripe.settings.livemode = True
    client.app.state.billing = SimpleNamespace(stripe=stripe)
    assert delete(client, headers).status_code == 200
    assert closed == ['cus_synthetic'] and len(purges) == 7
    assert database.accounts.find_one({'id': account}) is None
