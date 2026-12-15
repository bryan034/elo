from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials
from app.clients.account_purge import PurgeFailed, purge_account
from app.core.auth import bearer, current_account
from app.core.browser_session import clear_browser_session
from app.repositories.account_deletion import AccountDeletionRepository
from app.schemas.account_deletion import AccountDeletion, DeletionFeedback, DeletionReceipt
from app.schemas.accounts import Done

router = APIRouter(prefix='/api/v1/profile', tags=['Account deletion'])
INCOMPLETE = ('We couldn’t finish deleting your account. Some of your information may already be removed. '
              'Try again to delete the rest.')


def deletions(request: Request) -> AccountDeletionRepository:
    return AccountDeletionRepository(request.app.state.accounts.accounts.database)


def close_billing(request: Request, account: dict):
    """Delete the Stripe customer, which cancels any subscription; never delete an account that could still be charged."""
    billing = account.get('billing') or {}
    if not billing.get('customer_id'):
        return
    service = request.app.state.billing
    if service and service.stripe.settings.livemode == billing.get('livemode'):
        service.stripe.delete_customer(billing['customer_id'])
    elif billing.get('subscription_state', 'none') != 'none':
        raise HTTPException(503, 'We couldn’t cancel your Premium subscription, so nothing was deleted. Try again later.')


@router.delete('/account', response_model=DeletionReceipt, responses={
    401: {'description': 'A verified account session is required.'},
    503: {'description': 'Deletion did not finish. Repeat the request to complete it.'},
})
def delete_account(command: AccountDeletion, request: Request, response: Response,
                   account: Annotated[dict, Depends(current_account)],
                   credentials: Annotated[HTTPAuthorizationCredentials, Depends(bearer)],
                   repository: Annotated[AccountDeletionRepository, Depends(deletions)]):
    repository.revoke_other_sessions(account['id'], credentials.credentials)
    close_billing(request, account)
    try:
        purge_account('Bearer ' + credentials.credentials)
    except PurgeFailed:
        raise HTTPException(503, INCOMPLETE) from None
    token = repository.open_feedback(account)
    clear_browser_session(request, response, credentials)
    repository.erase(account)
    return DeletionReceipt(feedback_token=token)


@router.post('/account-feedback', response_model=Done, responses={
    409: {'description': 'The feedback token was already used or has expired.'},
})
def account_feedback(command: DeletionFeedback,
                     repository: Annotated[AccountDeletionRepository, Depends(deletions)]):
    if not repository.save_feedback(command.feedback_token, command.feedback):
        raise HTTPException(409, 'Feedback for this account can no longer be sent.')
    return Done(ok=True)
