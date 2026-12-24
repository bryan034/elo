import logging
from time import time
from uuid import uuid4

from fastapi import HTTPException
from stripe import StripeError

from elo_shared.plans import account_type
from app.core.security import now
from app.clients.stripe_billing import BillingProviderError, StripeBilling, cancellation_scheduled
from app.domain.billing import (
    MAX_PENDING_WEEK_CHECKOUTS, CheckoutAttempt, PendingWeekCheckout, dev_account_type_override,
    effective_account_type, premium_acc_access, trial_active, week_token_balance,
)
from app.repositories.billing import BillingRepository, WeekTokenRepository, with_premium_rules
from app.schemas.billing import BillingView

logger = logging.getLogger(__name__)

CHECKOUT_RETRY_WINDOW = 5 * 60


class BillingService:
    def __init__(self, repository: BillingRepository, stripe: StripeBilling):
        self.repository = repository
        self.stripe = stripe

    def account(self, owner: str):
        account = self.repository.by_owner(owner)
        if not account:
            raise HTTPException(401, 'You’ve been signed out. Sign in again to continue.')
        billing = account.get('billing')
        if billing and billing['livemode'] is not self.stripe.settings.livemode:
            raise HTTPException(503, 'Payments aren’t available right now. Try again in a few minutes.')
        return account

    def sync(self, customer: str):
        livemode = self.stripe.settings.livemode
        account = self.repository.claim_sync(customer, livemode)
        if account is None:
            return None
        state = self.stripe.subscription_state(customer, account['id'])
        updated = self.repository.save_subscription(account, state) or self.repository.by_customer(customer, livemode)
        return with_premium_rules(self.repository.accounts, updated)

    def credit_week_checkout(self, account, checkout: PendingWeekCheckout):
        outcome = self.stripe.week_checkout(checkout, account['billing']['customer_id'], account['id'])
        if outcome.settled:
            self.repository.settle_week_checkout(account['id'], checkout.session_id, outcome.quantity)

    def credit_customer_week_checkout(self, customer: str, session_id: str):
        account = self.repository.by_customer(customer, self.stripe.settings.livemode)
        if account:
            checkout = next((entry for entry in account['billing'].get('week_checkouts', [])
                             if entry['session_id'] == session_id), None)
            if checkout:
                self.credit_week_checkout(account, PendingWeekCheckout(**checkout))

    def reconcile_week_checkouts(self, account):
        for checkout in account.get('billing', {}).get('week_checkouts', []):
            try:
                self.credit_week_checkout(account, PendingWeekCheckout(**checkout))
            except (StripeError, BillingProviderError) as exc:
                logger.warning('Extra week checkout reconcile failed (%s).', type(exc).__name__)

    def status(self, owner: str) -> BillingView:
        account = self.account(owner)
        billing = account.get('billing', {})
        if billing:
            self.reconcile_week_checkouts(account)
            account = self.sync(billing['customer_id'])
            if account is None:
                raise HTTPException(401, 'You’ve been signed out. Sign in again to continue.')
            billing = account['billing']
        account = WeekTokenRepository(self.repository.accounts).grant_monthly(account, self.stripe.settings.livemode)
        subscription = (self.stripe.subscription_summary(billing['customer_id'], account['id'])
                        if billing.get('subscription_state') == 'active' else None)
        return BillingView(enabled=True, account_type=effective_account_type(account, self.stripe.settings.livemode),
                           subscription_state=billing.get('subscription_state', 'none'), can_manage=bool(billing),
                           week_tokens=week_token_balance(account), premium_acc_access=premium_acc_access(account),
                           week_price=self.stripe.week_price(), subscription=subscription)

    def buy_weeks(self, owner: str, quantity: int) -> str:
        price_id = self.stripe.settings.week_price_id
        if not price_id or self.stripe.week_price() is None:
            raise HTTPException(503, 'Extra weeks can’t be bought right now. Try again later.')
        for _ in range(3):
            account = self.account(owner)
            if effective_account_type(account, self.stripe.settings.livemode) == 'premium':
                raise HTTPException(409, 'Premium already includes every week — nothing to buy.')
            billing = account.get('billing')
            if not billing:
                customer = self.stripe.create_customer(account['id'], account['email'])
                self.repository.link_customer(account['id'], customer, self.stripe.settings.livemode)
                continue
            if len(billing.get('week_checkouts', [])) >= MAX_PENDING_WEEK_CHECKOUTS:
                raise HTTPException(503, 'You have an unfinished checkout. Complete it, or try again in about 30 minutes.')
            customer = billing['customer_id']
            checkout, url = self.stripe.create_week_checkout(customer, account['id'], price_id, quantity, uuid4().hex)
            if self.repository.add_week_checkout(account['id'], customer, checkout):
                return url
        raise HTTPException(503, 'Checkout didn’t open. Try again.')

    @staticmethod
    def check_premium_access(account):
        override = dev_account_type_override(account)
        if account_type(account) == 'premium' and override == 'free':
            raise HTTPException(409, 'You already have Premium. Choose Switch to Premium in the development banner to restore access.')
        if account_type(account) == 'premium' or override == 'premium' or account.get('rule_premium') or trial_active(account, now()):
            raise HTTPException(409, 'You already have Premium.')

    def checkout_url(self, account, session_id: str, url: str) -> str:
        if dev_account_type_override(account) == 'free':
            self.repository.release_free_override(account['id'], session_id)
        return url

    def checkout(self, owner: str) -> str:
        for _ in range(5):
            account = self.account(owner)
            self.check_premium_access(account)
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
                raise HTTPException(401, 'You’ve been signed out. Sign in again to continue.')
            if current['billing']['subscription_state'] == 'active' and dev_account_type_override(current) == 'free':
                raise HTTPException(409, 'Your Stripe subscription is active. Choose Switch to Premium in the development banner to restore access.')
            if current['billing']['subscription_state'] != 'none':
                raise HTTPException(409, 'You’re already subscribed. Open Manage billing to see your plan.')
            self.check_premium_access(current)
            if open_url and session_id:
                return self.checkout_url(current, session_id, open_url)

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
                return self.checkout_url(current, session_id, url)
        raise HTTPException(503, 'Checkout didn’t open. Try again.')

    def set_cancellation(self, owner: str, cancel: bool) -> BillingView:
        account = self.account(owner)
        billing = account.get('billing')
        active = (self.stripe.active_subscriptions(billing['customer_id'], account['id']) if billing else [])
        if not active:
            raise HTTPException(409, 'You don’t have an active subscription.')
        for subscription in active:
            if cancellation_scheduled(subscription) is not cancel:
                self.stripe.set_cancellation(subscription, cancel)
        return self.status(owner)

    def portal(self, owner: str) -> str:
        billing = self.account(owner).get('billing')
        if not billing:
            raise HTTPException(409, 'You don’t have a subscription yet.')
        return self.stripe.create_portal(billing['customer_id'])
