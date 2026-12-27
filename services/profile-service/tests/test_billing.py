import hmac
import json
import os
from concurrent.futures import ThreadPoolExecutor
from io import StringIO
from datetime import date, datetime, timedelta, timezone
from threading import Barrier, Event, Lock
from time import time
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pymongo import MongoClient
from pymongo.errors import AutoReconnect
from stripe import APIConnectionError, HTTPClient, StripeClient

from app import premium_trial
from app.clients.waitlist import Submission
from app.clients.stripe_billing import StripeBilling
from app.core.billing import stripe_settings
from app.core.security import now
from app.domain.billing import extended_access, singapore_date, singapore_month
from app.domain.legal import PRIVACY_VERSION, TERMS_VERSION
from app.main import create_app
from app.repositories.account_deletion import AccountDeletionRepository
from app.repositories.billing import BillingRepository, PremiumInviteRepository, TrialRepository

BASE = '/api/v1/profile'
API_KEY = 'sk_test_synthetic'
SECRET = 'whsec_synthetic'
PRICE = 'price_premium'
WEEK_PRICE = 'price_week'
ORIGIN = 'http://127.0.0.1:8080'
PERIOD_END = int(datetime(2030, 1, 5, tzinfo=timezone.utc).timestamp())
SETTINGS = {'STRIPE_SECRET_KEY': API_KEY, 'STRIPE_WEBHOOK_SECRET': SECRET,
            'STRIPE_PREMIUM_PRICE_ID': PRICE, 'STRIPE_APP_ORIGIN': ORIGIN, 'STRIPE_WEEK_PRICE_ID': WEEK_PRICE}


class StripeAPI(HTTPClient):
    name = 'synthetic'

    def __init__(self):
        super().__init__()
        self.lock = Lock()
        self.customers = {}
        self.deleted_customers = []
        self.checkouts = {}
        self.subscriptions = {}
        self.requests = []
        self.after_create = None
        self.after_list = None
        self.after_retrieve = None
        self.prices = {WEEK_PRICE: {'id': WEEK_PRICE, 'object': 'price', 'active': True, 'type': 'one_time',
                                    'unit_amount': 249, 'currency': 'sgd'}}
        self.unavailable = set()

    def request(self, method, url, headers, post_data=None, **kwargs):
        path = urlsplit(url).path
        fields = {key: value[0] for key, value in parse_qs(post_data or urlsplit(url).query, keep_blank_values=True).items()}
        key = headers.get('Idempotency-Key')
        after = None
        assert headers['Authorization'] == 'Bearer ' + API_KEY
        with self.lock:
            self.requests.append((method, path, fields, key))
            if any(path.startswith(prefix) for prefix in self.unavailable):
                return json.dumps({'error': {'type': 'api_error', 'message': 'synthetic outage'}}), 500, {}
            if path == '/v1/customers/search':
                matches = [value for value in self.customers.values()
                           if value['id'] not in self.deleted_customers
                           and fields['query'] == f"metadata['elo_account_id']:'{value['metadata']['elo_account_id']}'"]
                result = {'object': 'search_result', 'url': path, 'data': matches, 'has_more': False}
            elif path.startswith('/v1/customers/') and method == 'get':
                identifier = path.rsplit('/', 1)[1]
                if identifier in self.deleted_customers:
                    result = {'object': 'customer', 'id': identifier, 'deleted': True}
                else:
                    result = next((item for item in self.customers.values() if item['id'] == identifier), None)
                    if not result:
                        return json.dumps({'error': {'type': 'invalid_request_error', 'code': 'resource_missing',
                                                      'message': 'Missing test customer'}}), 404, {}
            elif path == '/v1/customers' and method == 'get':
                result = {'object': 'list', 'url': path, 'has_more': False,
                          'data': [customer for customer in self.customers.values()
                                   if customer['email'] == fields['email'] and customer['id'] not in self.deleted_customers]}
            elif path.startswith('/v1/customers/') and method == 'delete':
                customer = path.rsplit('/', 1)[1]
                self.deleted_customers.append(customer)
                result = {'object': 'customer', 'deleted': True, 'id': customer}
            elif path == '/v1/customers':
                assert method == 'post' and key
                result = self.customers.setdefault(key, {'id': f'cus_test{len(self.customers)}', 'object': 'customer',
                    'email': fields['email'], 'livemode': False, 'metadata': {'elo_account_id': fields['metadata[elo_account_id]']}})
            elif path == '/v1/checkout/sessions':
                assert method == 'post' and key
                session = f'cs_test_{len(self.checkouts)}'
                result = self.checkouts.setdefault(key, {'id': session, 'object': 'checkout.session', 'status': 'open',
                    'url': f'https://checkout.stripe.com/c/pay/{session}', 'mode': fields['mode'],
                    'customer': fields['customer'], 'payment_status': 'unpaid', 'payment_intent': None,
                    'metadata': {name[9:-1]: value for name, value in fields.items() if name.startswith('metadata[')},
                    'line_items': {'object': 'list', 'url': '/v1/line_items', 'has_more': False, 'data': [
                        {'object': 'item', 'price': {'id': fields['line_items[0][price]'], 'object': 'price'},
                         'quantity': int(fields['line_items[0][quantity]'])}]}})
                after, self.after_create = self.after_create, None
            elif path.startswith('/v1/checkout/sessions/'):
                result = next(session for session in self.checkouts.values() if session['id'] == path.split('/')[-1])
                after = self.after_retrieve
            elif path.startswith('/v1/prices/'):
                result = self.prices[path.split('/')[-1]]
            elif path == '/v1/subscriptions':
                result = {'object': 'list', 'url': path, 'has_more': False,
                          'data': self.subscriptions.get(fields['customer'], [])}
                after, self.after_list = self.after_list, None
            elif path.startswith('/v1/subscriptions/'):
                assert method == 'post'
                result = next(item for items in self.subscriptions.values() for item in items
                              if item['id'] == path.split('/')[-1])
                if 'cancel_at_period_end' in fields:
                    result['cancel_at_period_end'] = fields['cancel_at_period_end'] == 'true'
                if 'cancel_at' in fields:
                    result['cancel_at'] = int(fields['cancel_at']) if fields['cancel_at'] else None
            elif path == '/v1/billing_portal/sessions':
                result = {'id': 'bps_synthetic', 'object': 'billing_portal.session',
                          'url': 'https://billing.stripe.com/p/session/synthetic'}
            else:
                raise AssertionError(f'Unexpected Stripe request {method} {path}')
            body = json.dumps(result)
        if after:
            after()
        return body, 200, {}

    def subscription(self, customer, account, status, *, price=PRICE, tagged_price=PRICE):
        self.subscriptions[customer] = [{
            'id': 'sub_synthetic', 'object': 'subscription', 'customer': customer, 'status': status,
            'metadata': {'elo_account_id': account, 'elo_premium_price_id': tagged_price},
            'cancel_at_period_end': False, 'cancel_at': None,
            'items': {'object': 'list', 'data': [{'object': 'subscription_item', 'quantity': 1,
                      'current_period_end': PERIOD_END, 'price': {'id': price, 'object': 'price', 'unit_amount': 799,
                                                                  'currency': 'sgd', 'recurring': {'interval': 'month'}}}]},
        }]


class Mail:
    def send_otp(self, email, code):
        self.code = code


