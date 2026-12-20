import os
from datetime import timedelta
from secrets import compare_digest
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request

from app.core.auth import current_account
from app.core.security import now
from app.domain.billing import singapore_date
from app.domain.privacy import present_privacy
from app.repositories.analytics import Analytics
from app.schemas.accounts import Done
from app.schemas.analytics import Activity, EmailGrant, Grant, Overview, Requests

router = APIRouter(tags=['Product analytics'])


def reporting(request: Request, x_admin_token: Annotated[str, Header()] = ''):
    secret = os.getenv('ADMIN_INTERNAL_TOKEN', '')
    if len(secret) < 32 or not compare_digest(secret.encode(), x_admin_token.encode()):
        raise HTTPException(404)
    return Analytics(request.app.state.accounts)


@router.post('/api/v1/profile/activity')
def activity(event: Activity, request: Request, account: Annotated[dict, Depends(current_account)]) -> Done:
    if len(os.getenv('ADMIN_INTERNAL_TOKEN', '')) < 32 or account.get('legal_acceptance_required', True):
        return Done(ok=False)
    profile = request.app.state.repository.current(account['owner']) if account.get('analytics_enabled') is None else None
    if not present_privacy(account, profile)['analytics_enabled']:
        return Done(ok=False)
    Analytics(request.app.state.accounts).record(account['id'], event)
    return Done(ok=True)


@router.get('/internal/v1/profile/admin/overview')
def overview(days: Literal['7', '14', '30'], data=Depends(reporting)) -> Overview:
    return Overview(**data.overview(int(days)))


@router.get('/internal/v1/profile/admin/requests')
def premium_requests(offset: Annotated[int, Query(ge=0)] = 0, search: Annotated[str, Query(max_length=254)] = '',
                     data=Depends(reporting)) -> Requests:
    return Requests(**data.requests(offset, search))


@router.post('/internal/v1/profile/admin/grant')
def grant(request: Grant | EmailGrant, data=Depends(reporting)) -> Done:
    today = singapore_date(now())
    if not today <= request.through < today + timedelta(days=365):
        raise HTTPException(422, 'Choose a date within the next 365 days.')
    if not data.grant(request):
        raise HTTPException(409, 'This request is no longer eligible. Refresh the list.')
    return Done(ok=True)
