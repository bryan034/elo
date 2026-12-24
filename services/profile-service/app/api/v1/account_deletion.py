from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials
from pymongo.errors import PyMongoError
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
    close_billing(request, account)
    purge_account('Bearer ' + credentials.credentials)
    repository.begin_cleanup(account, credentials.credentials)
    token = repository.resume(credentials.credentials)
    if token is None:
        raise HTTPException(503, INCOMPLETE)
    return token


@router.post('/account-feedback', response_model=Done, responses={
    409: {'description': 'The feedback token was already used or has expired.'},
})
def account_feedback(command: DeletionFeedback,
                     repository: Annotated[AccountDeletionRepository, Depends(deletions)]):
    if not repository.save_feedback(command.feedback_token, command.feedback):
        raise HTTPException(409, 'Feedback for this account can no longer be sent.')
    return Done(ok=True)