@pytest.fixture
def billing(monkeypatch):
    uri = os.getenv('MONGODB_TEST_URI')
    if not uri:
        pytest.skip('Requires disposable real MongoDB')
    database = 'elo_billing_test_' + uuid4().hex
    for name, value in {**SETTINGS, 'MONGODB_URI': uri, 'MONGODB_DATABASE': database, 'AUTH_MODE': 'email'}.items():
        monkeypatch.setenv(name, value)
    stripe = StripeAPI()

    def configured(settings):
        adapter = StripeBilling(settings)
        adapter.client = StripeClient(settings.secret_key, http_client=stripe, max_network_retries=0)
        return adapter

    monkeypatch.setattr('app.main.StripeBilling', configured)
    mail = Mail()
    with MongoClient(uri, serverSelectionTimeoutMS=5000) as mongo:
        try:
            with TestClient(create_app(mailer=mail)) as client:
                yield client, stripe, mongo[database].accounts, mail
        finally:
            mongo.drop_database(database)


def register(client, mail):
    access = {'flow_id': uuid4().hex, 'attempt_id': uuid4().hex}
    token = uuid4().hex
    assert client.post(BASE + '/auth/attempts', json={**access, 'generation': 1, 'intent': 'register'}).status_code == 200
    body = {**access, 'session_token': token, 'email': uuid4().hex + '@example.test', 'password': 'Synthetic passphrase 2026!',
            'legal': {'terms_version': TERMS_VERSION, 'privacy_version': PRIVACY_VERSION, 'marketing_emails': False}}
    challenge = client.post(BASE + '/auth/complete', json=body).json()['challenge_id']
    verified = client.post(BASE + '/auth/verify-email', json={**access, 'session_token': token,
                                                             'challenge_id': challenge, 'code': mail.code})
    assert verified.status_code == 200, verified.text
    return {'Authorization': 'Bearer ' + token}, verified.json()['id']


def session_plan(client, headers):
    return client.get(BASE + '/auth/session', headers=headers).json()['account_type']


@pytest.mark.parametrize('access', [False, True])
def test_disabled_billing_keeps_session_tokens_and_access(billing, monkeypatch, access):
    client, stripe, accounts, mail = billing
    headers, identifier = register(client, mail)
    monkeypatch.setattr(client.app.state, 'billing', None)
    at = now()
    through = (singapore_date(at) + timedelta(days=5)).isoformat() if access else None
    accounts.update_one({'id': identifier}, {'$set': {
        'week_tokens': {'balance': 3, 'monthly_grant': singapore_month(at)}, 'premium_acc_access': through}})
    session = client.get(BASE + '/auth/session', headers=headers)
    assert session.status_code == 200
    assert (session.json()['week_tokens'], session.json()['premium_acc_access']) == (3, through)
    status = client.get(BASE + '/billing', headers=headers)
    assert status.status_code == 200 and status.json()['enabled'] is False
    assert (status.json()['week_tokens'], status.json()['premium_acc_access']) == (3, through)
    assert not stripe.requests


def signed(body, timestamp=None):
    timestamp = int(time()) if timestamp is None else timestamp
    digest = hmac.digest(SECRET.encode(), str(timestamp).encode() + b'.' + body, 'sha256').hex()
    return {'Stripe-Signature': f't={timestamp},v1={digest}'}


def event_body(kind, customer, *, livemode=False, **details):
    return json.dumps({'object': 'event', 'id': 'evt_synthetic', 'type': kind, 'livemode': livemode,
                       'data': {'object': {'customer': customer, **details}}}, indent=2).encode()


def deliver(client, kind, customer, **details):
    body = event_body(kind, customer, **details)
    return client.post(BASE + '/billing/webhook', content=body, headers=signed(body))


def test_stripe_settings_keep_billing_optional_and_require_a_complete_safe_configuration(monkeypatch):
    assert stripe_settings('development') is None
    monkeypatch.setenv('STRIPE_SECRET_KEY', API_KEY)
    with pytest.raises(RuntimeError, match='all four'):
        stripe_settings('development')
    for name, value in SETTINGS.items():
        monkeypatch.setenv(name, value)
    settings = stripe_settings('development')
    assert settings.return_url == ORIGIN + '/profile/billing'
    assert API_KEY not in repr(settings) and SECRET not in repr(settings)
    monkeypatch.setenv('STRIPE_SECRET_KEY', 'rkcs_test_synthetic')
    assert stripe_settings('development').livemode is False
    for origin in ('https://example.test/redirect', 'https://example.test@elsewhere.test', 'https://example.test?', ORIGIN):
        monkeypatch.setenv('STRIPE_APP_ORIGIN', origin)
        with pytest.raises(RuntimeError, match='STRIPE_APP_ORIGIN'):
            stripe_settings('production')
    monkeypatch.setenv('STRIPE_APP_ORIGIN', 'https://elo.example.test/')
    monkeypatch.setenv('STRIPE_SECRET_KEY', 'sk_live_synthetic')
    assert stripe_settings('production').livemode is True


def erase(client, headers):
    return client.request('DELETE', BASE + '/account', headers=headers, json={'confirmation': 'DELETE'})


@pytest.mark.parametrize('path, payload', [('checkout', {}), ('weeks', {'quantity': 1})])
def test_erasure_blocks_checkout_during_the_peer_purge(billing, monkeypatch, path, payload):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    statuses = []

    def purge(_token):
        statuses.append(client.post(BASE + '/billing/' + path, headers=headers, json=payload).status_code)

    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', purge)
    assert erase(client, headers).status_code == 200
    assert not accounts.find_one({'id': account})
    assert not stripe.customers and not stripe.checkouts
    assert statuses == [503]


def test_erasure_reads_the_customer_linked_after_authentication(billing, monkeypatch):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    revoke = AccountDeletionRepository.revoke_other_sessions

    def after_authentication(repository, *args):
        revoke(repository, *args)
        assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 200

    monkeypatch.setattr(AccountDeletionRepository, 'revoke_other_sessions', after_authentication)
    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', lambda _token: None)
    assert erase(client, headers).status_code == 200
    assert not accounts.find_one({'id': account})
    assert stripe.deleted_customers == ['cus_test0']


def test_a_second_deletion_cannot_unlock_the_first_purge(billing, monkeypatch):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    responses = []
    purges = []

    def purge(_token):
        purges.append(True)
        if len(purges) == 1:
            responses.append(erase(client, headers).status_code)
            responses.append(client.post(BASE + '/billing/checkout', headers=headers).status_code)

    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', purge)
    assert erase(client, headers).status_code == 200
    assert responses == [503, 503] and len(purges) == 1
    assert not stripe.customers and not accounts.find_one({'id': account})


def test_an_expired_deletion_claim_cannot_commit_after_checkout_resumes(billing, monkeypatch):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    identity = {'id': account}
    purges = []

    def purge(_token):
        purges.append(True)
        if len(purges) == 1:
            accounts.update_one(identity, {'$set': {'billing_closing.expires_at': now() - timedelta(seconds=1)}})
            assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 200

    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', purge)
    assert erase(client, headers).status_code == 503
    assert accounts.find_one(identity)['billing']['customer_id'] == 'cus_test0'
    assert not stripe.deleted_customers
    accounts.update_one(identity, {'$set': {'billing_closing': {'claim': 'crashed', 'expires_at': now() - timedelta(days=1)}}})
    assert erase(client, headers).status_code == 200
    assert stripe.deleted_customers == ['cus_test0'] and not accounts.find_one(identity)


