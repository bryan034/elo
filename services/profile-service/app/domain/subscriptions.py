from time import time
from uuid import uuid4

from fastapi import HTTPException

from elo_shared.plans import account_type
from app.clients.stripe_billing import StripeBilling
from app.domain.billing import CheckoutAttempt, effective_account_type
from app.repositories.billing import BillingRepository
from app.schemas.billing import BillingView

CHECKOUT_RETRY_WINDOW = 5 * 60


class BillingService:
    def __init__(self, repository: BillingRepository, stripe: StripeBilling):
        self.repository = repository
        self.stripe = stripe

    def account(self, owner: str):
        account = self.repository.by_owner(owner)
        if not account:
            raise HTTPException(401, 'Your account is unavailable. Sign in again.')
        billing = account.get('billing')
        if billing and billing['livemode'] is not self.stripe.settings.livemode:
            raise HTTPException(503, 'Stripe billing is unavailable for this account.')
        return account

    def sync(self, customer: str):
        for _ in range(4):
            account = self.repository.by_customer(customer, self.stripe.settings.livemode)
            if account is None:
                return None
            state = self.stripe.subscription_state(customer, account['id'])
            updated = self.repository.save_subscription(account, state)
            if updated is not None:
                return updated
        raise HTTPException(503, 'Billing status changed during the request. Try again.')

    def status(self, owner: str) -> BillingView:
        account = self.account(owner)
        billing = account.get('billing', {})
        if billing:
            account = self.sync(billing['customer_id'])
            if account is None:
                raise HTTPException(401, 'Your account is unavailable. Sign in again.')
            billing = account['billing']
        return BillingView(enabled=True, account_type=effective_account_type(account, self.stripe.settings.livemode),
                           subscription_state=billing.get('subscription_state', 'none'), can_manage=bool(billing))

    def checkout(self, owner: str) -> str:
        for _ in range(5):
            account = self.account(owner)
            if account_type(account) == 'premium':
                raise HTTPException(409, 'Your account already has Premium access.')
            billing = account.get('billing')
            if not billing:
                customer = self.stripe.create_customer(account['id'], account['email'])
                self.repository.link_customer(account['id'], customer, self.stripe.settings.livemode)
                continue

            customer = billing['customer_id']
            stored = billing.get('checkout')
            prior = CheckoutAttempt(**stored) if stored else None
            session_id = prior.session_id if prior else None
            open_url = self.stripe.open_checkout(session_id) if session_id else None
            current = self.sync(customer)
            if current is None:
                raise HTTPException(401, 'Your account is unavailable. Sign in again.')
            if current['billing']['subscription_state'] != 'none':
                raise HTTPException(409, 'You already have a Stripe subscription. Open Manage billing to review it.')
            if account_type(current) == 'premium':
                raise HTTPException(409, 'Your account already has Premium access.')
            if open_url:
                return open_url

            now = int(time())
            if prior and not session_id and now - prior.started_at < CHECKOUT_RETRY_WINDOW:
                attempt = prior
            else:
                attempt = CheckoutAttempt(key=uuid4().hex, started_at=now, price_id=self.stripe.settings.price_id,
                                          return_url=self.stripe.settings.return_url)
                if not self.repository.reserve_checkout(account['id'], prior, attempt):
                    continue
            session_id, url = self.stripe.create_checkout(customer, account['id'], attempt)
            if self.repository.save_checkout(account['id'], attempt.key, session_id):
                return url
        raise HTTPException(503, 'Checkout changed during the request. Try again.')

    def portal(self, owner: str) -> str:
        billing = self.account(owner).get('billing')
        if not billing:
            raise HTTPException(409, 'This account does not have Stripe billing yet.')
        return self.stripe.create_portal(billing['customer_id'])
