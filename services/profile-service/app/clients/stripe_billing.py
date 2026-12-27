from dataclasses import dataclass
from datetime import datetime, timezone
from threading import Lock
from time import monotonic
from urllib.parse import urlsplit
from uuid import UUID

from stripe import InvalidRequestError, RequestsClient, SignatureVerificationError, StripeClient, StripeError

from app.core.billing import StripeSettings
from app.domain.billing import CheckoutAttempt, PendingWeekCheckout, SubscriptionState, WeekCheckout
from app.schemas.billing import SubscriptionSummary, WeekPrice

ACCOUNT_METADATA = 'elo_account_id'
PRICE_METADATA = 'elo_premium_price_id'
PURCHASE_METADATA = 'elo_purchase'
WEEK_PURCHASE = 'roadmap_weeks'
WEEK_PRICE_CACHE_SECONDS = 10 * 60
WEEK_CHECKOUT_EVENTS = {'checkout.session.completed', 'checkout.session.async_payment_succeeded'}
TERMINAL_SUBSCRIPTIONS = {'canceled', 'incomplete_expired'}
WEBHOOK_EVENTS = {
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded',
    'customer.subscription.created',
    'customer.subscription.updated',
    'customer.subscription.deleted',
    'customer.subscription.paused',
    'customer.subscription.resumed',
    'invoice.paid',
    'invoice.payment_failed',
}


@dataclass(frozen=True)
class WebhookTarget:
    customer: str
    week_checkout: str | None = None


class InvalidWebhook(ValueError):
    pass


class BillingProviderError(RuntimeError):
    pass


def hosted_url(url, host: str) -> str:
    if isinstance(url, str):
        try:
            parsed = urlsplit(url)
            if parsed.scheme == 'https' and parsed.netloc == host and parsed.path.startswith('/'):
                return url
        except ValueError:
            pass
    raise BillingProviderError('Payments aren’t available right now. Try again in a few minutes.')


def cancellation_scheduled(subscription) -> bool:
    return bool(getattr(subscription, 'cancel_at_period_end', False) or getattr(subscription, 'cancel_at', None))


def summary(subscription) -> SubscriptionSummary | None:
    item = subscription['items'].data[0].to_dict()
    price = item.get('price') or {}
    amount, currency = price.get('unit_amount'), price.get('currency')
    interval = (price.get('recurring') or {}).get('interval')
    end = getattr(subscription, 'cancel_at', None) or item.get('current_period_end')
    if not (isinstance(amount, int) and isinstance(currency, str) and isinstance(end, int)
            and interval in {'day', 'week', 'month', 'year'}):
        return None
    return SubscriptionSummary(unit_amount=amount * item.get('quantity', 1), currency=currency.lower(),
                               interval=interval, period_end=datetime.fromtimestamp(end, timezone.utc),
                               cancel_at_period_end=cancellation_scheduled(subscription))