@pytest.mark.parametrize('expired', [False, True])
def test_erasure_during_customer_creation_leaves_no_orphan(billing, monkeypatch, expired):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    adapter = client.app.state.billing.stripe
    create = adapter.create_customer
    started, proceed = Event(), Event()
    purges = []

    def pause(*args):
        started.set()
        assert proceed.wait(10)
        return create(*args)

    monkeypatch.setattr(adapter, 'create_customer', pause)
    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', purges.append)
    with ThreadPoolExecutor(1) as pool:
        checkout = pool.submit(client.post, BASE + '/billing/checkout', headers=headers)
        try:
            assert started.wait(5)
            if expired:
                started_at = now() - timedelta(minutes=6)
                accounts.update_one({'id': account}, {'$set': {'billing_customer_pending.started_at': started_at}})
                assert erase(client, headers).status_code == 200
                assert not accounts.find_one({'id': account}) and not stripe.customers
            else:
                assert erase(client, headers).status_code == 503
                assert not purges and accounts.find_one({'id': account})
        finally:
            proceed.set()
        assert checkout.result().status_code == (401 if expired else 200)
    if expired:
        assert not stripe.checkouts
    else:
        assert erase(client, headers).status_code == 200
    assert len(stripe.customers) == 1
    assert stripe.deleted_customers == ['cus_test0'] and len(purges) == 1


@pytest.mark.parametrize('when', ['peer_purge', 'final_cleanup', 'after_erasure'])
@pytest.mark.parametrize('failure', ['retrieve', 'delete'])
def test_late_customer_cleanup_survives_an_outage_and_restart(billing, monkeypatch, when, failure):
    from app.domain.subscriptions import BillingService

    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    adapter = client.app.state.billing.stripe
    create = adapter.create_customer
    original_erase = AccountDeletionRepository.erase
    started, release, returned = Event(), Event(), Event()
    queue = accounts.database.billing_cleanup

    def pause(*args):
        started.set()
        assert release.wait(10)
        customer = create(*args)
        if failure == 'retrieve':
            stripe.unavailable.add('/v1/customers')
        return customer

    def checkout():
        try:
            return client.post(BASE + '/billing/checkout', headers=headers)
        finally:
            returned.set()

    def resume():
        release.set()
        assert returned.wait(10)

    def during_cleanup(repository, row):
        if when == 'final_cleanup':
            resume()
        return original_erase(repository, row)

    if failure == 'delete':
        def unavailable(_identifier):
            raise APIConnectionError('Timeout')
        monkeypatch.setattr(adapter, 'delete_customer', unavailable)
    monkeypatch.setattr(adapter, 'create_customer', pause)
    monkeypatch.setattr(AccountDeletionRepository, 'erase', during_cleanup)
    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', lambda _: resume() if when == 'peer_purge' else None)
    with ThreadPoolExecutor(1) as workers:
        request = workers.submit(checkout)
        try:
            assert started.wait(5)
            accounts.update_one({'id': account}, {'$set': {
                'billing_customer_pending.started_at': now() - timedelta(minutes=6)}})
            assert erase(client, headers).status_code == 200
        finally:
            release.set()
        assert request.result().status_code in (401, 503)
    assert not accounts.find_one({'id': account}) and not stripe.checkouts and not stripe.deleted_customers
    pending = queue.find_one({'_id': account})
    assert pending and pending['customer_id'] == 'cus_test0'
    assert '@example.test' not in str(pending)
    stripe.unavailable.clear()
    restarted = StripeBilling(adapter.settings)
    restarted.client = adapter.client
    service = BillingService(BillingRepository(accounts), restarted)
    queue.update_one({'_id': account}, {'$set': {'next_attempt': now() - timedelta(seconds=1)}})
    service.retry_cleanup()
    service.retry_cleanup()
    assert stripe.deleted_customers == ['cus_test0']
    assert not queue.find_one({'_id': account})


def erase_unresolved_customer(billing, monkeypatch):
    client, _, accounts, mail = billing
    headers, account = register(client, mail)
    pending = {'livemode': False, 'started_at': now() - timedelta(minutes=10)}
    row = accounts.find_one_and_update({'id': account}, {'$set': {'billing_customer_pending': pending}})
    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', lambda _token: None)
    assert erase(client, headers).status_code == 200
    assert not accounts.find_one({'id': account})
    job = accounts.database.billing_cleanup.find_one({'_id': account})
    assert 'customer_id' not in job and row['email'] not in str(job)
    return row


def test_cleanup_finds_a_lost_creation_and_recovers_after_lost_delete_reply(billing, monkeypatch):
    client, stripe, accounts, _ = billing
    row = erase_unresolved_customer(billing, monkeypatch)
    service = client.app.state.billing
    queue = accounts.database.billing_cleanup

    def run():
        queue.update_one({'_id': row['id']}, {'$set': {'next_attempt': now()}})
        service.retry_cleanup()

    run()
    assert queue.count_documents({}) == 1
    customer = service.stripe.create_customer(row['id'], row['email'])
    close = service.stripe.delete_customer

    def lose_reply(identifier):
        close(identifier)
        raise APIConnectionError('Lost delete acknowledgement')

    with monkeypatch.context() as patch:
        patch.setattr(service.stripe, 'delete_customer', lose_reply)
        run()
    assert stripe.deleted_customers == [customer]
    assert queue.find_one({'_id': row['id']})['customer_id'] == customer
    run()
    assert stripe.deleted_customers == [customer]
    assert queue.count_documents({}) == 0


def test_late_customer_is_not_lost_when_empty_search_finishes_during_scheduling(billing, monkeypatch):
    client, stripe, accounts, _ = billing
    row = erase_unresolved_customer(billing, monkeypatch)
    service = client.app.state.billing
    queue = accounts.database.billing_cleanup
    query = {'_id': row['id']}
    queue.update_one(query, {'$set': {'check_until': now() - timedelta(hours=2), 'next_attempt': now()}})
    job = service.cleanup.claim(False)
    assert service.stripe.search_customer(row['id']) is None
    customer = service.stripe.create_customer(row['id'], row['email'])
    update = type(queue).update_one

    def interleave(collection, *args, **kwargs):
        result = update(collection, *args, **kwargs)
        if collection.full_name == queue.full_name:
            service.cleanup.complete(job)
        return result

    with monkeypatch.context() as patch:
        patch.setattr(type(queue), 'update_one', interleave)
        service.cleanup.schedule(row, False, customer)
    service.retry_cleanup()
    assert stripe.deleted_customers == [customer]
    assert not queue.find_one(query)


@pytest.mark.parametrize('confirmed', [True, False])
def test_erasure_accepts_only_confirmed_deletion_of_a_pending_customer(billing, monkeypatch, confirmed):
    client, stripe, accounts, mail = billing
    headers, identifier = register(client, mail)
    row = accounts.find_one({'id': identifier})
    adapter = client.app.state.billing.stripe
    customer = adapter.create_customer(identifier, row['email'])
    if confirmed:
        adapter.delete_customer(customer)
    else:
        stripe.customers.clear()
    pending = {'livemode': False, 'started_at': now() - timedelta(minutes=10), 'customer_id': customer}
    accounts.update_one({'id': identifier}, {'$set': {'billing_customer_pending': pending}})
    purges = []
    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', purges.append)
    response = erase(client, headers)
    assert response.status_code == (200 if confirmed else 503)
    assert bool(purges) is confirmed
    assert (accounts.find_one({'id': identifier}) is None) is confirmed
    assert stripe.deleted_customers == ([customer] if confirmed else [])


