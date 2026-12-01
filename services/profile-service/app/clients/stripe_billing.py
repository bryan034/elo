from urllib.parse import urlsplit

from stripe import RequestsClient, SignatureVerificationError, StripeClient

from app.core.billing import StripeSettings
from app.domain.billing import CheckoutAttempt, SubscriptionState

ACCOUNT_METADATA = 'elo_account_id'
PRICE_METADATA = 'elo_premium_price_id'
TERMINAL_SUBSCRIPTIONS = {'canceled', 'incomplete_expired'}
WEBHOOK_EVENTS = {
    'checkout.session.completed',
    'customer.subscription.created',
    'customer.subscription.updated',
    'customer.subscription.deleted',
    'customer.subscription.paused',
    'customer.subscription.resumed',
    'invoice.paid',
    'invoice.payment_failed',
}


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
    raise BillingProviderError('Invalid Stripe-hosted URL.')


class StripeBilling:
    def __init__(self, settings: StripeSettings):
        self.settings = settings
        self.client = StripeClient(settings.secret_key, http_client=RequestsClient(timeout=(3, 6)))

    def create_customer(self, account_id: str, email: str) -> str:
        customer = self.client.v1.customers.create(
            {'email': email, 'metadata': {ACCOUNT_METADATA: account_id}},
            options={'idempotency_key': f'elo-customer-{account_id}'},
        )
        return customer.id

    def create_checkout(self, customer: str, account_id: str, attempt: CheckoutAttempt) -> tuple[str, str]:
        price = attempt.price_id
        session = self.client.v1.checkout.sessions.create({
            'mode': 'subscription',
            'customer': customer,
            'allowed_payment_method_types': ['card'],
            'line_items': [{'price': price, 'quantity': 1}],
            'subscription_data': {'metadata': {ACCOUNT_METADATA: account_id, PRICE_METADATA: price}},
            'success_url': attempt.return_url + '?checkout=complete',
            'cancel_url': attempt.return_url + '?checkout=cancelled',
        }, options={'idempotency_key': f'elo-checkout-{attempt.key}'})
        return session.id, hosted_url(session.url, 'checkout.stripe.com')

    def open_checkout(self, session_id: str) -> str | None:
        session = self.client.v1.checkout.sessions.retrieve(session_id)
        if session.status == 'open':
            return hosted_url(session.url, 'checkout.stripe.com')
        if session.status in {'complete', 'expired'}:
            return None
        raise BillingProviderError('Unknown Stripe Checkout status.')

    def create_portal(self, customer: str) -> str:
        session = self.client.v1.billing_portal.sessions.create({
            'customer': customer, 'return_url': self.settings.return_url,
        })
        return hosted_url(session.url, 'billing.stripe.com')

    def subscription_state(self, customer: str, account_id: str) -> SubscriptionState:
        subscriptions = self.client.v1.subscriptions.list({'customer': customer, 'limit': 100})
        state: SubscriptionState = 'none'
        for sub in subscriptions.auto_paging_iter():
            metadata = sub.metadata.to_dict()
            price = metadata.get(PRICE_METADATA)
            if (sub.customer != customer or metadata.get(ACCOUNT_METADATA) != account_id or not price
                    or sub.status in TERMINAL_SUBSCRIPTIONS):
                continue
            if sub.status == 'active' and any(item.price.id == price for item in sub['items'].data):
                return 'active'
            if sub.status == 'incomplete':
                if state == 'none':
                    state = 'incomplete'
            else:
                state = 'payment_required'
        return state

    def webhook_customer(self, body: bytes, signature: str | None) -> str | None:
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
        if isinstance(customer, str) and customer.startswith('cus_'):
            return customer
        return None
