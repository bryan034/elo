import hmac
import json
import os
from concurrent.futures import ThreadPoolExecutor
from io import StringIO
from datetime import date, datetime, timezone
from threading import Barrier, Event, Lock
from time import time
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pymongo import MongoClient
from stripe import APIConnectionError, HTTPClient, StripeClient

from app import premium_trial
from app.clients.stripe_billing import StripeBilling
from app.core.billing import stripe_settings
from app.domain.billing import extended_access
from app.domain.legal import PRIVACY_VERSION, TERMS_VERSION
from app.main import create_app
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
            if path == '/v1/customers':
                assert method == 'post' and key
                result = self.customers.setdefault(key, {'id': f'cus_test{len(self.customers)}', 'object': 'customer'})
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
        assert response.json() == {'enabled': False, 'account_type': 'premium', 'subscription_state': 'none', 'can_manage': False,
                                   'week_tokens': 0, 'premium_acc_access': None,
                                   'week_price': None, 'subscription': None}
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


def test_resume_clears_a_dated_cancellation_made_in_the_portal(billing):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 200
    customer = accounts.find_one({'id': account})['billing']['customer_id']
    stripe.subscription(customer, account, 'active')
    stripe.subscriptions[customer][0]['cancel_at'] = PERIOD_END
    assert client.get(BASE + '/billing', headers=headers).json()['subscription']['cancel_at_period_end'] is True
    assert client.post(BASE + '/billing/resume', headers=headers).json()['subscription']['cancel_at_period_end'] is False
    assert stripe.subscriptions[customer][0]['cancel_at'] is None


def test_development_free_override_keeps_manual_premium_out_of_checkout(billing):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    accounts.update_one({'id': account}, {'$set': {'account_type': 'premium'}})
    assert client.put(BASE + '/dev/account-type', headers=headers, json={'account_type': 'free'}).status_code == 200
    blocked = client.post(BASE + '/billing/checkout', headers=headers)
    assert blocked.status_code == 409
    assert 'Switch to Premium' in blocked.json()['detail']
    assert session_plan(client, headers) == 'free'
    assert not stripe.requests


@pytest.mark.parametrize('resume', [False, True])
def test_upgrade_after_switching_back_to_free_follows_stripe(billing, resume):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    if resume:
        assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 200
    for plan in ('premium', 'free'):
        assert client.put(BASE + '/dev/account-type', headers=headers, json={'account_type': plan}).status_code == 200
        assert session_plan(client, headers) == plan

    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 200
    assert len(stripe.checkouts) == 1
    assert session_plan(client, headers) == 'free'
    customer = accounts.find_one({'id': account})['billing']['customer_id']
    stripe.subscription(customer, account, 'active')
    assert client.get(BASE + '/billing', headers=headers).json()['account_type'] == 'premium'
    assert session_plan(client, headers) == 'premium'


def test_development_plan_switch_takes_precedence_over_stripe(billing):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 200
    customer = accounts.find_one({'id': account})['billing']['customer_id']
    stripe.subscription(customer, account, 'active')
    assert deliver(client, 'invoice.paid', customer).status_code == 200
    assert session_plan(client, headers) == 'premium'

    switched = client.put(BASE + '/dev/account-type', headers=headers, json={'account_type': 'free'})
    assert switched.status_code == 200
    assert deliver(client, 'invoice.paid', customer).status_code == 200
    assert session_plan(client, headers) == 'free'
    status = client.get(BASE + '/billing', headers=headers).json()
    assert (status['account_type'], status['subscription_state']) == ('free', 'active')
    blocked = client.post(BASE + '/billing/checkout', headers=headers)
    assert blocked.status_code == 409
    assert 'Switch to Premium' in blocked.json()['detail']
    assert len(stripe.checkouts) == 1
    assert session_plan(client, headers) == 'free'

    stripe.subscription(customer, account, 'canceled')
    switched = client.put(BASE + '/dev/account-type', headers=headers, json={'account_type': 'premium'})
    assert switched.status_code == 200
    assert deliver(client, 'customer.subscription.deleted', customer).status_code == 200
    assert session_plan(client, headers) == 'premium'
    status = client.get(BASE + '/billing', headers=headers).json()
    assert (status['account_type'], status['subscription_state']) == ('premium', 'none')
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 409
    assert accounts.find_one({'id': account})['account_type'] == 'free'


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


