import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

import httpx
from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
from pymongo.errors import PyMongoError
from starlette.middleware.trustedhost import TrustedHostMiddleware

from admin_portal.access import (
    analyst, audit, connect, current, enrollment, invite, limited, login, manager, owner, replace_authenticator, request_authenticator, request_reset,
)
from admin_portal.entry import DEVELOPMENT, WORKSPACES, SESSION, access, identify
from admin_portal.reports import profile, traffic
from app.schemas.admin import Invitation, RecordPermission, Removal, Report
from app.schemas.analytics import Approval, EmailApproval, ReportingPeriod, Requests
from app.schemas.accounts import Done
from app.schemas.premium_access import AccessChange, Directory, DirectoryQuery
from app.schemas.records import ActivitySearch, RecordSelection, UserSearch, UserRecords, UserResults
from app.core.mail import SmtpMailer, mail_settings
from app.core.security import digest

STATIC = Path(__file__).parent / 'static'


@asynccontextmanager
async def lifespan(application):
    if len(os.getenv('ADMIN_INTERNAL_TOKEN', '')) < 32:
        raise RuntimeError('Configure the private Profile reporting token.')
    if DEVELOPMENT and not os.getenv('ADMIN_OWNER_EMAIL', '').strip():
        raise RuntimeError('Configure ADMIN_OWNER_EMAIL for local workspace access.')
    with connect() as client, httpx.Client(timeout=6, trust_env=False) as http:
        db = client.elo_portal
        db.audit.create_index('expires', expireAfterSeconds=0)
        db.attempts.create_index('expires', expireAfterSeconds=0)
        db.members.create_index('until', expireAfterSeconds=0)
        db.members.create_index('session', sparse=True)
        application.state.db = db
        application.state.http = http
        application.state.mailer = SmtpMailer(mail_settings('development' if DEVELOPMENT else 'production'))
        yield


app = FastAPI(title='elo Admin', lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.mount('/assets', StaticFiles(directory=STATIC), name='assets')


@app.middleware('http')
async def protect(request, call_next):
    if request.url.path != '/api/v1/admin/access' and not await run_in_threadpool(identify, request):
        return Response(status_code=404, headers={'Cache-Control': 'no-store'})
    if request.method != 'GET' and (request.headers.get('origin') != WORKSPACES.get(request.url.hostname) or
                                    request.headers.get('content-type') != 'application/json'):
        return Response(status_code=403)
    response = await call_next(request)
    response.headers['Cache-Control'] = 'private, no-store'
    response.headers['Content-Security-Policy'] = ("default-src 'self'; base-uri 'none'; form-action 'self'; "
                                                  "object-src 'none'; frame-ancestors 'none'")
    response.headers['Referrer-Policy'] = 'no-referrer'
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['X-Robots-Tag'] = 'noindex, nofollow'
    return response


app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(WORKSPACES))


@app.exception_handler(RequestValidationError)
async def invalid(_request, _exc):
    return JSONResponse({'detail': 'Check your details and try again.'}, status_code=422)


@app.exception_handler(PyMongoError)
async def unavailable(_request, _exc):
    return JSONResponse({'detail': 'Admin storage unavailable.'}, status_code=503)


@app.get('/', include_in_schema=False)
def index():
    return FileResponse(STATIC / 'index.html')


app.post('/api/v1/admin/access')(access)
app.post('/api/enroll', response_model_exclude_none=True)(enrollment)
app.post('/api/password-reset')(request_reset)
app.post('/api/authenticator-reset')(request_authenticator)
app.post('/api/authenticator-setup')(replace_authenticator)
app.post('/api/login')(login)


@app.get('/api/me')
def me(member=Depends(current)):
    return {'email': member['_id'], 'role': member['role'], 'records': member.get('records', False)}


@app.post('/api/logout')
def logout(request: Request, response: Response, member=Depends(current)):
    request.app.state.db.members.update_one({'_id': member['_id'], 'session': digest(request.cookies[SESSION])},
                                            {'$unset': {'session': '', 'expires': '', 'elo_session': ''}})
    response.delete_cookie(SESSION, path='/admin', secure=True, httponly=True, samesite='strict')
    return {'ok': True}


@app.get('/api/overview', dependencies=[Depends(current)])
def overview(request: Request, period: Annotated[ReportingPeriod, Query()]) -> Report:
    http = request.app.state.http
    report = profile(http, 'overview', params=period.model_dump(mode='json', exclude_none=True))
    stats, status = traffic(http, report, all_time=period.days == 'all')
    return Report(metrics=report, traffic=stats, umami_status=status)


