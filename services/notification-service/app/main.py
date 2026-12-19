import hmac
import os
from contextlib import asynccontextmanager
from typing import Annotated

import httpx
from elo_shared.runtime import BodyLimit, ErrorView, Problem, Upstream, authenticated, session_owner
from fastapi import Depends, FastAPI, Header, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from pymongo import MongoClient
from pymongo.errors import PyMongoError
from starlette.concurrency import run_in_threadpool

from app.schemas import (Identifier, Notification, NotificationCreate, NotificationPage, NotificationPreferences,
                         NotificationPreferencesWrite, Section, UnreadCount)
from app.store import Notifications

PREFIX = '/api/v1/notifications'
INTERNAL = '/internal/v1/notifications'
STORAGE_ERROR = 'We couldn’t reach your notifications just now. Nothing was lost — try again in a moment.'
Account = Annotated[dict, Depends(authenticated)]


def get_notifications(request: Request):
    store = request.app.state.notifications
    if store is None:
        raise Problem(STORAGE_ERROR, 503, 'storage')
    return store


Store = Annotated[Notifications, Depends(get_notifications)]


def internal_caller(request: Request, x_notification_token: Annotated[str | None, Header()] = None):
    expected = request.app.state.internal_token
    if not expected:
        raise Problem('Service notifications are not configured.', 503, 'internal_disabled')
    if x_notification_token is None or not hmac.compare_digest(x_notification_token.encode(), expected.encode()):
        raise Problem('A valid service notification token is required.', 401, 'internal_token')


def create_app(*, store=None, upstream=None, internal_token=None):
    @asynccontextmanager
    async def lifespan(application):
        mongo = None
        async with httpx.AsyncClient(trust_env=False, follow_redirects=False) as http:
            try:
                active_store = store
                uri = os.getenv('MONGODB_URI')
                if active_store is None and uri:
                    mongo = MongoClient(uri, tz_aware=True, serverSelectionTimeoutMS=5000, timeoutMS=5000)
                    active_store = Notifications(mongo[os.getenv('MONGODB_DATABASE', 'elo_notification')])
                application.state.notifications = active_store
                application.state.upstream = upstream or Upstream(http)
                application.state.internal_token = (
                    internal_token if internal_token is not None else os.getenv('NOTIFICATION_INTERNAL_TOKEN', '')
                ).strip()
                if active_store is not None:
                    await run_in_threadpool(active_store.ensure_indexes)
                yield
            finally:
                if mongo is not None:
                    mongo.close()

    errors = {
        401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found',
        413: 'Content Too Large', 422: 'Unprocessable Content', 503: 'Service Unavailable',
    }
    app = FastAPI(title='elo Notifications API', version='0.1.0', lifespan=lifespan,
                  responses={status: {'model': ErrorView, 'description': description}
                             for status, description in errors.items()})
    app.add_middleware(BodyLimit)

    @app.middleware('http')
    async def private_response(request, call_next):
        response = await call_next(request)
        response.headers['Cache-Control'] = 'no-store'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        return response

    @app.exception_handler(Problem)
    async def problem(request, error):
        return JSONResponse({'detail': error.detail, 'code': error.code}, error.status)

    @app.exception_handler(RequestValidationError)
    async def validation(request, error):
        return JSONResponse({'detail': 'Check the supplied values and field limits.', 'code': 'validation'}, 422)

    @app.exception_handler(PyMongoError)
    async def storage(request, error):
        return JSONResponse({'detail': STORAGE_ERROR, 'code': 'storage'}, 503)

    @app.get('/health', include_in_schema=False)
    async def health():
        return {'status': 'ok'}

    @app.post(INTERNAL, response_model=Notification, status_code=201, include_in_schema=False,
              dependencies=[Depends(internal_caller)])
    def create_notification(command: NotificationCreate, notifications: Store):
        notification, created = notifications.create(command)
        if notification is None:
            return Response(status_code=204)
        return JSONResponse(Notification.model_validate(notification).model_dump(mode='json'), 201 if created else 200)

    @app.delete(f'{INTERNAL}/account', status_code=204, include_in_schema=False)
    def delete_account(account_id: Annotated[str, Depends(session_owner)], notifications: Store):
        notifications.delete_account(account_id)

    @app.get(PREFIX, response_model=NotificationPage)
    def list_notifications(account: Account, notifications: Store,
                           limit: Annotated[int, Query(ge=1, le=100)] = 50, before: Identifier | None = None):
        return notifications.page(account['id'], limit, before)

    @app.get(f'{PREFIX}/unread-count', response_model=UnreadCount)
    def unread_count(account: Account, notifications: Store):
        return {'unread_count': notifications.unread(account['id'])}

    @app.get(f'{PREFIX}/preferences', response_model=NotificationPreferences)
    def read_preferences(account: Account, notifications: Store):
        return notifications.preferences(account['id'])

    @app.put(f'{PREFIX}/preferences', response_model=NotificationPreferences)
    def save_preferences(command: NotificationPreferencesWrite, account: Account, notifications: Store):
        return notifications.save_preferences(account['id'], command.model_dump(exclude_unset=True))

    @app.post(f'{PREFIX}/read-all', status_code=204)
    def read_all(account: Account, notifications: Store):
        notifications.mark_all_read(account['id'])

    @app.post(f'{PREFIX}/{{notification_id}}/read', status_code=204)
    def read_one(notification_id: Identifier, account: Account, notifications: Store):
        notifications.mark_read(account['id'], notification_id)

    @app.delete(f'{PREFIX}/{{notification_id}}', status_code=204)
    def delete_one(notification_id: Identifier, account: Account, notifications: Store):
        notifications.delete(account['id'], notification_id)

    @app.delete(PREFIX, status_code=204)
    def clear(account: Account, notifications: Store, section: Section | None = None):
        notifications.clear(account['id'], section)

    return app


app = create_app()