def test_week_settings_are_optional_and_must_be_a_price_id(monkeypatch):
    for name, value in SETTINGS.items():
        monkeypatch.setenv(name, value)
    assert stripe_settings('development').week_price_id == WEEK_PRICE
    monkeypatch.setenv('STRIPE_WEEK_PRICE_ID', ' ')
    assert stripe_settings('development').week_price_id is None
    monkeypatch.setenv('STRIPE_WEEK_PRICE_ID', 'prod_week')
    with pytest.raises(RuntimeError, match='STRIPE_WEEK_PRICE_ID'):
        stripe_settings('development')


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


def test_full_checkout_queue_preserves_existing_payable_sessions(billing):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    first = week_session(stripe, buy_weeks(client, headers, 3))
    for _ in range(19):
        buy_weeks(client, headers, 1)
    response = client.post(BASE + '/billing/weeks', headers=headers, json={'quantity': 1})
    assert response.status_code == 503 and len(stripe.checkouts) == 20
    first.update(status='complete', payment_status='paid')
    assert deliver_week(client, first).status_code == 200
    assert week_tokens(client, headers) == 3
    buy_weeks(client, headers, 1)
    assert len(accounts.find_one({'id': account})['billing']['week_checkouts']) == 20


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


@pytest.mark.parametrize('price', [None, {'active': False}, {'type': 'recurring'}, 'outage'])
def test_unavailable_week_price_hides_the_price_and_refuses_checkout(billing, monkeypatch, price):
    client, stripe, _, mail = billing
    headers, _ = register(client, mail)
    if price is None:
        monkeypatch.delenv('STRIPE_WEEK_PRICE_ID')
    elif price == 'outage':
        stripe.unavailable.add('/v1/prices/')
    else:
        stripe.prices[WEEK_PRICE].update(price)
    with TestClient(create_app(mailer=mail)) as configured:
        view = configured.get(BASE + '/billing', headers=headers)
        assert view.status_code == 200 and view.json()['week_price'] is None and view.json()['week_tokens'] == 0
        assert configured.post(BASE + '/billing/weeks', headers=headers, json={'quantity': 1}).status_code == 503
    assert stripe.checkouts == {}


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


def test_reconcile_credits_a_paid_checkout_without_a_webhook(billing):
    client, stripe, _, mail = billing
    headers, _ = register(client, mail)
    session = week_session(stripe, buy_weeks(client, headers, 2))
    session.update(status='complete', payment_status='paid')
    assert client.get(BASE + '/billing', headers=headers).json()['week_tokens'] == 2
    assert client.get(BASE + '/billing', headers=headers).json()['week_tokens'] == 2


def test_a_paid_checkout_uses_the_price_it_was_created_with(billing, monkeypatch):
    client, stripe, _, mail = billing
    headers, _ = register(client, mail)
    session = week_session(stripe, buy_weeks(client, headers, 2))
    session.update(status='complete', payment_status='paid')
    monkeypatch.setenv('STRIPE_WEEK_PRICE_ID', 'price_replacement')
    with TestClient(create_app(mailer=mail)) as configured:
        assert deliver_week(configured, session).status_code == 200
        assert week_tokens(configured, headers) == 2


@pytest.mark.parametrize('change', [
    {'status': 'expired'},
    {'status': 'complete', 'payment_status': 'unpaid'},
    {'status': 'complete', 'payment_status': 'paid', 'customer': 'cus_other'},
    {'status': 'complete', 'payment_status': 'paid', 'metadata': {'elo_account_id': 'other'}},
    {'status': 'complete', 'payment_status': 'paid', 'mode': 'subscription'},
    {'status': 'complete', 'payment_status': 'paid', 'line_items': {'object': 'list', 'url': '/v1/line_items',
        'has_more': False, 'data': [{'object': 'item', 'price': {'id': PRICE, 'object': 'price'}, 'quantity': 1}]}},
])
def test_unpaid_or_mismatched_week_checkouts_are_dropped_without_credit(billing, change):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    session = week_session(stripe, buy_weeks(client, headers, 2))
    customer = session['customer']
    session.update(change)
    assert deliver(client, 'checkout.session.completed', customer, object='checkout.session', id=session['id'],
                   mode='payment').status_code == 200
    assert accounts.find_one({'id': account})['billing']['week_checkouts'] == []
    assert client.get(BASE + '/billing', headers=headers).json()['week_tokens'] == 0


def test_processing_week_payment_stays_pending(billing):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    session = week_session(stripe, buy_weeks(client, headers, 2))
    session.update(status='complete', payment_intent={'id': 'pi_synthetic', 'object': 'payment_intent',
                                                      'status': 'processing'})
    assert client.get(BASE + '/billing', headers=headers).json()['week_tokens'] == 0
    assert accounts.find_one({'id': account})['billing']['week_checkouts'][0]['session_id'] == session['id']
    session.update(payment_status='paid')
    assert deliver_week(client, session, 'checkout.session.async_payment_succeeded').status_code == 200
    assert week_tokens(client, headers) == 2


