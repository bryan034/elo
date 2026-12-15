"""Validate the bearer through Profile; never read its database or trust owner inputs."""
import httpx
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from http import HTTPStatus
from typing import TypedDict
from elo_shared.plans import AccountType, account_type
from app.core.user_messages import SERVICE_UNAVAILABLE
from app.domain.discovery_readiness import profile_career_stage

bearer = HTTPBearer(auto_error=False)


class VerifiedAccount(TypedDict):
    id: str
    account_type: AccountType
    career_stage: str


async def session_account_id(request: Request, credentials: HTTPAuthorizationCredentials | None = Depends(bearer)) -> str:
    """The verified account id, without requiring finished onboarding."""
    if credentials is None:
        raise HTTPException(401, 'Your session has ended. Sign in again.')
    try:
        response = await request.app.state.profile_client.get('/api/v1/profile/auth/session',
            headers={'Authorization': 'Bearer ' + credentials.credentials})
        if response.status_code == HTTPStatus.UNAUTHORIZED:
            raise HTTPException(401, 'Your session has ended. Sign in again.')
        identifier = response.json().get('id') if response.status_code == HTTPStatus.OK else None
    except (httpx.HTTPError, ValueError, AttributeError) as exc:
        raise HTTPException(503, SERVICE_UNAVAILABLE) from exc
    if not isinstance(identifier, str) or not identifier:
        raise HTTPException(503, SERVICE_UNAVAILABLE)
    return identifier


async def current_account(request: Request, credentials: HTTPAuthorizationCredentials | None = Depends(bearer)) -> VerifiedAccount:
    if credentials is None:
        raise HTTPException(401, 'Sign in to import a job description.')
    try:
        response = await request.app.state.profile_client.get('/api/v1/profile/auth/session',
            headers={'Authorization': 'Bearer ' + credentials.credentials})
    except httpx.HTTPError as exc:
        raise HTTPException(503, SERVICE_UNAVAILABLE) from exc
    if response.status_code == HTTPStatus.UNAUTHORIZED:
        raise HTTPException(401, 'Your session has ended. Sign in again.')
    if response.status_code != HTTPStatus.OK:
        raise HTTPException(503, SERVICE_UNAVAILABLE)
    try:
        account = response.json()
        if not isinstance(account.get('id'), str) or not account['id'] or account.get('email_verified') is not True:
            raise ValueError
    except (ValueError, AttributeError) as exc:
        raise HTTPException(503, SERVICE_UNAVAILABLE) from exc
    try:
        response = await request.app.state.profile_client.get('/api/v1/profile',
            headers={'Authorization': 'Bearer ' + credentials.credentials})
        if response.status_code == HTTPStatus.UNAUTHORIZED:
            raise HTTPException(401, 'Your session has ended. Sign in again.')
        if response.status_code != HTTPStatus.OK:
            raise ValueError
        profile = response.json()
        if not isinstance(profile, dict):
            raise ValueError
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(503, SERVICE_UNAVAILABLE) from exc
    if profile.get('onboarding_complete') is not True:
        raise HTTPException(403, 'Finish your initial setup before using Career Goal.')
    return {'id': account['id'], 'account_type': account_type(account), 'career_stage': profile_career_stage(profile)}
