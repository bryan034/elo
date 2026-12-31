from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from starlette.concurrency import run_in_threadpool

from app.clients.stripe_billing import InvalidWebhook
from app.core.auth import current_account
from app.domain.subscriptions import BillingService
from app.schemas.accounts import Done
from app.repositories.billing import PurchaseInterestRepository
from app.schemas.billing import BillingRedirect, BillingView, PurchaseInterest, WeekPurchase

router = APIRouter(prefix='/api/v1/profile/billing', tags=['Premium billing'])
MAX_WEBHOOK_BYTES = 256 * 1024
SIGNED_IN = {401: {'description': 'A verified account session is required.'},
             429: {'description': 'Too many billing requests. Wait before retrying.'},
             503: {'description': 'Stripe billing or account storage is unavailable.'}}
REDIRECT_RESPONSES = {**SIGNED_IN, 409: {'description': 'This account cannot start this billing session.'},
                      413: {'description': 'Billing request exceeds 4 KiB.'}}


def enabled_billing(request: Request) -> BillingService:
    billing = request.app.state.billing
    if billing is None:
        raise HTTPException(503, 'Payments aren’t available right now. Try again in a few minutes.')
    return billing


@router.get('', response_model=BillingView, responses=SIGNED_IN)
def billing_status(request: Request, account: Annotated[dict, Depends(current_account)]):
    billing = request.app.state.billing
    if billing is None:
        return BillingView(enabled=False, account_type=account['account_type'], subscription_state='none', can_manage=False,
                           week_tokens=account['week_tokens'], premium_acc_access=account['premium_acc_access'],
                           week_price=None, subscription=None)
    return billing.status(account)


@router.post('/checkout', response_model=BillingRedirect, responses=REDIRECT_RESPONSES)
def billing_checkout(account: Annotated[dict, Depends(current_account)],
                     billing: Annotated[BillingService, Depends(enabled_billing)]):
    return BillingRedirect(url=billing.checkout(account))


@router.post('/weeks', response_model=BillingRedirect, responses={
    **REDIRECT_RESPONSES, 409: {'description': 'Premium accounts already include every roadmap week.'},
    503: {'description': 'Stripe billing, the extra week price or account storage is unavailable.'},
})
def billing_weeks(purchase: WeekPurchase, account: Annotated[dict, Depends(current_account)],
                  billing: Annotated[BillingService, Depends(enabled_billing)]):
    return BillingRedirect(url=billing.buy_weeks(account, purchase.quantity))


@router.post('/portal', response_model=BillingRedirect, responses=REDIRECT_RESPONSES)
def billing_portal(account: Annotated[dict, Depends(current_account)],
                   billing: Annotated[BillingService, Depends(enabled_billing)]):
    return BillingRedirect(url=billing.portal(account))


CANCELLATION_RESPONSES = {**SIGNED_IN, 409: {'description': 'This account has no active subscription.'},
                          413: {'description': 'Billing request exceeds 4 KiB.'}}


@router.post('/cancel', response_model=BillingView, responses=CANCELLATION_RESPONSES)
def billing_cancel(account: Annotated[dict, Depends(current_account)],
                   billing: Annotated[BillingService, Depends(enabled_billing)]):
    return billing.set_cancellation(account, True)


@router.post('/resume', response_model=BillingView, responses=CANCELLATION_RESPONSES)
def billing_resume(account: Annotated[dict, Depends(current_account)],
                   billing: Annotated[BillingService, Depends(enabled_billing)]):
    return billing.set_cancellation(account, False)


@router.post('/interest', response_model=Done, responses={
    401: {'description': 'A verified account session is required.'},
    413: {'description': 'Billing request exceeds 4 KiB.'},
    429: {'description': 'Too many billing requests. Wait before retrying.'},
    503: {'description': 'Account storage is unavailable.'},
})
def billing_interest(interest: PurchaseInterest, request: Request, account: Annotated[dict, Depends(current_account)]):
    repository = PurchaseInterestRepository(request.app.state.accounts.accounts.database)
    if not repository.record(account['id'], interest.kind, interest.quantity):
        raise HTTPException(401, 'The account is no longer available.')
    return Done(ok=True)


@router.post('/webhook', response_model=Done, responses={
    400: {'description': 'Invalid Stripe signature or webhook event.'},
    413: {'description': 'Stripe webhook exceeds 256 KiB.'},
    503: {'description': 'Stripe billing or account storage is unavailable. Retry delivery.'},
})
async def stripe_webhook(request: Request, billing: Annotated[BillingService, Depends(enabled_billing)],
                         signature: Annotated[str | None, Header(alias='Stripe-Signature')] = None):
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_WEBHOOK_BYTES:
            raise HTTPException(413, 'Stripe webhook exceeds 256 KiB.')
        body.extend(chunk)
    try:
        target = billing.stripe.webhook_target(bytes(body), signature)
    except InvalidWebhook as exc:
        raise HTTPException(400, 'Invalid Stripe signature or webhook event.') from exc
    if target and target.week_checkout:
        await run_in_threadpool(billing.credit_customer_week_checkout, target.customer, target.week_checkout)
    elif target:
        await run_in_threadpool(billing.sync, target.customer)
    return Done(ok=True)
