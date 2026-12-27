from datetime import timedelta, timezone
from typing import Annotated
from uuid import uuid4
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials
from pymongo.errors import PyMongoError
from app.clients.account_purge import PurgeFailed, purge_account
from app.core.auth import bearer, current_account
from app.core.browser_session import clear_browser_session
from app.core.security import now
from app.domain.subscriptions import CHECKOUT_RETRY_WINDOW
from app.repositories.account_deletion import AccountDeletionRepository
from app.schemas.account_deletion import AccountDeletion, DeletionFeedback, DeletionReceipt
from app.schemas.accounts import Done

router = APIRouter(prefix='/api/v1/profile', tags=['Account deletion'])
INCOMPLETE = ('We couldn’t finish deleting your account. Some of your information may already be removed. '
              'Try again to delete the rest.')
BILLING_UNAVAILABLE = 'We couldn’t close your billing account, so nothing was deleted. Try again later.'


def deletions(request: Request) -> AccountDeletionRepository:
    return AccountDeletionRepository(request.app.state.accounts.accounts.database)


def close_billing(request: Request, account: dict):
    """Delete the Stripe customer, which cancels any subscription; never delete an account that could still be charged."""
    billing = account.get('billing') or {}
    pending = account.get('billing_customer_pending')
    customer = billing.get('customer_id')
    if not customer and not pending:
        return
    service = request.app.state.billing
    if service is None or service.stripe.settings.livemode is not (billing or pending).get('livemode'):
        raise HTTPException(503, BILLING_UNAVAILABLE)
    if not customer:
        customer = service.stripe.find_customer(account['id'], account['email'])
        known = pending.get('customer_id')
        if known and customer != known:
            if not customer and service.stripe.cleanup_email(known, account['id']) is None:
                return
            raise HTTPException(503, BILLING_UNAVAILABLE)
        if not customer:
            if now() - pending['started_at'].replace(tzinfo=timezone.utc) < timedelta(seconds=CHECKOUT_RETRY_WINDOW):
                raise HTTPException(503, BILLING_UNAVAILABLE)
            return
        if not service.repository.link_customer(account['id'], customer, pending['livemode'],
                                                closing=account['billing_closing']['claim']):
            raise HTTPException(503, BILLING_UNAVAILABLE)
    service.stripe.delete_customer(customer)


@router.delete('/account', response_model=DeletionReceipt, responses={
    401: {'description': 'A verified account session is required.'},
    503: {'description': 'Deletion did not finish. Repeat the request to complete it.'},
})
def delete_account(command: AccountDeletion, request: Request, response: Response,
                   credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
                   repository: Annotated[AccountDeletionRepository, Depends(deletions)]):
    try:
        token = finish_deletion(request, credentials, repository)
    except (PurgeFailed, PyMongoError):
        raise HTTPException(503, INCOMPLETE) from None
    clear_browser_session(request, response, credentials)
    return DeletionReceipt(feedback_token=token)


def finish_deletion(request: Request, credentials: HTTPAuthorizationCredentials | None,
                    repository: AccountDeletionRepository) -> str:
    try:
        account = current_account(request, credentials)
    except HTTPException as error:
        if error.status_code != 401 or credentials is None:
            raise
        token = repository.resume(credentials.credentials)
        if token is None:
            raise
        return token
    repository.revoke_other_sessions(account['id'], credentials.credentials)
    claim = uuid4().hex
    try:
        locked = repository.lock_billing(account['id'], claim)
        if locked is None:
            raise HTTPException(503, INCOMPLETE)
        close_billing(request, locked)
        purge_account('Bearer ' + credentials.credentials)
        repository.begin_cleanup(account, credentials.credentials, claim)
    finally:
        repository.unlock_billing(account['id'], claim)
    token = repository.resume(credentials.credentials)
    if token is None:
        raise HTTPException(503, INCOMPLETE)
    if locked.get('billing_customer_pending'):
        request.app.state.billing.retry_cleanup(account['id'])
    return token


@router.post('/account-feedback', response_model=Done, responses={
    409: {'description': 'The feedback token was already used or has expired.'},
})
def account_feedback(command: DeletionFeedback,
                     repository: Annotated[AccountDeletionRepository, Depends(deletions)]):
    if not repository.save_feedback(command.feedback_token, command.feedback):
        raise HTTPException(409, 'Feedback for this account can no longer be sent.')
    return Done(ok=True)