def test_empty_search_only_finishes_after_a_successful_late_check(billing, monkeypatch):
    client, stripe, accounts, _ = billing
    row = erase_unresolved_customer(billing, monkeypatch)
    queue = accounts.database.billing_cleanup
    query = {'_id': row['id']}
    queue.update_one(query, {'$set': {'check_until': now() - timedelta(hours=2), 'next_attempt': now()}})
    stripe.unavailable.add('/v1/customers/search')
    client.app.state.billing.retry_cleanup()
    assert queue.find_one(query)
    stripe.unavailable.clear()
    queue.update_one(query, {'$set': {'next_attempt': now()}})
    client.app.state.billing.retry_cleanup()
    assert not queue.find_one(query)
    assert not stripe.deleted_customers


@pytest.mark.parametrize('unsafe', ['linked', 'mode', 'duplicate', 'email', 'metadata', 'missing_metadata'])
def test_cleanup_never_deletes_an_unverified_customer(billing, monkeypatch, unsafe):
    client, stripe, accounts, _ = billing
    row = erase_unresolved_customer(billing, monkeypatch)
    queue = accounts.database.billing_cleanup
    customer = client.app.state.billing.stripe.create_customer(row['id'], row['email'])
    data = stripe.customers['elo-customer-' + row['id']]
    if unsafe == 'linked':
        accounts.insert_one({'id': str(uuid4()), 'billing': {'customer_id': customer}})
    elif unsafe == 'mode':
        data['livemode'] = True
    elif unsafe == 'duplicate':
        stripe.customers['other'] = {**data, 'id': 'cus_duplicate'}
    elif unsafe == 'email':
        data['email'] = 'other@example.test'
    else:
        queue.update_one({}, {'$set': {'customer_id': customer}})
        if unsafe == 'missing_metadata':
            data.pop('metadata')
        else:
            data['metadata']['elo_account_id'] = str(uuid4())
    queue.update_one({}, {'$set': {'next_attempt': now()}})
    client.app.state.billing.retry_cleanup()
    assert queue.find_one({'_id': row['id']})
    assert not stripe.deleted_customers


def test_startup_resumes_a_claim_and_two_workers_close_only_once(billing, monkeypatch):
    client, stripe, accounts, mail = billing
    row = erase_unresolved_customer(billing, monkeypatch)
    service = client.app.state.billing
    customer = service.stripe.create_customer(row['id'], row['email'])
    queue = accounts.database.billing_cleanup
    queue.update_one({}, {'$set': {'claim': 'interrupted', 'next_attempt': now()}})
    entered, proceed = Event(), Event()
    close = StripeBilling.delete_customer

    def wait_to_close(adapter, identifier):
        entered.set()
        assert proceed.wait(10)
        close(adapter, identifier)

    monkeypatch.setattr(StripeBilling, 'delete_customer', wait_to_close)
    with TestClient(create_app(mailer=mail)):
        try:
            assert entered.wait(5)
            service.retry_cleanup()
            assert not stripe.deleted_customers
        finally:
            proceed.set()
    assert stripe.deleted_customers == [customer]
    assert not queue.find_one({'_id': row['id']})


@pytest.mark.parametrize('lose_reply', [False, True])
def test_delayed_purchase_interest_cannot_survive_deletion(billing, monkeypatch, lose_reply):
    client, _, accounts, mail = billing
    headers, owner = register(client, mail)
    clicks = accounts.database.purchase_interest
    insert = type(clicks).insert_one
    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', lambda _token: None)

    def delayed(collection, document, *args, **kwargs):
        if collection.full_name != clicks.full_name:
            return insert(collection, document, *args, **kwargs)
        assert erase(client, headers).status_code == 200
        result = insert(collection, document, *args, **kwargs)
        if lose_reply:
            raise AutoReconnect('Lost acknowledgement')
        return result

    monkeypatch.setattr(type(clicks), 'insert_one', delayed)
    result = client.post(BASE + '/billing/interest', headers=headers, json={'kind': 'premium_waitlist'})
    assert not clicks.find_one({'account_id': owner})
    assert result.status_code in (401, 503)


