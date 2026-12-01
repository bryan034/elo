from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from starlette.concurrency import run_in_threadpool

from app.clients.stripe_billing import InvalidWebhook
from app.core.auth import current_account, current_owner
from app.domain.subscriptions import BillingService
from app.schemas.accounts import Done
from app.schemas.billing import BillingRedirect, BillingView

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
        raise HTTPException(503, 'Stripe billing is unavailable.')
    return billing


@router.get('', response_model=BillingView, responses=SIGNED_IN)
def billing_status(request: Request, account: Annotated[dict, Depends(current_account)]):
    billing = request.app.state.billing
    if billing is None:
        return BillingView(enabled=False, account_type=account['account_type'], subscription_state='none', can_manage=False)
    return billing.status(account['owner'])


@router.post('/checkout', response_model=BillingRedirect, responses=REDIRECT_RESPONSES)
def billing_checkout(owner: Annotated[str, Depends(current_owner)],
                     billing: Annotated[BillingService, Depends(enabled_billing)]):
    return BillingRedirect(url=billing.checkout(owner))


@router.post('/portal', response_model=BillingRedirect, responses=REDIRECT_RESPONSES)
def billing_portal(owner: Annotated[str, Depends(current_owner)],
                   billing: Annotated[BillingService, Depends(enabled_billing)]):
    return BillingRedirect(url=billing.portal(owner))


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
        customer = billing.stripe.webhook_customer(bytes(body), signature)
    except InvalidWebhook as exc:
        raise HTTPException(400, 'Invalid Stripe signature or webhook event.') from exc
    if customer:
        await run_in_threadpool(billing.sync, customer)
    return Done(ok=True)
