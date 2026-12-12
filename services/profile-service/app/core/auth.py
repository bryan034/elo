import os
from dataclasses import dataclass, field
from secrets import token_urlsafe
from app.core.mail import mail_settings, normalize_email
from typing import Annotated
from fastapi import Depends, HTTPException, Request as FastAPIRequest
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from google.auth.exceptions import GoogleAuthError, TransportError
from google.auth.transport.requests import Request
from google.oauth2 import id_token

bearer = HTTPBearer(auto_error=False)
ACCESS_DENIED = 'We couldn’t verify those account details. Try again.'


@dataclass(frozen=True)
class AuthSettings:
    mode: str
    google_client_id: str
    environment: str = "development"
    otp_secret: str = field(default="", repr=False)
    allowed_tester_emails: frozenset[str] | None = field(default=None, repr=False)

    @property
    def invite_only(self) -> bool:
        return self.allowed_tester_emails is not None

    def permits(self, email: str | None) -> bool:
        return self.allowed_tester_emails is None or (isinstance(email, str) and email in self.allowed_tester_emails)

    def require_access(self, email: str | None) -> None:
        if not self.permits(email):
            raise HTTPException(401, ACCESS_DENIED)


def invitation_list() -> frozenset[str] | None:
    enabled = os.getenv('INVITE_ONLY', 'false').strip().lower()
    if enabled == 'false':
        return None
    if enabled != 'true':
        raise RuntimeError('INVITE_ONLY must be true or false.')
    try:
        return frozenset(normalize_email(item.strip()) for item in os.getenv('ALLOWED_TESTER_EMAILS', '').split(','))
    except ValueError:
        raise RuntimeError('INVITE_ONLY requires valid comma-separated addresses in ALLOWED_TESTER_EMAILS.') from None


def auth_settings() -> AuthSettings:
    environment = os.getenv('APP_ENV', 'production')
    if environment not in {'development', 'production'}:
        raise RuntimeError('APP_ENV must be development or production.')
    mode = os.getenv('AUTH_MODE', 'email')
    if mode not in {'google', 'email', 'local_test'}:
        raise RuntimeError('AUTH_MODE must be google, email or local_test.')
    if mode == 'local_test' and environment != 'development':
        raise RuntimeError('Local test accounts require APP_ENV=development.')
    audience = os.getenv('GOOGLE_CLIENT_ID', '') if mode == 'google' else ''
    secret = os.getenv('OTP_HASH_SECRET', '')
    if environment == 'production':
        if mode == 'google' and not audience:
            raise RuntimeError('Google mode requires GOOGLE_CLIENT_ID; choose AUTH_MODE=email for email-only production access.')
        if len(secret) < 32:
            raise RuntimeError('Production requires a random OTP_HASH_SECRET of at least 32 characters.')
    mail_settings(environment)
    return AuthSettings(mode, audience, environment, secret or token_urlsafe(48), invitation_list())


def verify_google(credential, audience, nonce):
    if not audience:
        raise HTTPException(503, 'Google sign-in isn’t available right now. Use email instead.')
    if not credential:
        raise HTTPException(401, 'Choose a Google account to continue.')
    try:
        claims = id_token.verify_oauth2_token(credential, Request(), audience)
        if claims.get('iss') not in ('accounts.google.com', 'https://accounts.google.com') or not claims.get('sub') or claims.get('nonce') != nonce:
            raise ValueError('Invalid issuer, subject or nonce')
        return claims
    except TransportError as exc:
        raise HTTPException(503, 'Google sign-in didn’t work. Try again.') from exc
    except (ValueError, GoogleAuthError) as exc:
        raise HTTPException(401, 'Google sign-in timed out. Try again.') from exc


def current_account(request: FastAPIRequest,
                    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]) -> dict:
    if credentials is None:
        raise HTTPException(401, 'You’ve been signed out. Sign in again to continue.')
    accounts = getattr(request.app.state, 'accounts', None)
    if accounts is None:
        raise HTTPException(503, 'We couldn’t reach your saved work just now. Nothing was lost — try again in a moment.')
    return accounts.session(credentials.credentials, request.app.state.auth_settings)


def current_owner(account: Annotated[dict, Depends(current_account)]) -> str:
    return account['owner']