def test_purchase_interest_is_provisional_until_the_owner_check_succeeds(billing, monkeypatch):
    client, _, accounts, mail = billing
    headers, identifier = register(client, mail)
    clicks = accounts.database.purchase_interest
    read = type(accounts).find_one

    def interrupted(collection, *args, **kwargs):
        if collection.full_name == accounts.full_name and clicks.count_documents({}):
            raise AutoReconnect('Owner verification interrupted')
        return read(collection, *args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(type(accounts), 'find_one', interrupted)
        response = client.post(BASE + '/billing/interest', headers=headers, json={'kind': 'premium_waitlist'})
    assert response.status_code == 503
    provisional = clicks.find_one({'account_id': identifier})
    assert provisional['created_at'] < provisional['expires_at'] <= provisional['created_at'] + timedelta(minutes=5)
    assert clicks.index_information()['expires_at_1']['expireAfterSeconds'] == 0
    assert client.post(BASE + '/billing/interest', headers=headers, json={'kind': 'premium_waitlist'}).status_code == 200
    assert clicks.count_documents({'account_id': identifier, 'expires_at': {'$exists': False}}) == 1


@pytest.mark.parametrize('method, path', [('GET', ''), ('POST', '/cancel'), ('POST', '/resume'), ('POST', '/portal')])
def test_billing_cannot_cross_a_reused_federated_owner(billing, monkeypatch, method, path):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    repository = client.app.state.accounts
    read_session = repository.session

    def replace_account(*args):
        original = read_session(*args)
        accounts.update_one({'id': account}, {'$set': {'id': str(uuid4()), 'billing': {
            'customer_id': 'cus_replacement', 'livemode': False, 'subscription_state': 'none', 'revision': 0}}})
        return original

    monkeypatch.setattr(repository, 'session', replace_account)
    assert client.request(method, BASE + '/billing' + path, headers=headers).status_code == 401
    assert not stripe.requests


def test_a_late_customer_response_preserves_the_other_checkouts_link(billing, monkeypatch):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    adapter = client.app.state.billing.stripe
    create = adapter.create_customer

    def link_before_response(*args):
        customer = create(*args)
        assert client.post(BASE + '/billing/weeks', headers=headers, json={'quantity': 1}).status_code == 200
        return customer

    monkeypatch.setattr(adapter, 'create_customer', link_before_response)
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 200
    assert accounts.find_one({'id': account})['billing']['customer_id'] == 'cus_test0'
    assert len(stripe.customers) == 1 and not stripe.deleted_customers
    assert len(stripe.checkouts) == 2


@pytest.mark.parametrize('problem', ['wrong_mode', 'different_customer', 'lookup_failed'])
def test_an_uncertain_late_customer_response_cannot_close_another_customer(billing, monkeypatch, problem):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    adapter = client.app.state.billing.stripe
    create = adapter.create_customer

    def create_after_erasure(*args):
        started_at = now() - timedelta(minutes=6)
        accounts.update_one({'id': account}, {'$set': {'billing_customer_pending.started_at': started_at}})
        assert erase(client, headers).status_code == 200
        customer = create(*args)
        record = stripe.customers['elo-customer-' + account]
        if problem == 'wrong_mode':
            record['livemode'] = True
        elif problem == 'different_customer':
            record['id'] = 'cus_unrelated'
        else:
            stripe.unavailable.add('/v1/customers')
        return customer

    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', lambda _token: None)
    monkeypatch.setattr(adapter, 'create_customer', create_after_erasure)
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 503
    assert not accounts.find_one({'id': account}) and not stripe.deleted_customers
    assert not stripe.checkouts and len(stripe.customers) == 1


def test_erasure_closes_the_created_customer_while_the_response_is_in_flight(billing, monkeypatch):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    adapter = client.app.state.billing.stripe
    create = adapter.create_customer
    created, proceed = Event(), Event()

    def pause(*args):
        customer = create(*args)
        created.set()
        assert proceed.wait(10)
        return customer

    monkeypatch.setattr(adapter, 'create_customer', pause)
    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', lambda _token: None)
    with ThreadPoolExecutor(1) as pool:
        checkout = pool.submit(client.post, BASE + '/billing/weeks', headers=headers, json={'quantity': 1})
        try:
            assert created.wait(5)
            assert erase(client, headers).status_code == 200
        finally:
            proceed.set()
        assert checkout.result().status_code == 401
    assert stripe.deleted_customers == ['cus_test0']
    assert not stripe.checkouts and not accounts.find_one({'id': account})


def test_uncertain_creation_never_uses_another_mode_and_retries_lookup_and_close(billing, monkeypatch):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    identity = {'id': account}
    pending = {'started_at': now(), 'livemode': True}
    accounts.update_one(identity, {'$set': {'billing_customer_pending': pending}})
    stripe.customers['lost'] = {'id': 'cus_lost', 'object': 'customer', 'email': accounts.find_one(identity)['email'],
                                'livemode': False, 'metadata': {'elo_account_id': account}}
    purges = []
    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', purges.append)
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 503
    assert erase(client, headers).status_code == 503
    assert not stripe.requests and not purges
    accounts.update_one(identity, {'$set': {'billing_customer_pending.livemode': False}})
    for path in ['/v1/customers', '/v1/customers/cus_lost']:
        stripe.unavailable = {path}
        assert erase(client, headers).status_code == 503
        assert not purges and not stripe.deleted_customers
        assert 'billing_closing' not in accounts.find_one(identity)
    assert accounts.find_one(identity)['billing']['customer_id'] == 'cus_lost'
    stripe.unavailable.clear()
    assert erase(client, headers).status_code == 200
    assert stripe.deleted_customers == ['cus_lost'] and len(purges) == 1


def test_a_failed_customer_creation_does_not_block_erasure_forever(billing, monkeypatch):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    purges = []
    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', purges.append)
    stripe.unavailable.add('/v1/customers')
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 503
    stripe.unavailable.clear()
    assert erase(client, headers).status_code == 503
    assert not purges and not stripe.customers
    accounts.update_one({'id': account}, {'$set': {'billing_customer_pending.started_at': now() - timedelta(days=1)}})
    assert erase(client, headers).status_code == 200
    assert len(purges) == 1 and not stripe.customers and not stripe.deleted_customers


@pytest.mark.parametrize('retry', ['delete', 'checkout'])
def test_lost_customer_response_is_reconciled_after_the_idempotency_window(billing, monkeypatch, retry):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    adapter = client.app.state.billing.stripe
    create = adapter.create_customer
    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', lambda _token: None)

    def lose_response(*args):
        create(*args)
        raise APIConnectionError('Synthetic lost response')

    with monkeypatch.context() as patch:
        patch.setattr(adapter, 'create_customer', lose_response)
        assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 503
    customer = stripe.customers.pop('elo-customer-' + account)
    stripe.customers['expired'] = customer
    stripe.customers['unrelated'] = {**customer, 'id': 'cus_other', 'metadata': {'elo_account_id': str(uuid4())}}
    accounts.update_one({'id': account}, {'$set': {'billing_customer_pending.started_at': now() - timedelta(days=3)}})
    if retry == 'checkout':
        assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 200
        assert accounts.find_one({'id': account})['billing']['customer_id'] == customer['id']
    assert erase(client, headers).status_code == 200
    assert stripe.deleted_customers == [customer['id']]
    assert len(stripe.customers) == 2 and not accounts.find_one({'id': account})


def test_checkout_and_portal_use_only_the_verified_owners_customer_and_server_price(billing):
    client, stripe, accounts, mail = billing
    owner, account = register(client, mail)
    other, other_id = register(client, mail)
    assert client.get(BASE + '/billing').status_code == 401
    assert client.post(BASE + '/billing/checkout').status_code == 401
    assert client.post(BASE + '/billing/portal').status_code == 401
    checkout = client.post(BASE + '/billing/checkout', headers=owner, json={'price': 'price_other', 'account_id': other_id})
    assert checkout.status_code == 200, checkout.text
    assert checkout.json() == {'url': 'https://checkout.stripe.com/c/pay/cs_test_0'}
    customer = accounts.find_one({'id': account})['billing']['customer_id']
    sent = next(fields for _, path, fields, _ in stripe.requests if path == '/v1/checkout/sessions')
    assert sent['customer'] == customer
    assert sent['mode'] == 'subscription' and sent['line_items[0][quantity]'] == '1'
    assert sent['managed_payments[enabled]'] == 'false'
    assert sent['allowed_payment_method_types[0]'] == 'card'
    assert sent['line_items[0][price]'] == PRICE and sent['subscription_data[metadata][elo_premium_price_id]'] == PRICE
    assert sent['subscription_data[metadata][elo_account_id]'] == account
    assert sent['success_url'] == ORIGIN + '/profile/billing?checkout=complete'
    assert sent['cancel_url'] == ORIGIN + '/profile/billing?checkout=cancelled'
    assert session_plan(client, owner) == 'free'
    assert client.post(BASE + '/billing/portal', headers=other, json={'customer': customer}).status_code == 409
    portal = client.post(BASE + '/billing/portal', headers=owner, json={'customer': 'cus_other'})
    assert portal.json() == {'url': 'https://billing.stripe.com/p/session/synthetic'}
    assert stripe.requests[-1][2]['customer'] == customer
    assert client.post(BASE + '/auth/logout', headers=owner).status_code == 200
    assert client.post(BASE + '/billing/checkout', headers=owner).status_code == 401


def test_stripe_lifecycle_reconciles_current_subscription_on_replays_and_preserves_manual_access(billing):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 200
    customer = accounts.find_one({'id': account})['billing']['customer_id']
    stripe.subscription(customer, account, 'incomplete')
    assert deliver(client, 'checkout.session.completed', customer, payment_status='paid').status_code == 200
    assert session_plan(client, headers) == 'free'
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 409
    stripe.subscription(customer, account, 'active', price='price_unrelated')
    assert deliver(client, 'invoice.paid', customer).status_code == 200
    assert session_plan(client, headers) == 'free'
    stripe.subscription(customer, account, 'active')
    bad = event_body('invoice.paid', customer)
    assert client.post(BASE + '/billing/webhook', content=bad, headers=signed(bad + b' ')).status_code == 400
    assert client.post(BASE + '/billing/webhook', content=bad, headers=signed(bad, int(time()) - 600)).status_code == 400
    assert client.post(BASE + '/billing/webhook', content=b'x' * (256 * 1024 + 1)).status_code == 413
    assert deliver(client, 'invoice.paid', customer, livemode=True).status_code == 200
    assert deliver(client, 'invoice.paid', 'cus_unlinked', metadata={'elo_account_id': account}).status_code == 200
    assert session_plan(client, headers) == 'free'
    active = event_body('customer.subscription.updated', customer, status='active', cancel_at_period_end=True)
    for body in (active, active):
        assert client.post(BASE + '/billing/webhook', content=body, headers=signed(body)).status_code == 200
    assert session_plan(client, headers) == 'premium'
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 409
    stripe.subscription(customer, account, 'past_due')
    assert deliver(client, 'invoice.payment_failed', customer).status_code == 200
    assert session_plan(client, headers) == 'free'
    assert client.get(BASE + '/billing', headers=headers).json()['subscription_state'] == 'payment_required'
    stripe.subscription(customer, account, 'active')
    assert client.get(BASE + '/billing', headers=headers).json()['account_type'] == 'premium'
    assert session_plan(client, headers) == 'premium'
    stripe.subscription(customer, account, 'canceled')
    assert deliver(client, 'customer.subscription.deleted', customer).status_code == 200
    assert client.post(BASE + '/billing/webhook', content=active, headers=signed(active)).status_code == 200
    assert session_plan(client, headers) == 'free'
    next(iter(stripe.checkouts.values())).update(status='complete', url=None)
    assert client.post(BASE + '/billing/checkout', headers=headers).json()['url'].endswith('/cs_test_1')
    accounts.update_one({'id': account}, {'$set': {'account_type': 'premium'}})
    assert deliver(client, 'customer.subscription.deleted', customer).status_code == 200
    assert session_plan(client, headers) == 'premium'


def test_cancelling_keeps_premium_until_the_period_ends_and_can_be_resumed(billing):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    assert client.post(BASE + '/billing/cancel', headers=headers).status_code == 409
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 200
    customer = accounts.find_one({'id': account})['billing']['customer_id']
    stripe.subscription(customer, account, 'active')
    renewing = {'unit_amount': 799, 'currency': 'sgd', 'interval': 'month', 'period_end': '2030-01-05T00:00:00Z',
                'cancel_at_period_end': False}
    assert client.get(BASE + '/billing', headers=headers).json()['subscription'] == renewing

    cancelled = client.post(BASE + '/billing/cancel', headers=headers).json()
    assert cancelled['subscription'] == {**renewing, 'cancel_at_period_end': True}
    assert cancelled['account_type'] == session_plan(client, headers) == 'premium'
    assert client.post(BASE + '/billing/cancel', headers=headers).status_code == 200

    assert client.post(BASE + '/billing/resume', headers=headers).json()['subscription'] == renewing
    updates = [fields for method, path, fields, _ in stripe.requests if path == '/v1/subscriptions/sub_synthetic']
    assert updates == [{'cancel_at_period_end': 'true'}, {'cancel_at_period_end': 'false'}]


def week_session(stripe, url):
    return next(session for session in stripe.checkouts.values() if url.endswith('/' + session['id']))


def buy_weeks(client, headers, quantity):
    response = client.post(BASE + '/billing/weeks', headers=headers, json={'quantity': quantity})
    assert response.status_code == 200, response.text
    return response.json()['url']


def deliver_week(client, session, kind='checkout.session.completed'):
    return deliver(client, kind, session['customer'], object='checkout.session', id=session['id'], mode='payment',
                   payment_status=session['payment_status'])


def week_tokens(client, headers):
    return client.get(BASE + '/auth/session', headers=headers).json()['week_tokens']


def spend(client, headers, key):
    return client.post('/internal/v1/profile/week-tokens/spend', headers=headers, json={'key': key})


def test_week_checkout_sells_the_configured_one_time_price_to_free_accounts(billing):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    view = client.get(BASE + '/billing', headers=headers).json()
    assert view['week_tokens'] == 0 and view['week_price'] == {'unit_amount': 249, 'currency': 'sgd'}
    assert client.get(BASE + '/billing', headers=headers).json()['week_price'] == view['week_price']
    assert sum(path.startswith('/v1/prices/') for _, path, _, _ in stripe.requests) == 1
    assert client.post(BASE + '/billing/weeks', json={'quantity': 1}).status_code == 401
    for body in ({'quantity': 0}, {'quantity': 25}, {'quantity': '2'}, {}, {'quantity': 2, 'price': 'price_other'}):
        assert client.post(BASE + '/billing/weeks', headers=headers, json=body).status_code == 422
    first = buy_weeks(client, headers, 3)
    second = buy_weeks(client, headers, 24)
    assert first != second
    sent = [(fields, key) for method, path, fields, key in stripe.requests if path == '/v1/checkout/sessions']
    fields, key = sent[0]
    customer = accounts.find_one({'id': account})['billing']['customer_id']
    assert fields['mode'] == 'payment' and fields['customer'] == customer
    assert fields['managed_payments[enabled]'] == 'false'
    assert fields['allowed_payment_method_types[0]'] == 'card'
    assert fields['line_items[0][price]'] == WEEK_PRICE and fields['line_items[0][quantity]'] == '3'
    for prefix in ('metadata', 'payment_intent_data[metadata]'):
        assert fields[prefix + '[elo_account_id]'] == account
        assert fields[prefix + '[elo_purchase]'] == 'roadmap_weeks'
    assert fields['success_url'] == ORIGIN + '/profile?weeks=complete'
    assert fields['cancel_url'] == ORIGIN + '/profile/buy-week'
    assert key and key != sent[1][1]
    pending = accounts.find_one({'id': account})['billing']['week_checkouts']
    assert pending == [{'session_id': week_session(stripe, url)['id'], 'price_id': WEEK_PRICE, 'quantity': quantity}
                       for url, quantity in [(first, 3), (second, 24)]]


def test_premium_accounts_cannot_buy_weeks(billing):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    accounts.update_one({'id': account}, {'$set': {'account_type': 'premium'}})
    assert client.post(BASE + '/billing/weeks', headers=headers, json={'quantity': 1}).status_code == 409
    accounts.update_one({'id': account}, {'$set': {'account_type': 'free'}})
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 200
    customer = accounts.find_one({'id': account})['billing']['customer_id']
    stripe.subscription(customer, account, 'active')
    assert deliver(client, 'invoice.paid', customer).status_code == 200
    assert client.post(BASE + '/billing/weeks', headers=headers, json={'quantity': 1}).status_code == 409
    assert not any(fields.get('mode') == 'payment' for _, _, fields, _ in stripe.requests)


def test_paid_week_checkout_credits_exactly_once_across_webhooks_and_reconcile(billing):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    session = week_session(stripe, buy_weeks(client, headers, 3))
    assert deliver_week(client, session).status_code == 200
    assert week_tokens(client, headers) == 0
    assert accounts.find_one({'id': account})['billing']['week_checkouts'][0]['session_id'] == session['id']
    session.update(status='complete', payment_status='paid')
    stripe.unavailable.add('/v1/checkout/sessions/')
    assert client.get(BASE + '/billing', headers=headers).json()['week_tokens'] == 0
    assert accounts.find_one({'id': account})['billing']['week_checkouts'][0]['session_id'] == session['id']
    stripe.unavailable.clear()
    both_read = Barrier(2, timeout=5)
    stripe.after_retrieve = both_read.wait
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: deliver_week(client, session), range(2)))
    stripe.after_retrieve = None
    assert [response.status_code for response in responses] == [200] * 2
    assert deliver_week(client, session, 'checkout.session.async_payment_succeeded').status_code == 200
    assert client.get(BASE + '/billing', headers=headers).json()['week_tokens'] == 3
    assert week_tokens(client, headers) == 3
    assert accounts.find_one({'id': account})['billing']['week_checkouts'] == []