def test_week_webhooks_ignore_unknown_sessions_and_other_modes(billing):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    session = week_session(stripe, buy_weeks(client, headers, 2))
    session.update(status='complete', payment_status='paid')
    other = {**session, 'id': 'cs_unrequested'}
    stripe.checkouts['unrequested'] = other
    assert deliver_week(client, other).status_code == 200
    assert deliver_week(client, session, 'checkout.session.expired').status_code == 200
    assert deliver(client, 'checkout.session.completed', session['customer'], object='checkout.session',
                   id=session['id'], mode='payment', livemode=True).status_code == 200
    assert accounts.find_one({'id': account}).get('week_tokens') is None
    assert deliver_week(client, session).status_code == 200
    assert week_tokens(client, headers) == 2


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


def test_premium_accounts_get_no_monthly_week_token(billing, monkeypatch):
    client, _, accounts, mail = billing
    headers, account = register(client, mail)
    created(accounts, account, 2026, 1, 15)
    accounts.update_one({'id': account}, {'$set': {'account_type': 'premium'}})
    clock(monkeypatch, 2026, 3, 2)
    assert access(client, headers) == (0, None)
    accounts.update_one({'id': account}, {'$set': {'account_type': 'free'}})
    assert access(client, headers) == (1, None)


def test_billing_status_grants_the_month_when_a_subscription_has_just_ended(billing, monkeypatch):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    created(accounts, account, 2026, 1, 15)
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 200
    customer = accounts.find_one({'id': account})['billing']['customer_id']
    stripe.subscription(customer, account, 'active')
    assert deliver(client, 'invoice.paid', customer).status_code == 200
    accounts.update_one({'id': account}, {'$unset': {'week_tokens': ''}})
    clock(monkeypatch, 2026, 3, 2)
    stripe.subscription(customer, account, 'canceled')
    assert client.get(BASE + '/billing', headers=headers).json()['week_tokens'] == 1


def test_spending_extends_access_from_the_later_of_today_and_its_end(billing, monkeypatch):
    client, _, accounts, mail = billing
    headers, account = register(client, mail)
    accounts.update_one({'id': account}, {'$set': {'week_tokens.balance': 3, 'premium_acc_access': '2026-02-01'}})
    clock(monkeypatch, 2026, 3, 9, 16)
    created(accounts, account, 2026, 3, 1)
    assert spend(client, headers, 'lapsed').json() == {'spent': True, 'week_tokens': 2,
                                                       'premium_acc_access': '2026-03-17'}
    assert spend(client, headers, 'ahead').json() == {'spent': True, 'week_tokens': 1,
                                                      'premium_acc_access': '2026-03-24'}
    assert spend(client, headers, 'lapsed').json() == {'spent': True, 'week_tokens': 1,
                                                       'premium_acc_access': '2026-03-24'}
    assert access(client, headers) == (1, '2026-03-24')


def test_a_spend_for_a_window_starting_later_covers_seven_days_from_that_start(billing, monkeypatch):
    client, _, accounts, mail = billing
    headers, account = register(client, mail)
    accounts.update_one({'id': account}, {'$set': {'week_tokens.balance': 3, 'premium_acc_access': '2026-03-11'}})
    clock(monkeypatch, 2026, 3, 9, 16)
    created(accounts, account, 2026, 3, 1)
    starting = lambda key, day: client.post('/internal/v1/profile/week-tokens/spend', headers=headers,
                                            json={'key': key, 'starts_on': day})
    assert starting('early', '2026-03-13').json() == {'spent': True, 'week_tokens': 2, 'premium_acc_access': '2026-03-20'}
    assert starting('early', '2026-03-13').json()['premium_acc_access'] == '2026-03-20'
    assert starting('covered', '2026-03-15').json()['premium_acc_access'] == '2026-03-27'
    assert starting('past', '2026-03-01').json()['premium_acc_access'] == '2026-04-03'
    assert starting('far', '2026-04-11').status_code == 422
    assert access(client, headers) == (0, '2026-04-03')


