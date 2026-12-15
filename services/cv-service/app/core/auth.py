"""Validate the existing Profile session; never trust a browser-supplied owner."""
import httpx
from fastapi import HTTPException, Request
from fastapi.security import HTTPBearer
from elo_shared.plans import account_type
from app.domain.review_policy import effective_policy, validate_policy

bearer = HTTPBearer(auto_error=False)


async def session_account_id(request: Request, credentials):
    """The verified account id, without requiring finished onboarding."""
    if credentials is None: raise HTTPException(401, 'You’ve been signed out. Sign in again to continue.')
    try:
        session = await request.app.state.profile_client.get('/api/v1/profile/auth/session',
            headers={'Authorization': 'Bearer ' + credentials.credentials})
        if session.status_code == 401: raise HTTPException(401, 'You’ve been signed out. Sign in again to continue.')
        identifier = session.json().get('id') if session.status_code == 200 else None
    except (httpx.HTTPError, ValueError, AttributeError) as exc:
        raise HTTPException(503, 'Part of elo isn’t responding right now. Try again in a moment.') from exc
    if not isinstance(identifier, str) or not identifier:
        raise HTTPException(503, 'Part of elo isn’t responding right now. Try again in a moment.')
    return identifier


async def current_account(request: Request, credentials):
    if credentials is None: raise HTTPException(401, 'You’ve been signed out. Sign in again to continue.')
    headers = {'Authorization': 'Bearer ' + credentials.credentials}
    try:
        session = await request.app.state.profile_client.get('/api/v1/profile/auth/session', headers=headers)
        if session.status_code == 401: raise HTTPException(401, 'You’ve been signed out. Sign in again to continue.')
        if session.status_code != 200: raise ValueError
        account = session.json()
        if not isinstance(account.get('id'), str) or not account['id'] or account.get('email_verified') is not True: raise ValueError
        scope = account.get('cv_review_scope', 'section')
        version = account.get('cv_review_policy_version', 1)
        if not validate_policy({'scope': scope, 'version': version}): raise ValueError
        response = await request.app.state.profile_client.get('/api/v1/profile', headers=headers)
        if response.status_code == 401: raise HTTPException(401, 'You’ve been signed out. Sign in again to continue.')
        if response.status_code != 200: raise ValueError
        profile = response.json()
        if not isinstance(profile, dict): raise ValueError
    except (httpx.HTTPError, ValueError, AttributeError) as exc:
        raise HTTPException(503, 'Part of elo isn’t responding right now. Try again in a moment.') from exc
    if profile.get('onboarding_complete') is not True:
        raise HTTPException(403, 'Finish setting up your profile first, then come back to your CV.')
    return {'id': account['id'], 'profile_version': profile.get('version', 0), 'account_type': account_type(account),
            'authorization': headers['Authorization'], 'cv_review_policy': effective_policy({'scope': scope, 'version': version})}
