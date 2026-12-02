import hmac
import json
import os
from concurrent.futures import ThreadPoolExecutor
from threading import Event, Lock
from time import time
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pymongo import MongoClient
from stripe import APIConnectionError, HTTPClient, StripeClient

from app.clients.stripe_billing import StripeBilling
from app.core.billing import stripe_settings
from app.main import create_app

BASE = '/api/v1/profile'
API_KEY = 'sk_test_synthetic'
SECRET = 'whsec_synthetic'
PRICE = 'price_premium'
ORIGIN = 'http://127.0.0.1:8080'
SETTINGS = {'STRIPE_SECRET_KEY': API_KEY, 'STRIPE_WEBHOOK_SECRET': SECRET,
            'STRIPE_PREMIUM_PRICE_ID': PRICE, 'STRIPE_APP_ORIGIN': ORIGIN}


class StripeAPI(HTTPClient):
    name = 'synthetic'

    def __init__(self):
        super().__init__()
        self.lock = Lock()
        self.customers = {}
        self.checkouts = {}
        self.subscriptions = {}
        self.requests = []
        self.after_create = None
        self.after_list = None

    def request(self, method, url, headers, post_data=None, **kwargs):
        path = urlsplit(url).path
        fields = {key: value[0] for key, value in parse_qs(post_data or urlsplit(url).query).items()}
        key = headers.get('Idempotency-Key')
        after = None
        assert headers['Authorization'] == 'Bearer ' + API_KEY
        with self.lock:
            self.requests.append((method, path, fields, key))
            if path == '/v1/customers':
                assert method == 'post' and key
                result = self.customers.setdefault(key, {'id': f'cus_test{len(self.customers)}', 'object': 'customer'})
            elif path == '/v1/checkout/sessions':
                assert method == 'post' and key
                session = f'cs_test_{len(self.checkouts)}'
                result = self.checkouts.setdefault(key, {'id': session, 'object': 'checkout.session', 'status': 'open',
                    'url': f'https://checkout.stripe.com/c/pay/{session}'})
                after, self.after_create = self.after_create, None
            elif path.startswith('/v1/checkout/sessions/'):
                result = next(session for session in self.checkouts.values() if session['id'] == path.split('/')[-1])
            elif path == '/v1/subscriptions':
                result = {'object': 'list', 'url': path, 'has_more': False,
                          'data': self.subscriptions.get(fields['customer'], [])}
                after, self.after_list = self.after_list, None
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
            'items': {'object': 'list', 'data': [{'object': 'subscription_item', 'price': {'id': price, 'object': 'price'}}]},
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
    body = {**access, 'session_token': token, 'email': uuid4().hex + '@example.test', 'password': 'Synthetic passphrase 2026!'}
    challenge = client.post(BASE + '/auth/complete', json=body).json()['challenge_id']
    verified = client.post(BASE + '/auth/verify-email', json={**access, 'session_token': token,
                                                             'challenge_id': challenge, 'code': mail.code})
    assert verified.status_code == 200, verified.text
    return {'Authorization': 'Bearer ' + token}, verified.json()['id']


def session_plan(client, headers):
    return client.get(BASE + '/auth/session', headers=headers).json()['account_type']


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


def test_billing_without_configuration_preserves_existing_session_plans(billing, monkeypatch):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    accounts.update_one({'id': account}, {'$set': {'account_type': 'premium'}})
    for name in SETTINGS:
        monkeypatch.delenv(name)
    with TestClient(create_app(mailer=mail)) as disabled:
        response = disabled.get(BASE + '/billing', headers=headers)
        assert response.json() == {'enabled': False, 'account_type': 'premium', 'subscription_state': 'none', 'can_manage': False}
        assert disabled.post(BASE + '/billing/checkout', headers=headers).status_code == 503
    assert stripe.requests == []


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


def test_checkout_recovers_a_lost_stripe_response_and_only_replaces_a_closed_session(billing):
    client, stripe, _, mail = billing
    headers, _ = register(client, mail)

    def lose_response():
        raise APIConnectionError('synthetic timeout')

    stripe.after_create = lose_response
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 503
    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(lambda _: client.post(BASE + '/billing/checkout', headers=headers), range(4)))
    assert [response.status_code for response in responses] == [200] * 4
    assert {response.json()['url'] for response in responses} == {'https://checkout.stripe.com/c/pay/cs_test_0'}
    assert len(stripe.customers) == len(stripe.checkouts) == 1
    next(iter(stripe.checkouts.values())).update(status='expired', url=None)
    assert client.post(BASE + '/billing/checkout', headers=headers).json()['url'].endswith('/cs_test_1')


def test_concurrent_first_checkouts_share_a_customer_and_session(billing):
    client, stripe, _, mail = billing
    headers, _ = register(client, mail)
    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(lambda _: client.post(BASE + '/billing/checkout', headers=headers), range(4)))
    assert [response.status_code for response in responses] == [200] * 4
    assert {response.json()['url'] for response in responses} == {'https://checkout.stripe.com/c/pay/cs_test_0'}
    assert len(stripe.customers) == len(stripe.checkouts) == 1


def test_sync_that_keeps_losing_to_newer_reads_keeps_the_newest_state(billing):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 200
    customer = accounts.find_one({'id': account})['billing']['customer_id']
    stripe.subscription(customer, account, 'active')
    remaining = [5]

    with ThreadPoolExecutor(max_workers=1) as pool:
        def newer_read():
            if remaining[0]:
                remaining[0] -= 1
                assert pool.submit(deliver, client, 'invoice.paid', customer).result(timeout=5).status_code == 200
                stripe.after_list = newer_read

        stripe.after_list = newer_read
        assert deliver(client, 'invoice.paid', customer).status_code == 200
        stripe.after_list = None
    assert session_plan(client, headers) == 'premium'


def test_expired_reservation_cannot_publish_an_older_checkout(billing, monkeypatch):
    client, stripe, _, mail = billing
    headers, _ = register(client, mail)
    clock = int(time())
    monkeypatch.setattr('app.domain.subscriptions.time', lambda: clock)
    created, resume = Event(), Event()

    def pause_create():
        created.set()
        assert resume.wait(timeout=5)

    stripe.after_create = pause_create
    with ThreadPoolExecutor(max_workers=1) as pool:
        older = pool.submit(client.post, BASE + '/billing/checkout', headers=headers)
        try:
            assert created.wait(timeout=5)
            clock += 301
            replacement = client.post(BASE + '/billing/checkout', headers=headers)
            assert replacement.status_code == 200 and replacement.json()['url'].endswith('/cs_test_1')
        finally:
            resume.set()
        assert older.result(timeout=5).json() == replacement.json()


def test_concurrent_webhook_cannot_overwrite_a_newer_stripe_read(billing):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 200
    customer = accounts.find_one({'id': account})['billing']['customer_id']
    stripe.subscription(customer, account, 'active')
    read, resume = Event(), Event()

    def pause_read():
        read.set()
        assert resume.wait(timeout=5)

    stripe.after_list = pause_read
    with ThreadPoolExecutor(max_workers=1) as pool:
        older = pool.submit(deliver, client, 'invoice.paid', customer)
        try:
            assert read.wait(timeout=5)
            stripe.subscription(customer, account, 'canceled')
            assert deliver(client, 'customer.subscription.deleted', customer).status_code == 200
        finally:
            resume.set()
        assert older.result(timeout=5).status_code == 200
    assert session_plan(client, headers) == 'free'