def test_concurrent_spends_keep_every_extension(billing, monkeypatch):
    client, _, accounts, mail = billing
    headers, account = register(client, mail)
    created(accounts, account, 2026, 3, 1)
    accounts.update_one({'id': account}, {'$set': {'week_tokens.balance': 4}})
    clock(monkeypatch, 2026, 3, 10)
    all_read = Barrier(4, timeout=5)

    def read_together(current, today):
        if current is None:
            all_read.wait()
        return extended_access(current, today)

    monkeypatch.setattr('app.repositories.billing.extended_access', read_together)
    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(lambda n: spend(client, headers, f'k{n}'), range(4)))
    assert sorted(response.json()['premium_acc_access'] for response in responses) == [
        '2026-03-17', '2026-03-24', '2026-03-31', '2026-04-07']
    assert access(client, headers) == (0, '2026-04-07')


def test_replaying_a_spend_recorded_without_an_access_date_grants_no_access(billing, monkeypatch):
    client, _, accounts, mail = billing
    headers, account = register(client, mail)
    accounts.update_one({'id': account}, {'$set': {'week_tokens': {'balance': 1, 'receipts': ['old']}}})
    clock(monkeypatch, 2026, 3, 10)
    created(accounts, account, 2026, 3, 1)
    assert spend(client, headers, 'old').json() == {'spent': True, 'week_tokens': 1, 'premium_acc_access': '2026-03-10'}
    assert access(client, headers) == (1, None)


def test_trial_expires_at_singapore_midnight_without_creating_a_subscription(billing, monkeypatch):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    other, _ = register(client, mail)
    created(accounts, account, 2026, 1, 15)
    trials = TrialRepository(accounts)
    clock(monkeypatch, 2026, 3, 2, 15, 59)
    through = date(2026, 3, 2)
    assert trials.grant(account, through)
    assert session_plan(client, headers) == 'premium'
    assert session_plan(client, other) == 'free'
    view = client.get(BASE + '/billing', headers=headers).json()
    assert view['account_type'] == 'premium' and view['subscription_state'] == 'none'
    assert view['week_tokens'] == 0 and view['premium_acc_access'] is None
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 409
    assert client.post(BASE + '/billing/weeks', headers=headers, json={'quantity': 1}).status_code == 409
    assert not stripe.customers and not stripe.checkouts
    clock(monkeypatch, 2026, 3, 2, 16)
    assert session_plan(client, headers) == 'free'
    assert access(client, headers) == (1, None)
    with pytest.raises(ValueError):
        trials.grant(account, through)
    assert client.post(BASE + '/billing/checkout', headers=headers).status_code == 200
    assert not trials.grant(account, date(2026, 3, 5))


def test_operator_looks_up_verified_accounts_and_revokes_only_matching_trial(billing, monkeypatch):
    client, _, accounts, mail = billing
    headers, account = register(client, mail)
    trials = TrialRepository(accounts)
    clock(monkeypatch, 2026, 3, 2)
    email = accounts.find_one({'id': account})['email']
    through = date(2026, 3, 5)
    accounts.update_one({'id': account}, {'$set': {'email_verified': False}})
    assert not list(trials.lookup(email)) and not trials.grant(account, through)
    accounts.update_one({'id': account}, {'$set': {'email_verified': True}})
    assert list(trials.lookup(email)) == [{'id': account, 'provider': 'email'}]
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(lambda _: trials.grant(account, through), range(2))) == [False, True]
    BillingRepository(accounts).link_customer(account, 'cus_racing', False)
    assert 'billing' not in accounts.find_one({'id': account})
    assert not trials.revoke(account, date(2026, 3, 4))
    assert session_plan(client, headers) == 'premium'
    assert trials.revoke(account, through)
    assert session_plan(client, headers) == 'free'
    accounts.update_one({'id': account}, {'$set': {'account_type': 'premium'}})
    assert not trials.grant(account, through)


def test_trial_cli_with_payments_disabled(billing, monkeypatch, capsys):
    client, _, accounts, mail = billing
    headers, account = register(client, mail)
    email = accounts.find_one({'id': account})['email']
    monkeypatch.setattr(premium_trial, 'getpass', lambda _: email)
    clock(monkeypatch, 2026, 3, 2)
    for name in SETTINGS:
        monkeypatch.delenv(name)

    def run(*args):
        monkeypatch.setattr('sys.argv', ['premium_trial', *args])
        premium_trial.main()
        output = capsys.readouterr().out
        assert email not in output
        return output

    with TestClient(create_app(mailer=mail)) as disabled:
        assert account in run('lookup')
        run('grant', account, '--through', '2026-03-15')
        assert 'trial through 2026-03-15' in run('lookup')
        view = disabled.get(BASE + '/billing', headers=headers).json()
        assert view['enabled'] is False and view['account_type'] == 'premium'
        run('revoke', account, '--through', '2026-03-15')
        assert session_plan(disabled, headers) == 'free'


