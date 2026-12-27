import os
from datetime import timedelta
from secrets import compare_digest
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request

from app.clients.waitlist import waitlist
from app.clients.admin_records import saved_records
from app.repositories.admin_records import profile_records, search_users, selected_user, summary
from app.core.auth import current_account
from app.core.security import now
from app.domain.billing import singapore_date
from app.schemas.admin import Identity, SessionLookup
from app.schemas.analytics import ReportingPeriod
from app.domain.legal import acceptance_required
from app.domain.privacy import present_privacy
from app.repositories.analytics import Analytics
from app.repositories.premium_access import change_access, directory
from app.schemas.accounts import Done
from app.schemas.premium_access import AccessChange, Directory, DirectoryQuery
from app.schemas.records import ActivitySearch, RecordSelection, UserSearch, UserRecords, UserResults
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


@router.post('/internal/v1/profile/admin/identity', dependencies=[Depends(reporting)])
def identity(data: SessionLookup, request: Request) -> Identity:
    _, account = request.app.state.accounts.session_identity(data.session_id, request.app.state.auth_settings)
    if acceptance_required(account):
        raise HTTPException(403)
    return Identity(email=account['email'])


@router.get('/internal/v1/profile/admin/overview')
def overview(period: Annotated[ReportingPeriod, Query()], data=Depends(reporting)) -> Overview:
    return Overview(**data.overview(period.days, period.start, period.end))


@router.get('/internal/v1/profile/admin/requests')
def premium_requests(offset: Annotated[int, Query(ge=0)] = 0, search: Annotated[str, Query(max_length=254)] = '',
                     data=Depends(reporting)) -> Requests:
    return Requests(**data.requests(offset, search, waitlist()))


@router.post('/internal/v1/profile/admin/grant')
def grant(request: Grant | EmailGrant, data=Depends(reporting)) -> Done:
    today = singapore_date(now())
    if request.through is not None and not today <= request.through < today + timedelta(days=365):
        raise HTTPException(422, 'Choose a date within the next 365 days.')
    if not data.grant(request, waitlist()):
        raise HTTPException(409, 'This request is no longer eligible. Refresh the list.')
    return Done(ok=True)


@router.post('/internal/v1/profile/admin/users')
def users(query: UserSearch | ActivitySearch, data=Depends(reporting)) -> UserResults:
    if isinstance(query, ActivitySearch):
        return data.active_users(query)
    return search_users(data, query)


@router.post('/internal/v1/profile/admin/records')
def records(query: RecordSelection, data=Depends(reporting)) -> UserRecords:
    account = selected_user(data, query)
    if not account:
        raise HTTPException(404)
    page = (profile_records(data, account, query) if query.section in {'account', 'profile', 'skills'}
            else saved_records(query))
    activity = data.account_activity(account['id']) if query.section == 'account' else (None, 0)
    user = summary(account, data.live, *activity)
    return UserRecords(user=user, rows=page.rows, total=page.total)


@router.post('/internal/v1/profile/admin/premium')
def premium(query: DirectoryQuery, data=Depends(reporting)) -> Directory:
    return directory(data, query)


@router.post('/internal/v1/profile/admin/premium-change')
def premium_change(change: AccessChange, data=Depends(reporting)) -> Done:
    change_access(data.accounts, change)
    return Done(ok=True)