def test_spending_week_tokens_is_idempotent_by_key_and_needs_a_balance(billing):
    client, _, accounts, mail = billing
    headers, account = register(client, mail)
    other, _ = register(client, mail)
    assert client.post('/internal/v1/profile/week-tokens/spend', json={'key': 'roadmap:w1'}).status_code == 401
    for body in ({'key': ''}, {'key': 'x' * 121}, {'key': 'bad key'}, {'key': 'ok', 'extra': 1}):
        assert client.post('/internal/v1/profile/week-tokens/spend', headers=headers, json=body).status_code == 422
    empty = spend(client, headers, 'roadmap:w1')
    assert empty.status_code == 409 and empty.json() == {'detail': 'There are no more weeks to add to this roadmap.'}
    accounts.update_one({'id': account}, {'$set': {'week_tokens.balance': 2}})
    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(lambda _: spend(client, headers, 'roadmap:w1'), range(4)))
    assert {(response.status_code, response.json()['week_tokens']) for response in responses} == {(200, 1)}
    assert all(response.json()['spent'] is True for response in responses)
    second = spend(client, headers, 'roadmap:w2').json()
    assert second['spent'] is True and second['week_tokens'] == 0
    assert spend(client, headers, 'roadmap:w1').json() == second
    assert spend(client, headers, 'roadmap:w3').status_code == 409
    assert spend(client, other, 'roadmap:w1').status_code == 409
    assert week_tokens(client, headers) == 0
    accounts.update_one({'id': account}, {'$set': {'week_tokens': {'balance': 250, 'receipts': []}}})
    for n in range(201):
        assert spend(client, headers, f'k{n}').status_code == 200
    assert len(accounts.find_one({'id': account})['week_tokens']['receipts']) == 200


