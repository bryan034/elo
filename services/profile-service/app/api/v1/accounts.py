from typing import Annotated
from ipaddress import ip_address
from socket import gaierror, getaddrinfo
from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from fastapi.security import HTTPAuthorizationCredentials
from app.core.auth import bearer, current_account, verify_google
from app.core.browser_session import browser_access, install_browser_session, clear_browser_session
from app.schemas.accounts import Attempt, Begin, Complete, LinkedInStart, OnboardingName, VerificationAccess, Verify, AccountView, PendingVerification, Choice, Nonce, Done, ResetRequest, ResetComplete, ResetReceipt, SignedInSession

router = APIRouter(prefix='/api/v1/profile/auth', tags=['P09–P16 account access'])


def repo(request: Request):
    if getattr(request.app.state, 'accounts', None) is None:
        raise HTTPException(503, 'We couldn’t reach your saved work just now. Nothing was lost — try again in a moment.')
    return request.app.state.accounts


def password_source(request: Request):
    peer = request.client.host if request.client else 'unknown'
    forwarded = request.headers.get('x-real-ip')
    if forwarded:
        try:
            source = str(ip_address(forwarded))
            if peer in {address[4][0] for address in getaddrinfo('gateway', None)}:
                return source
        except (ValueError, gaierror):
            pass
    return peer

@router.get('/local-accounts', response_model=list[Choice])
def local_accounts(request: Request, accounts=Depends(repo)):
    if request.app.state.auth_settings.mode != 'local_test':
        raise HTTPException(404, 'Local accounts are disabled.')
    return accounts.local_accounts()

@router.post('/forgot-password', response_model=ResetReceipt, responses={
    429: {'description': 'Too many password reset requests.'},
    503: {'description': 'Email delivery is unavailable right now.'},
})
def forgot_password(data: ResetRequest, request: Request, accounts=Depends(repo)):
    return accounts.password_reset.request(data.email, request.app.state.auth_settings, accounts.mailer)

@router.post('/reset-password', response_model=Done)
def reset_password(data: ResetComplete, request: Request, accounts=Depends(repo)):
    return accounts.password_reset.complete(data, request.app.state.auth_settings)

@router.post('/attempts', response_model=Nonce)
def begin(data: Begin, request: Request, accounts=Depends(repo)):
    return accounts.begin(data, request.app.state.auth_settings)

@router.post('/linkedin/start', response_model=LinkedInStart)
def start_linkedin(data: Attempt, request: Request, accounts=Depends(repo)):
    return accounts.start_linkedin(data, request.app.state.auth_settings, request.headers.get('host'))


@router.post('/onboarding-name', response_model=Done)
def confirm_name(data: OnboardingName, account: Annotated[dict, Depends(current_account)], accounts=Depends(repo)):
    accounts.confirm_name(account, data.name)
    return Done(ok=True)


@router.patch('/name', response_model=Done)
def change_name(data: OnboardingName, account: Annotated[dict, Depends(current_account)], accounts=Depends(repo)):
    accounts.change_name(account, data.name)
    return Done(ok=True)


@router.post('/attempts/cancel', response_model=Done)
def cancel(data: Attempt, accounts=Depends(repo)):
    accounts.cancel(data)
    return {'ok': True}

@router.post('/complete', response_model=AccountView | PendingVerification, responses={
    401: {'description': 'Incorrect password or invalid provider credential.'},
    404: {'description': 'No account found. Choose Create new account.'},
    409: {'description': 'Account already exists or access attempt expired.'},
    429: {'description': 'Too many attempts or verification code cooldown active.'},
    503: {'description': 'Verification email delivery is unavailable right now.'},
})
def complete(data: Complete, request: Request, response: Response, accounts=Depends(repo)):
    access = browser_access(data, request)
    result = accounts.finish(access, request.app.state.auth_settings, verify_google, password_source(request))
    install_browser_session(data, access, result, request, response)
    if not result.get('verification_required'):
        accounts.describe_session(access.session_token, request.headers.get('user-agent'))
    return result

@router.post('/verify-email', response_model=AccountView, responses={
    400: {'description': 'Verification code did not match.'},
    409: {'description': 'Verification attempt or challenge has expired.'},
    429: {'description': 'Too many verification attempts.'},
})
def verify(data: Verify, request: Request, response: Response, accounts=Depends(repo)):
    access = browser_access(data, request)
    result = accounts.verify_email(access, request.app.state.auth_settings)
    install_browser_session(data, access, result, request, response)
    accounts.describe_session(access.session_token, request.headers.get('user-agent'))
    return result

@router.post('/resend-verification', response_model=PendingVerification, responses={
    409: {'description': 'Verification attempt expired or email is already verified.'},
    429: {'description': 'Resend cooldown or delivery rate limit active.'},
    503: {'description': 'Verification email delivery is unavailable right now.'},
})
def resend(data: VerificationAccess, request: Request, accounts=Depends(repo)):
    return accounts.resend(browser_access(data, request), request.app.state.auth_settings)

@router.get('/session', response_model=AccountView)
def session(request: Request, credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)], accounts=Depends(repo)):
    if credentials is None:
        raise HTTPException(401, 'You’ve been signed out. Sign in again to continue.')
    return accounts.session(credentials.credentials, request.app.state.auth_settings)

@router.post('/logout', response_model=Done)
def logout(request: Request, response: Response, credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)], accounts=Depends(repo)):
    clear_browser_session(request, response, credentials)
    if credentials:
        accounts.logout(credentials.credentials)
    return {'ok': True}

SessionId = Annotated[str, Path(pattern=r'^[0-9a-f]{24}$')]


def private_token(credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]) -> str:
    if credentials is None:
        raise HTTPException(401, 'You’ve been signed out. Sign in again to continue.')
    return credentials.credentials


@router.get('/sessions', response_model=list[SignedInSession])
def signed_in_sessions(request: Request, token: Annotated[str, Depends(private_token)], accounts=Depends(repo)):
    return accounts.signed_in_sessions(token, request.app.state.auth_settings)


@router.post('/sessions/sign-out-others', response_model=Done)
def sign_out_others(request: Request, token: Annotated[str, Depends(private_token)], accounts=Depends(repo)):
    accounts.sign_out_others(token, request.app.state.auth_settings)
    return {'ok': True}


@router.delete('/sessions/{session_id}', response_model=Done)
def sign_out_session(session_id: SessionId, request: Request, token: Annotated[str, Depends(private_token)], accounts=Depends(repo)):
    accounts.sign_out_session(token, request.app.state.auth_settings, session_id)
    return {'ok': True}
