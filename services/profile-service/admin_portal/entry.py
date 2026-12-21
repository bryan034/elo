import os
from datetime import timedelta

import jwt
from fastapi import HTTPException, Request, Response
from pymongo.errors import PyMongoError

from admin_portal.reports import profile
from app.core.security import digest, keyed, now
from app.schemas.accounts import Done

DEVELOPMENT = os.getenv('APP_ENV') == 'development'
if DEVELOPMENT:
    port = int(os.getenv('GATEWAY_PORT', '8080'))
    suffix = '' if port == 80 else f':{port}'
    WORKSPACES = {host: f'http://{host}{suffix}' for host in ('127.0.0.1', 'localhost')}
else:
    WORKSPACES = {'elocareers.com': 'https://elocareers.com'}
PUBLIC = next(iter(WORKSPACES.values()))
COOKIE = '__Host-elo_admin'
ENTRY = '__Secure-elo_entry'
SESSION = '__Secure-elo_admin'


def configured_owner():
    return os.getenv('ADMIN_OWNER_EMAIL', '').strip().casefold()


def allowed(member):
    owner = configured_owner()
    return member and (not owner or (member['role'] == 'owner') == (member['_id'] == owner))


def signing_key():
    return keyed(os.environ['ADMIN_INTERNAL_TOKEN'], 'elo-admin-entry-v1')


def resolve_member(request, session_id):
    if not configured_owner():
        return None
    identity = profile(request.app.state.http, 'identity', body={'session_id': session_id})
    member = request.app.state.db.members.find_one(
        {'_id': identity.email, '$or': [{'password': {'$exists': True}}, {'until': {'$gt': now()}}]}, {'role': 1})
    return identity.email if allowed(member) else None


def access(request: Request, response: Response) -> Done:
    authorization = request.headers.get('authorization', '')
    if request.url.hostname not in WORKSPACES or not authorization.startswith('Bearer '):
        raise HTTPException(404)
    session_id = digest(authorization[7:])
    try:
        email = resolve_member(request, session_id)
    except (HTTPException, PyMongoError):
        email = None
    if email:
        ticket = jwt.encode({'sid': session_id, 'exp': now() + timedelta(hours=8)}, signing_key(), algorithm='HS256')
        response.set_cookie(ENTRY, ticket, path='/admin', max_age=28800, secure=True, httponly=True, samesite='strict')
    else:
        response.delete_cookie(ENTRY, path='/admin', secure=True, httponly=True, samesite='strict')
    return Done(ok=bool(email))


def identify(request):
    try:
        ticket = jwt.decode(request.cookies.get(ENTRY, ''), signing_key(), algorithms=['HS256'],
                            options={'require': ['exp', 'sid']})
        request.state.session_id = ticket['sid']
        request.state.email = resolve_member(request, ticket['sid'])
        return bool(request.state.email)
    except (jwt.InvalidTokenError, HTTPException, PyMongoError):
        return False


def session_cookie(request):
    return (SESSION, '/admin') if hasattr(request.state, 'session_id') else (COOKIE, '/')