def test_payments_flag_turns_stripe_off_and_records_purchase_clicks(billing, monkeypatch):
    client, stripe, accounts, mail = billing
    headers, account = register(client, mail)
    monkeypatch.setenv('STRIPE_PAYMENTS_ENABLED', 'false')
    with TestClient(create_app(mailer=mail)) as waitlist:
        assert waitlist.get(BASE + '/auth-config').json()['payments_enabled'] is False
        assert waitlist.get(BASE + '/billing', headers=headers).json()['enabled'] is False
        assert waitlist.post(BASE + '/billing/checkout', headers=headers).status_code == 503
        assert waitlist.post(BASE + '/billing/weeks', headers=headers, json={'quantity': 1}).status_code == 503
        assert waitlist.post(BASE + '/billing/interest', json={'kind': 'premium_waitlist'}).status_code == 401
        assert waitlist.post(BASE + '/billing/interest', headers=headers, json={'kind': 'other'}).status_code == 422
        for body in ({'kind': 'week_tokens', 'quantity': 3}, {'kind': 'premium_waitlist'}):
            assert waitlist.post(BASE + '/billing/interest', headers=headers, json=body).json() == {'ok': True}
    clicks = list(accounts.database.purchase_interest.find({}, {'_id': 0, 'created_at': 0}))
    assert clicks == [{'account_id': account, 'kind': 'week_tokens', 'quantity': 3},
                      {'account_id': account, 'kind': 'premium_waitlist', 'quantity': None}]
    assert stripe.requests == []


def test_invited_email_gets_open_ended_premium_and_one_welcome_after_sign_up(billing, monkeypatch):
    client, _, accounts, mail = billing
    invites = PremiumInviteRepository(accounts)
    clock(monkeypatch, 2026, 3, 2)
    email = 'invited@example.test'
    invites.add([email], 'uat')
    assert list(invites.listing()) == [(email, 'uat', False)]
    headers, account = register(client, mail)
    assert session_plan(client, headers) == 'free'
    accounts.update_one({'id': account}, {'$set': {'email': email}})

    session = client.get(BASE + '/auth/session', headers=headers).json()
    assert session['account_type'] == 'premium' and session['premium_welcome'] == 'uat'
    assert list(invites.listing()) == [(email, 'uat', True)]
    clock(monkeypatch, 2030, 1, 1)
    assert client.post(BASE + '/premium-welcome/seen', headers=headers).json() == {'ok': True}
    session = client.get(BASE + '/auth/session', headers=headers).json()
    assert session['account_type'] == 'premium' and session['premium_welcome'] is None

    assert invites.remove([email]) == 1
    session = client.get(BASE + '/auth/session', headers=headers).json()
    assert session['account_type'] == 'free' and session['premium_welcome'] is None
    assert not list(invites.listing())


def test_invite_waits_while_a_stripe_subscription_is_live(billing):
    client, _, accounts, mail = billing
    headers, account = register(client, mail)
    accounts.update_one({'id': account}, {'$set': {'billing.subscription_state': 'incomplete'}})
    PremiumInviteRepository(accounts).add([accounts.find_one({'id': account})['email']], 'thanks')
    assert session_plan(client, headers) == 'free'
    assert 'premium_welcome' not in accounts.find_one({'id': account})


def test_invite_cli_reads_emails_from_stdin(billing, monkeypatch, capsys):
    client, _, accounts, mail = billing
    headers, _ = register(client, mail)

    def run(action, lines='', *flags):
        monkeypatch.setattr('sys.argv', ['premium_trial', action, *flags])
        monkeypatch.setattr('sys.stdin', StringIO(lines))
        premium_trial.main()
        return capsys.readouterr().out

    for name in SETTINGS:
        monkeypatch.delenv(name)
    with pytest.raises(SystemExit):
        run('invite', 'first@example.test\nnot-an-email\n')
    capsys.readouterr()
    assert run('invited') == ''
    assert 'Invited 2 email(s)' in run('invite', 'First@example.test\n\nsecond@example.test\nfirst@example.test\n')
    assert run('invited').splitlines() == ['first@example.test thanks not signed in yet', 'second@example.test thanks not signed in yet']
    run('invite', 'second@example.test\n', '--uat')
    assert run('invited').splitlines()[1] == 'second@example.test uat not signed in yet'
    assert 'Removed 2 invite(s) and ended Premium on 0' in run('uninvite', 'first@example.test\nsecond@example.test\n')