class StripeBilling:
    def __init__(self, settings: StripeSettings):
        self.settings = settings
        self.client = StripeClient(settings.secret_key, http_client=RequestsClient(timeout=(3, 6)))
        self.week_price_lock = Lock()
        self.cached_week_price: tuple[float, WeekPrice | None] | None = None

    def week_price(self) -> WeekPrice | None:
        price_id = self.settings.week_price_id
        if not price_id:
            return None
        with self.week_price_lock:
            if self.cached_week_price and monotonic() - self.cached_week_price[0] < WEEK_PRICE_CACHE_SECONDS:
                return self.cached_week_price[1]
            try:
                price = self.client.v1.prices.retrieve(price_id)
            except StripeError:
                return None
            sellable = (price.id == price_id and price.active and price.type == 'one_time'
                        and isinstance(price.unit_amount, int) and price.unit_amount > 0 and isinstance(price.currency, str))
            result = WeekPrice(unit_amount=price.unit_amount, currency=price.currency.lower()) if sellable else None
            self.cached_week_price = (monotonic(), result)
            return result

    def create_customer(self, account_id: str, email: str) -> str:
        customer = self.client.v1.customers.create(
            {'email': email, 'metadata': {ACCOUNT_METADATA: account_id}},
            options={'idempotency_key': f'elo-customer-{account_id}'},
        )
        return customer.id

    def find_customer(self, account_id: str, email: str) -> str | None:
        """Resolve interrupted creation even after Stripe has discarded its idempotency key."""
        customers = self.client.v1.customers.list({'email': email, 'limit': 100})
        match = None
        for customer in customers.auto_paging_iter():
            if customer.metadata.to_dict().get(ACCOUNT_METADATA) != account_id:
                continue
            if customer.livemode is not self.settings.livemode or match is not None:
                raise BillingProviderError('Could not identify a unique billing customer.')
            match = customer.id
        return match

    def search_customer(self, account_id: str) -> str | None:
        matches = self.client.v1.customers.search({
            'query': f"metadata['{ACCOUNT_METADATA}']:'{UUID(account_id)}'", 'limit': 2,
        })
        if matches.has_more or len(matches.data) > 1:
            raise BillingProviderError('Could not identify a unique billing customer.')
        return matches.data[0].id if matches.data else None

    def cleanup_email(self, identifier: str, account_id: str) -> str | None:
        customer = self.client.v1.customers.retrieve(identifier)
        if getattr(customer, 'id', None) != identifier:
            raise BillingProviderError('The customer identifier changed.')
        if getattr(customer, 'deleted', False) is True:
            return None
        details = customer.to_dict()
        metadata = details.get('metadata')
        email = details.get('email')
        if (details.get('livemode') is not self.settings.livemode or not isinstance(metadata, dict)
                or metadata.get(ACCOUNT_METADATA) != account_id or not isinstance(email, str) or not email):
            raise BillingProviderError('Could not confirm billing customer ownership.')
        return email

    def delete_customer(self, customer: str) -> None:
        try:
            self.client.v1.customers.delete(customer)
        except InvalidRequestError as error:
            if error.code != 'resource_missing':
                raise

    def create_checkout(self, customer: str, account_id: str, attempt: CheckoutAttempt) -> tuple[str, str]:
        price = attempt.price_id
        session = self.client.v1.checkout.sessions.create({
            'mode': 'subscription',
            'customer': customer,
            'managed_payments': {'enabled': False},
            'allowed_payment_method_types': ['card'],
            'line_items': [{'price': price, 'quantity': 1}],
            'subscription_data': {'metadata': {ACCOUNT_METADATA: account_id, PRICE_METADATA: price}},
            'success_url': attempt.return_url + '?checkout=complete',
            'cancel_url': attempt.return_url + '?checkout=cancelled',
        }, options={'idempotency_key': f'elo-checkout-{attempt.key}'})
        return session.id, hosted_url(session.url, 'checkout.stripe.com')

    def create_week_checkout(self, customer: str, account_id: str, price_id: str, quantity: int,
                             key: str) -> tuple[PendingWeekCheckout, str]:
        metadata = {ACCOUNT_METADATA: account_id, PURCHASE_METADATA: WEEK_PURCHASE}
        session = self.client.v1.checkout.sessions.create({
            'mode': 'payment',
            'customer': customer,
            'managed_payments': {'enabled': False},
            'allowed_payment_method_types': ['card'],
            'line_items': [{'price': price_id, 'quantity': quantity}],
            'metadata': metadata,
            'payment_intent_data': {'metadata': metadata},
            'success_url': self.settings.app_origin + '/profile?weeks=complete',
            'cancel_url': self.settings.app_origin + '/profile/buy-week',
        }, options={'idempotency_key': f'elo-weeks-{key}'})
        return PendingWeekCheckout(session.id, price_id, quantity), hosted_url(session.url, 'checkout.stripe.com')

    def week_checkout(self, checkout: PendingWeekCheckout, customer: str, account_id: str) -> WeekCheckout:
        session = self.client.v1.checkout.sessions.retrieve(
            checkout.session_id, {'expand': ['line_items', 'payment_intent']}).to_dict()
        if session.get('status') == 'expired':
            return WeekCheckout(settled=True)
        if session.get('status') != 'complete':
            return WeekCheckout(settled=False)
        if session.get('payment_status') != 'paid':
            intent = session.get('payment_intent')
            processing = isinstance(intent, dict) and intent.get('status') == 'processing'
            return WeekCheckout(settled=not processing)
        items = (session.get('line_items') or {}).get('data') or []
        valid = (session.get('id') == checkout.session_id and session.get('mode') == 'payment'
                 and session.get('customer') == customer
                 and (session.get('metadata') or {}).get(ACCOUNT_METADATA) == account_id
                 and (session.get('metadata') or {}).get(PURCHASE_METADATA) == WEEK_PURCHASE
                 and len(items) == 1 and (items[0].get('price') or {}).get('id') == checkout.price_id
                 and items[0].get('quantity') == checkout.quantity)
        return WeekCheckout(settled=True, quantity=checkout.quantity if valid else 0)

    def open_checkout(self, session_id: str) -> str | None:
        session = self.client.v1.checkout.sessions.retrieve(session_id)
        if session.status == 'open':
            return hosted_url(session.url, 'checkout.stripe.com')
        if session.status in {'complete', 'expired'}:
            return None
        raise BillingProviderError('Payments aren’t available right now. Try again in a few minutes.')

    def create_portal(self, customer: str) -> str:
        session = self.client.v1.billing_portal.sessions.create({
            'customer': customer, 'return_url': self.settings.return_url,
        })
        return hosted_url(session.url, 'billing.stripe.com')

    def owned_subscriptions(self, customer: str, account_id: str):
        subscriptions = self.client.v1.subscriptions.list({'customer': customer, 'limit': 100})
        for sub in subscriptions.auto_paging_iter():
            metadata = sub.metadata.to_dict()
            price = metadata.get(PRICE_METADATA)
            if (sub.customer != customer or metadata.get(ACCOUNT_METADATA) != account_id or not price
                    or sub.status in TERMINAL_SUBSCRIPTIONS):
                continue
            yield sub, sub.status == 'active' and any(item.price.id == price for item in sub['items'].data)

    def active_subscriptions(self, customer: str, account_id: str) -> list:
        return [sub for sub, active in self.owned_subscriptions(customer, account_id) if active]

    def subscription_summary(self, customer: str, account_id: str) -> SubscriptionSummary | None:
        active = sorted(self.active_subscriptions(customer, account_id), key=cancellation_scheduled)
        return summary(active[0]) if active else None

    def set_cancellation(self, subscription, cancel: bool) -> None:
        if cancel:
            change = {'cancel_at_period_end': True}
        elif getattr(subscription, 'cancel_at_period_end', False):
            change = {'cancel_at_period_end': False}
        else:
            change = {'cancel_at': ''}
        self.client.v1.subscriptions.update(subscription.id, change)

    def subscription_state(self, customer: str, account_id: str) -> SubscriptionState:
        state: SubscriptionState = 'none'
        for sub, active in self.owned_subscriptions(customer, account_id):
            if active:
                return 'active'
            if sub.status == 'incomplete':
                if state == 'none':
                    state = 'incomplete'
            else:
                state = 'payment_required'
        return state

    def webhook_target(self, body: bytes, signature: str | None) -> WebhookTarget | None:
        try:
            event = self.client.construct_event(body, signature, self.settings.webhook_secret).to_dict()
        except (SignatureVerificationError, ValueError, TypeError, AttributeError) as exc:
            raise InvalidWebhook from exc
        if event.get('livemode') is not self.settings.livemode or event.get('account'):
            return None
        if event.get('type') not in WEBHOOK_EVENTS:
            return None
        data = event.get('data')
        obj = data.get('object') if isinstance(data, dict) else None
        if not isinstance(obj, dict):
            raise InvalidWebhook
        customer = obj.get('customer')
        if not isinstance(customer, str) or not customer.startswith('cus_'):
            return None
        if obj.get('object') == 'checkout.session' and obj.get('mode') == 'payment':
            session = obj.get('id')
            if event['type'] in WEEK_CHECKOUT_EVENTS and isinstance(session, str) and session.startswith('cs_'):
                return WebhookTarget(customer, session)
            return None
        return WebhookTarget(customer)