@app.get('/api/requests')
def requests(request: Request, offset: int = Query(ge=0), search: str = Query('', max_length=254),
             member=Depends(manager)) -> Requests:
    audit(request.app.state.db, 'view requests', member['_id'])
    return profile(request.app.state.http, 'requests', params={'offset': offset, 'search': search})


@app.post('/api/grant')
def grant(data: Approval | EmailApproval, request: Request, member=Depends(manager)) -> Done:
    db = request.app.state.db
    target = data.request_id if isinstance(data, Approval) else digest(data.email)
    audit(db, 'grant attempted', member['_id'], target)
    result = profile(request.app.state.http, 'grant',
                     body={**data.model_dump(mode='json'), 'actor': digest(member['_id'])})
    audit(db, 'grant completed', member['_id'], target)
    return result


@app.get('/api/team', dependencies=[Depends(owner)])
def team(request: Request):
    return [{'email': m['_id'], 'role': m['role'], 'records': m.get('records', False), 'pending': 'until' in m}
            for m in request.app.state.db.members.find({}, {'role': 1, 'records': 1, 'until': 1})]


@app.post('/api/invite')
def add(data: Invitation, request: Request, member=Depends(owner)):
    db = request.app.state.db
    audit(db, 'invite', member['_id'], digest(data.email))
    invite(db, request.app.state.mailer, data.email, data.role, data.records)
    return {'ok': True}


@app.post('/api/role')
def change_role(data: Invitation, request: Request, member=Depends(owner)) -> Done:
    db = request.app.state.db
    previous = 'viewer' if data.role == 'manager' else 'manager'
    audit(db, 'assign ' + data.role, member['_id'], digest(data.email))
    result = db.members.update_one({'_id': data.email, 'role': previous, 'password': {'$exists': True}},
                                   {'$set': {'role': data.role}})
    if not result.modified_count:
        raise HTTPException(409, 'This permission cannot be changed. Refresh team access.')
    return Done(ok=True)


@app.post('/api/record-permission')
def record_permission(data: RecordPermission, request: Request, member=Depends(owner)) -> Done:
    db = request.app.state.db
    audit(db, 'allow records' if data.records else 'remove records', member['_id'], digest(data.email))
    result = db.members.update_one({'_id': data.email, 'role': {'$in': ['manager', 'viewer']},
                                    'password': {'$exists': True}}, {'$set': {'records': data.records}})
    if not result.matched_count:
        raise HTTPException(409, 'This permission cannot be changed. Refresh team access.')
    return Done(ok=True)


@app.post('/api/revoke')
def revoke(data: Removal, request: Request, member=Depends(owner)):
    db = request.app.state.db
    audit(db, 'revoke', member['_id'], digest(data.email))
    if not db.members.delete_one({'_id': data.email, 'role': {'$ne': 'owner'}}).deleted_count:
        raise HTTPException(409, 'This access cannot be revoked here.')
    return {'ok': True}


@app.post('/api/users')
def users(query: UserSearch | ActivitySearch, request: Request, member=Depends(analyst)) -> UserResults:
    db = request.app.state.db
    limited(db, 'lookup:' + digest(member['_id']), 100)
    action = 'activity ' + query.cohort if isinstance(query, ActivitySearch) else 'search users ' + query.purpose
    audit(db, action, member['_id'])
    return profile(request.app.state.http, 'users', body=query.model_dump(mode='json'))


@app.post('/api/records')
def records(query: RecordSelection, request: Request, member=Depends(analyst)) -> UserRecords:
    db = request.app.state.db
    limited(db, 'records:' + digest(member['_id']), 200)
    audit(db, 'view ' + query.section + ' ' + query.purpose, member['_id'], digest(str(query.account_id)))
    return profile(request.app.state.http, 'records', body=query.model_dump(mode='json'))


@app.post('/api/premium')
def premium(query: DirectoryQuery, request: Request, member=Depends(owner)) -> Directory:
    audit(request.app.state.db, 'view ' + query.plan + ' accounts', member['_id'])
    return profile(request.app.state.http, 'premium', body=query.model_dump(mode='json'))


@app.post('/api/premium-change')
def premium_change(change: AccessChange, request: Request, member=Depends(owner)) -> Done:
    body = change.model_dump(mode='json')
    target = digest(body.get('domain') or body.get('email') or body['account_id'])
    action = change.action + (' domain' if 'domain' in body else ' premium')
    audit(request.app.state.db, action + ' attempted', member['_id'], target)
    result = profile(request.app.state.http, 'premium-change', body=body)
    audit(request.app.state.db, action + ' completed', member['_id'], target)
    return result
