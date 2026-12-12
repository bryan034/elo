from typing import Annotated

from fastapi import APIRouter, Depends, Request

from app.core.auth import current_account
from app.schemas.accounts import ExpertEmailReceipt, ExpertEmailRequest, ExpertEmailVerified, ExpertEmailVerify

router = APIRouter(prefix='/internal/v1/profile/expert-email', tags=['Internal expert email'], responses={
    401: {'description': 'A verified account session is required.'},
    422: {'description': 'The work email or another request field is invalid.'},
    429: {'description': 'Wait before requesting or attempting another code.'},
    503: {'description': 'Account storage or email delivery is unavailable.'},
})


@router.post('/code', response_model=ExpertEmailReceipt, responses={
    409: {'description': 'A later request replaced this challenge.'},
})
def request_expert_email_code(data: ExpertEmailRequest, request: Request,
                              account: Annotated[dict, Depends(current_account)]):
    accounts = request.app.state.accounts
    return accounts.expert_email.send(account['id'], data, request.app.state.auth_settings, accounts.mailer)


@router.post('/verify', response_model=ExpertEmailVerified, responses={
    400: {'description': 'Incorrect code.'},
    409: {'description': 'The challenge expired, was replaced or does not match this application.'},
})
def verify_expert_email(data: ExpertEmailVerify, request: Request, account: Annotated[dict, Depends(current_account)]):
    return request.app.state.accounts.expert_email.verify(account['id'], data, request.app.state.auth_settings)
