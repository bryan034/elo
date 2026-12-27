import logging
from datetime import timezone
from time import time
from uuid import uuid4

from fastapi import HTTPException
from pymongo.errors import PyMongoError
from stripe import StripeError

from elo_shared.plans import account_type
from app.core.security import now
from app.clients.stripe_billing import BillingProviderError, StripeBilling, cancellation_scheduled
from app.domain.billing import (
    MAX_PENDING_WEEK_CHECKOUTS, CheckoutAttempt, PendingWeekCheckout, dev_account_type_override,
    effective_account_type, premium_acc_access, trial_active, week_token_balance,
)
from app.repositories.billing import BillingRepository, WeekTokenRepository, with_premium_rules
from app.repositories.billing_cleanup import BillingCleanup, email_digest
from app.schemas.billing import BillingView

logger = logging.getLogger(__name__)

CHECKOUT_RETRY_WINDOW = 5 * 60


class BillingService:
    def __init__(self, repository: BillingRepository, stripe: StripeBilling):
        self.repository = repository
        self.stripe = stripe
        self.cleanup = BillingCleanup(repository.accounts.database)
        self.cleanup.ensure_indexes()

    def account(self, authenticated: dict):
        account = self.repository.by_owner(authenticated['owner'])
        if not account or 'deletion' in account or account['id'] != authenticated['id']:
            raise HTTPException(401, 'You’ve been signed out. Sign in again to continue.')
        billing = account.get('billing') or account.get('billing_customer_pending')
        closing = account.get('billing_closing')
        if ((closing and closing['expires_at'].replace(tzinfo=timezone.utc) > now())
                or (billing and billing.get('livemode') is not self.stripe.settings.livemode)):
            raise HTTPException(503, 'Payments aren’t available right now. Try again in a few minutes.')
        return account

    def ensure_customer(self, account):
        livemode = self.stripe.settings.livemode
        customer = None
        if pending := account.get('billing_customer_pending'):
            customer = self.stripe.find_customer(account['id'], account['email'])
            if pending.get('customer_id') and pending['customer_id'] != customer:
                raise BillingProviderError('Could not confirm the pending customer.')
        if not customer:
            if not self.repository.reserve_customer(account, livemode):
                return
            customer = self.stripe.create_customer(account['id'], account['email'])
        if self.repository.link_customer(account['id'], customer, livemode):
            return
        if not self.repository.remember_customer(account['id'], customer, livemode):
            self.cleanup.schedule(account, livemode, customer)
            self.clean_one(account['id'])

    def clean_one(self, account_id=None):
        job = self.cleanup.claim(self.stripe.settings.livemode, account_id)
        if job is None:
            return False
        if not self.cleanup.ready(job):
            return True
        customer = job.get('customer_id') or self.stripe.search_customer(job['_id'])
        if customer:
            email = self.stripe.cleanup_email(customer, job['_id'])
            if email is not None and email_digest(job['_id'], email) != job['email_digest']:
                raise BillingProviderError('Could not confirm the original billing email.')
            if not self.cleanup.confirm(job, customer):
                return True
            if email is not None:
                self.stripe.delete_customer(customer)
        self.cleanup.complete(job)
        return True

    def retry_cleanup(self, account_id=None):
        for _ in range(1 if account_id else 10):
            try:
                if not self.clean_one(account_id):
                    return
            except (StripeError, BillingProviderError, PyMongoError) as exc:
                logger.warning('Billing cleanup deferred (%s).', type(exc).__name__)
                if isinstance(exc, PyMongoError):
                    return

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

    def status(self, authenticated: dict) -> BillingView:
        account = self.account(authenticated)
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

    def buy_weeks(self, authenticated: dict, quantity: int) -> str:
        price_id = self.stripe.settings.week_price_id
        if not price_id or self.stripe.week_price() is None:
            raise HTTPException(503, 'Extra weeks can’t be bought right now. Try again later.')
        for _ in range(3):
            account = self.account(authenticated)
            if effective_account_type(account, self.stripe.settings.livemode) == 'premium':
                raise HTTPException(409, 'Premium already includes every week — nothing to buy.')
            billing = account.get('billing')
            if not billing:
                self.ensure_customer(account)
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

    def checkout(self, authenticated: dict) -> str:
        for _ in range(5):
            account = self.account(authenticated)
            self.check_premium_access(account)
            billing = account.get('billing')
            if not billing:
                self.ensure_customer(account)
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

    def set_cancellation(self, authenticated: dict, cancel: bool) -> BillingView:
        account = self.account(authenticated)
        billing = account.get('billing')
        active = (self.stripe.active_subscriptions(billing['customer_id'], account['id']) if billing else [])
        if not active:
            raise HTTPException(409, 'You don’t have an active subscription.')
        for subscription in active:
            if cancellation_scheduled(subscription) is not cancel:
                self.stripe.set_cancellation(subscription, cancel)
        return self.status(authenticated)

    def portal(self, authenticated: dict) -> str:
        billing = self.account(authenticated).get('billing')
        if not billing:
            raise HTTPException(409, 'You don’t have a subscription yet.')
        return self.stripe.create_portal(billing['customer_id'])