def clock(monkeypatch, *parts):
    at = datetime(*parts, tzinfo=timezone.utc)
    for module in ('app.repositories.billing', 'app.api.v1.week_tokens', 'app.domain.billing', 'app.domain.subscriptions'):
        monkeypatch.setattr(module + '.now', lambda: at)


def access(client, headers):
    session = client.get(BASE + '/auth/session', headers=headers).json()
    view = client.get(BASE + '/billing', headers=headers).json()
    assert (session['week_tokens'], session['premium_acc_access']) == (view['week_tokens'], view['premium_acc_access'])
    return session['week_tokens'], session['premium_acc_access']


def created(accounts, account, *parts):
    accounts.update_one({'id': account}, {'$set': {'created_at': datetime(*parts, tzinfo=timezone.utc)}})


def test_free_accounts_get_one_week_token_each_singapore_month_after_creation(billing, monkeypatch):
    client, _, accounts, mail = billing
    headers, account = register(client, mail)
    created(accounts, account, 2026, 1, 15)
    clock(monkeypatch, 2026, 1, 31, 15, 59)
    assert access(client, headers) == (0, None)
    clock(monkeypatch, 2026, 1, 31, 16)
    with ThreadPoolExecutor(max_workers=4) as pool:
        balances = list(pool.map(
            lambda _: client.get(BASE + '/auth/session', headers=headers).json()['week_tokens'], range(4)))
    assert balances == [1] * 4
    assert access(client, headers) == (1, None)
    clock(monkeypatch, 2026, 4, 2)
    assert access(client, headers) == (2, None)
    clock(monkeypatch, 2026, 3, 2)
    assert access(client, headers) == (2, None)
    assert accounts.find_one({'id': account})['week_tokens']['monthly_grant'] == '2026-04'


@pytest.mark.parametrize('lost_reply', [False, True])
def test_daily_purchase_activity_cannot_recreate_data_after_erasure(billing, monkeypatch, lost_reply):
    client, _, accounts, mail = billing
    headers, identifier = register(client, mail)
    monkeypatch.setenv('ADMIN_INTERNAL_TOKEN', uuid4().hex)
    monkeypatch.setattr('app.api.v1.account_deletion.purge_account', lambda _token: None)
    activity = accounts.database.daily_activity
    write = type(activity).update_one

    def delayed(collection, *args, **kwargs):
        if collection.full_name != activity.full_name or not kwargs.get('upsert'):
            return write(collection, *args, **kwargs)
        assert erase(client, headers).status_code == 200
        result = write(collection, *args, **kwargs)
        if lost_reply:
            raise AutoReconnect('Activity acknowledgement lost')
        return result

    monkeypatch.setattr(type(activity), 'update_one', delayed)
    event = {'page': 'roadmap', 'seconds': 30, 'buy_week': True}
    response = client.post(BASE + '/activity', headers=headers, json=event)
    assert not activity.find_one({'account_id': identifier})
    assert response.status_code == 503 if lost_reply else response.json() == {'ok': False}


def test_private_analytics_and_complimentary_grants(billing, monkeypatch):
    from datetime import timedelta
    from app.core.security import now
    from app.domain.billing import singapore_date

    client, _, accounts, mail = billing
    user, uid = register(client, mail)
    secret = {'X-Admin-Token': uuid4().hex}
    private = '/internal/v1/profile/admin/'
    assert client.get(private + 'requests', headers=secret).status_code == 404
    monkeypatch.setenv('ADMIN_INTERNAL_TOKEN', secret['X-Admin-Token'])
    assert client.get(private + 'requests', headers=user).status_code == 404
    event = {'page': 'roadmap', 'seconds': 42, 'buy_week': True}
    assert client.post(BASE + '/activity', json=event).status_code == 401
    assert client.post(BASE + '/activity', json={**event, 'page': 'private/path'}, headers=user).status_code == 422
    for _ in range(2):
        assert client.post(BASE + '/activity', json=event, headers=user).json()['ok']
    today = singapore_date(now())
    for ago in [2, 6, 7]:
        accounts.database.daily_activity.insert_one(dict(account_id=uid, day=(today-timedelta(days=ago)).isoformat(),
                                                         pages={'roadmap': 15}, clicks=0))
    accounts.update_one({'id': uid}, {'$set': {'analytics_enabled': False}})
    assert not client.post(BASE + '/activity', json=event, headers=user).json()['ok']
    report = client.get(private + 'overview?days=7', headers=secret).json()
    assert report['accounts'] == 1 and report['regular'] == 1 and report['active'] == 1
    assert report['repeat_users'] == 1 and report['previous_signups'] == 0 and report['signups'] == 1
    assert report['clickers'] == 1 and report['clicks'] == 2
    assert report['daily'][-1]['regular'] == 1
    activity = {'day': today.isoformat(), 'cohort': 'regular'}
    result = client.post(private + 'users', json=activity, headers=secret).json()
    assert result['counts'] == {'day': 1, 'week': 1, 'month': 1, 'regular': 1, 'daily': 0}
    assert result['rows'][0]['account_id'] == uid and result['rows'][0]['active_days'] == 3
    assert client.post(private + 'users', json={**activity, 'cohort': 'daily'}, headers=secret).json()['total'] == 0
    assert client.post(private + 'users', json=activity, headers=user).status_code == 404
    assert report['pages'] == [{'page': 'roadmap', 'seconds': 114, 'users': 1}]
    for kind in ['premium_waitlist', 'week_tokens']:
        accounts.database.purchase_interest.insert_one({
            'account_id': uid, 'kind': kind, 'created_at': now(), 'expires_at': now() + timedelta(minutes=5)})
    report = client.get(private + 'overview?days=7', headers=secret).json()
    assert report['waitlist_clickers'] == 0 and report['week_interest'] == 0
    for kind in ['premium_waitlist', 'premium_waitlist', 'premium_request', 'premium_request', 'week_tokens']:
        assert client.post(BASE + '/billing/interest', headers=user, json={'kind': kind}).status_code == 200
    report = client.get(private + 'overview?days=7', headers=secret).json()
    assert report['waitlist_clickers'] == 1 and report['week_interest'] == 1
    submitted = {}
    monkeypatch.setattr('app.api.v1.analytics.waitlist', lambda: submitted)
    assert client.get(private + 'requests', headers=secret).json() == {'rows': [], 'total': 0}
    email = accounts.find_one({'id': uid})['email']
    submitted[email] = Submission('answer', now())
    queue = client.get(private + 'requests', headers=secret).json()
    assert queue['total'] == 1
    row, = queue['rows']
    assert row['status'] == 'eligible' and row['source'] == 'google_forms'
    grant = dict(request_id=row['request_id'], actor='f' * 64, through=today.isoformat())
    saved = submitted.pop(email)
    assert client.post(private + 'grant', json=grant, headers=secret).status_code == 409
    submitted[email] = saved
    assert client.post(private + 'grant', json=grant, headers=user).status_code == 404
    assert client.post(private + 'grant', json={**grant, 'through': '9999-12-31'}, headers=secret).status_code == 422
    accounts.update_one({'id': uid}, {'$set': {'billing': {'customer': 'fixture'}}})
    assert client.post(private + 'grant', json=grant, headers=secret).status_code == 409
    accounts.update_one({'id': uid}, {'$unset': {'billing': ''}})
    assert client.post(private + 'grant', json=grant, headers=secret).status_code == 200
    assert client.post(private + 'grant', json=grant, headers=secret).status_code == 409
    assert session_plan(client, user) == 'premium'
    assert client.get(private + 'overview?days=7', headers=secret).json()['premium'] == 1
    assert client.get(private + 'requests', headers=secret).json()['rows'][0]['status'] == 'premium'
    accounts.update_one({'id': uid}, {'$unset': {'premium_trial_through': ''}})
    submitted[email] = Submission('new answer', now() + timedelta(seconds=1))
    request_id = client.get(private + 'requests', headers=secret).json()['rows'][0]['request_id']
    permanent = {**grant, 'request_id': request_id, 'through': None}
    assert client.post(private + 'grant', json=permanent, headers=secret).status_code == 200
    assert accounts.find_one({'id': uid})['premium_trial_through'] == '9999-12-31'


def test_email_grant_requires_form_and_one_verified_eligible_account_even_without_click(billing, monkeypatch):
    client, _, accounts, mail = billing
    user, uid = register(client, mail)
    secret = {'X-Admin-Token': uuid4().hex}
    monkeypatch.setenv('ADMIN_INTERNAL_TOKEN', secret['X-Admin-Token'])
    path = '/internal/v1/profile/admin/grant'
    email = accounts.find_one({'id': uid})['email']
    through = singapore_date(now()).isoformat()
    grant = dict(email=email.upper(), through=through, actor='b' * 64)
    submitted = {}
    monkeypatch.setattr('app.api.v1.analytics.waitlist', lambda: submitted)
    assert client.post(path, json=grant, headers=secret).status_code == 409
    submitted[email] = Submission('completed', now())
    assert client.post(path, json=grant, headers=user).status_code == 404
    assert client.post(path, json={**grant, 'request_id': 'a' * 24}, headers=secret).status_code == 422
    assert client.post(path, json={**grant, 'through': '9999-12-31'}, headers=secret).status_code == 422
    assert client.post(path, json={**grant, 'email': 'missing@example.test'}, headers=secret).status_code == 409
    for state in [{'email_verified': False}, {'account_type': 'premium'}, {'billing': {'customer': 'fixture'}}]:
        accounts.update_one({'id': uid}, {'$set': state})
        assert client.post(path, json=grant, headers=secret).status_code == 409
        accounts.update_one({'id': uid}, {'$set': {'email_verified': True, 'account_type': 'free'},
                                          '$unset': {'billing': ''}})
    accounts.insert_one(dict(id='duplicate', identity='google:fixture', email=email, email_verified=True))
    assert client.post(path, json=grant, headers=secret).status_code == 409
    accounts.delete_one({'id': 'duplicate'})
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: client.post(path, json=grant, headers=secret).status_code, range(2)))
    assert sorted(results) == [200, 409]
    assert session_plan(client, user) == 'premium'
    record = accounts.find_one({'id': uid})
    assert record['premium_trial_through'] == through
    assert record['admin_grant']['source'] == 'email'
    assert record['admin_grant']['actor'] == grant['actor']
    accounts.update_one({'id': uid}, {'$unset': {'premium_trial_through': ''}})
    assert client.post(path, json=grant, headers=secret).status_code == 409
    assert client.get('/internal/v1/profile/admin/requests', headers=secret).json()['rows'][0]['status'] == 'expired'
    assert accounts.database.purchase_interest.count_documents({}) == 0


def test_admin_record_search_private_fields_and_session_revocation(billing, monkeypatch):
    from app.core.security import digest

    client, _, accounts, mail = billing
    user, uid = register(client, mail)
    secret = {'X-Admin-Token': uuid4().hex}
    monkeypatch.setenv('ADMIN_INTERNAL_TOKEN', secret['X-Admin-Token'])
    path = '/internal/v1/profile/admin/'
    account = accounts.find_one({'id': uid})
    email = account['email']
    accounts.update_one({'id': uid}, {'$set': {'name': 'Test [Alex]', 'billing.customer_id': 'private-identifier'}})
    accounts.database.profile_versions.insert_one({'owner': account['owner'], 'version': 1, 'profile': {
        'employment': {'role': 'Analyst', 'employer': 'Example', 'notes': 'private-note'}, 'secret': 'no'}})
    assert client.post(path + 'users', json={'search': email, 'purpose': 'support'}, headers=user).status_code == 404
    for term in ['[alex]', email.upper(), uid]:
        result = client.post(path + 'users', json={'search': term, 'purpose': 'support'}, headers=secret).json()
        assert result['total'] == 1 and result['rows'][0]['account_id'] == uid
        assert 'password' not in str(result)
    query = {'account_id': uid, 'section': 'account', 'purpose': 'support'}
    response = client.post(path + 'records', json=query, headers=secret)
    assert response.status_code == 200 and 'private-identifier' not in response.text
    assert 'password' not in response.text and 'identity' not in response.text
    response = client.post(path + 'records', json={**query, 'section': 'profile'}, headers=secret)
    assert response.json()['rows'][0]['profile.employment.role'] == 'Analyst'
    assert 'private-note' not in response.text and 'secret' not in response.text
    assert response.json()['rows'][0]['profile.employment.employer'] == 'Example'
    entry = {'id': 'item', 'kind': 'work', 'title': 'Placement', 'fields': {
        'company': {'value': 'Example', 'evidence': [{'quote': 'private message'}]}}, 'skills': [{'name': 'SQL'}]}
    accounts.update_one({'id': uid}, {'$set': {'skills_profile.entries': [entry]}})
    response = client.post(path + 'records', json={**query, 'section': 'skills'}, headers=secret)
    assert response.json()['rows'] == [{'record_id': 'item', 'kind': 'work', 'title': 'Placement',
                                        'company': 'Example', 'skills': ['SQL']}]
    assert client.post(path + 'records', json={**query, 'section': 'auth_sessions'}, headers=secret).status_code == 422
    assert client.post(path + 'records', json={**query, 'account_id': str(uuid4())}, headers=secret).status_code == 404
    lookup = {'session_id': digest(user['Authorization'].split()[1])}
    assert client.post(path + 'identity', json=lookup, headers=secret).json() == {'email': email}
    assert client.post(BASE + '/auth/logout', headers=user).status_code == 200
    assert client.post(path + 'identity', json=lookup, headers=secret).status_code == 401
