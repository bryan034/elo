import asyncio
import logging
import os
from contextlib import asynccontextmanager
from typing import Annotated
from uuid import UUID

import httpx
from elo_shared.dev_reset import dev_reset_enabled
from elo_shared.runtime import BodyLimit, ErrorView, Problem, Upstream, authenticated, session_owner
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pymongo import MongoClient
from pymongo.errors import PyMongoError
from starlette.concurrency import run_in_threadpool

from app.bookings import Socials
from app.community_events import hosting_enabled
from app.community_routes import queue_notices, register_community_routes
from app.dev_roles import RoleChange
from app.erasures import deadline
from app.external_events import discovery_enabled
from app.listings import require_accepting
from app.notifications import Notifications
from app.schemas import (
    Access, AccessUpdate, ApplicationDecision, ApplicationMutation, ApplicationQueueItem, ApplicationSummary,
    ApplicationView, Availability, Booking, Bookmark, ChangeConnection, Connection, DecideApplication, DecideChat,
    Conversation, DecideConnection, DirectMessage, EditListing, Expert, ExpertUpdate, FollowUp, HostListing, Identifier, IncomingConnection,
    MemberProfile, MessageId, MessagePage, ReadMessages, ReadReceipt, Report, SaveProfile, SendMessage,
    ReportCreate, ReportReceipt, RequestChat, ReviewApplication, SaveApplication, Slot, SlotCreate,
    SubmitApplication, VerifyEmail, Workspace,
)
from app.work_email import WorkEmailClient

logger = logging.getLogger(__name__)
PREFIX = '/api/v1/socials'
PROFILE = f'{PREFIX}/profile'
APPLICATION = f'{PREFIX}/expert-application'
CONVERSATIONS = f'{PREFIX}/conversations'
REVIEWS = f'{PREFIX}/operator/expert-applications'
NETWORK_ERRORS = {402: {'model': ErrorView, 'description': 'Premium required'}}
EMAIL_ERRORS = {429: {'model': ErrorView, 'description': 'Too Many Requests'}}
Account = Annotated[dict, Depends(authenticated)]


class SocialsBodyLimit(BodyLimit):
    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http' or scope['path'].rstrip('/') != PROFILE:
            return await super().__call__(scope, receive, send)
        size = 0

        async def bounded():
            nonlocal size
            message = await receive()
            size += len(message.get('body', b''))
            if size > 768 * 1024:
                raise HTTPException(413, 'The profile exceeds 768 KiB.')
            return message

        await self.app(scope, bounded, send)


def get_socials(request: Request):
    store = request.app.state.socials
    if store is None:
        raise Problem('We couldn’t reach your saved work just now. Nothing was lost — try again in a moment.', 503, 'storage')
    return store


Store = Annotated[Socials, Depends(get_socials)]


def operator(request: Request, account: Account):
    if account['id'] not in request.app.state.operators:
        raise Problem('An elo operator account is required.', 403, 'operator_required')


def can_review(request, account):
    email = account.get('email')
    listed = (account.get('email_verified') is True and isinstance(email, str)
              and email.strip().casefold() in request.app.state.reviewers)
    store = request.app.state.socials
    return listed or (dev_reset_enabled() and store is not None and store.dev_roles.is_reviewer(account['id']))


def reviewer(request: Request, account: Account):
    if not can_review(request, account):
        raise Problem('Reviewer access is required.', 403, 'reviewer_required')


def notifier(request, background):
    """Queue each notice to send after the response, so a slow or failed send never affects the saved change."""
    return lambda notice: background.add_task(request.app.state.notifications.send, notice)


async def recovery(store: Socials, stop: asyncio.Event):
    failures = 0
    while not stop.is_set():
        try:
            await run_in_threadpool(store.recover)
            failures = 0
        except Exception as error:
            failures += 1
            logger.error('Socials recovery will retry after %d consecutive failures (%s).',
                         failures, type(error).__name__)
        try:
            await asyncio.wait_for(stop.wait(), timeout=3)
        except TimeoutError:
            pass


def create_app(*, store=None, upstream=None, work_email=None, operator_ids=None, recover=True, notifications=None):
    discovery = discovery_enabled()
    hosting = hosting_enabled()

    @asynccontextmanager
    async def lifespan(application):
        mongo = None
        task = None
        event_task = None
        stop = asyncio.Event()
        async with httpx.AsyncClient(trust_env=False, follow_redirects=False) as http:
            try:
                active_store = store
                uri = os.getenv('MONGODB_URI')
                if active_store is None and uri:
                    mongo = MongoClient(uri, tz_aware=True, serverSelectionTimeoutMS=5000, timeoutMS=5000)
                    active_store = Socials(mongo[os.getenv('MONGODB_DATABASE', 'elo_socials')])
                application.state.socials = active_store
                application.state.upstream = upstream or Upstream(http)
                application.state.work_email = work_email or WorkEmailClient(http)
                application.state.notifications = notifications or Notifications(http)
                application.state.operators = frozenset(
                    operator_ids if operator_ids is not None else
                    (value.strip() for value in os.getenv('SOCIALS_OPERATOR_ACCOUNT_IDS', '').split(',') if value.strip())
                )
                application.state.reviewers = frozenset(
                    value.strip().casefold() for value in os.getenv('SOCIALS_REVIEWER_EMAILS', '').split(',')
                    if value.strip()
                )
                if active_store is not None:
                    await run_in_threadpool(active_store.ensure_indexes)
                    if discovery:
                        events = EventCatalogue(active_store)
                        await run_in_threadpool(events.ensure_indexes)
                        application.state.events = events
                        if recover:
                            event_task = asyncio.create_task(events.run())
                    if recover:
                        task = asyncio.create_task(recovery(active_store, stop))
                yield
            finally:
                stop.set()
                if event_task is not None:
                    event_task.cancel()
                    await asyncio.gather(event_task, return_exceptions=True)
                if task is not None:
                    await task
                if mongo is not None:
                    mongo.close()

    errors = {
        401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict',
        413: 'Content Too Large', 422: 'Unprocessable Content', 503: 'Service Unavailable',
    }
    app = FastAPI(title='elo Chats & Socials API', version='0.1.0', lifespan=lifespan,
                  responses={status: {'model': ErrorView, 'description': description}
                             for status, description in errors.items()})
    app.add_middleware(SocialsBodyLimit)

    @app.middleware('http')
    async def private_response(request, call_next):
        request.state.publish_by = deadline()
        response = await call_next(request)
        response.headers['Cache-Control'] = 'no-store'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        return response

    @app.exception_handler(Problem)
    async def problem(request, error):
        return JSONResponse({'detail': error.detail, 'code': error.code}, error.status)

    @app.exception_handler(RequestValidationError)
    async def validation(request, error):
        return JSONResponse({'detail': 'Some details are missing or too long. Check the form and try again.', 'code': 'validation'}, 422)

    @app.exception_handler(PyMongoError)
    async def storage(request, error):
        return JSONResponse({'detail': 'We couldn’t reach your saved work just now. Nothing was lost — try again in a moment.', 'code': 'storage'}, 503)

    @app.get('/health', include_in_schema=False)
    async def health():
        return {'status': 'ok'}

    @app.delete('/internal/v1/socials/account', status_code=204, include_in_schema=False)
    def delete_account(request: Request, background: BackgroundTasks, socials: Store,
                       account_id: Annotated[str, Depends(session_owner)]):
        notices = []
        socials.delete_account(account_id, notices.append if hosting else None)
        queue_notices(request, background, notices)

    if discovery:
        from app.external_events.catalogue import EventCatalogue
        from app.external_events.matching import interests, recommend
        from app.schemas import ExternalEvents

        def event_owner(account: Account, socials: Store):
            if not socials.peer_access(account):
                raise Problem('Your networking access is paused. Contact the elo team.', 403, 'access_required')
            return account

        @app.get(f'{PREFIX}/events/external', response_model=ExternalEvents)
        async def external_events(request: Request, account: Annotated[dict, Depends(event_owner)],
                                  personalise: bool = False):
            result = await run_in_threadpool(request.app.state.events.browse, account['id'])
            if personalise and result.items:
                goal, skills, limited = await interests(request.app.state.upstream, account['token'])
                ranked = await run_in_threadpool(recommend, result.items, goal, skills)
                return ExternalEvents(items=ranked, feeds=result.feeds, matching_limited=limited)
            return result

        @app.put(f'{PREFIX}/events/external/{{event_id}}/saved', response_model=Bookmark)
        def save_external_event(event_id: Identifier, command: Bookmark, request: Request,
                                account: Annotated[dict, Depends(event_owner)]):
            return request.app.state.events.bookmark(account['id'], event_id, command.saved, request.state.publish_by)

    if hosting:
        register_community_routes(app, get_socials, discovery=discovery)

    if dev_reset_enabled():
        @app.get(f'{PREFIX}/dev/role', include_in_schema=False)
        async def dev_role(account: Account, socials: Store):
            return {'role': await run_in_threadpool(socials.dev_roles.read, account['id'])}

        @app.put(f'{PREFIX}/dev/role', include_in_schema=False)
        async def dev_set_role(change: RoleChange, account: Account, socials: Store):
            return {'role': await run_in_threadpool(socials.dev_roles.write, account, change.role)}

    @app.get(f'{PREFIX}/workspace', response_model=Workspace)
    async def workspace(request: Request, account: Account, socials: Store):
        goal = None
        if await run_in_threadpool(socials.network_enabled, account):
            try:
                current = await asyncio.wait_for(
                    request.app.state.upstream.read('career', '/api/v1/career/goals/current', account['token']),
                    timeout=3,
                )
                candidate = current.get('goal')
                goal = candidate if isinstance(candidate, dict) else {}
            except Problem as error:
                if error.status in (401, 403):
                    raise
            except TimeoutError:
                pass
        result = await run_in_threadpool(socials.workspace, account, goal)
        return {**result, 'operator': await run_in_threadpool(can_review, request, account)}

    @app.get(PROFILE, response_model=MemberProfile)
    def own_profile(request: Request, account: Account, socials: Store):
        return socials.profiles.own(account, request.state.publish_by)

    @app.put(PROFILE, response_model=MemberProfile)
    def save_profile(command: SaveProfile, request: Request, account: Account, socials: Store):
        return socials.profiles.own(account, request.state.publish_by, command)

    @app.get(f'{PREFIX}/expert/listing', response_model=HostListing)
    def own_listing(account: Account, socials: Store):
        return socials.listings.mine(account['id'])

    @app.put(f'{PREFIX}/expert/listing', response_model=HostListing)
    def edit_listing(command: EditListing, account: Account, socials: Store):
        return socials.listings.mine(account['id'], command)

    @app.put(f'{PREFIX}/expert/availability', response_model=HostListing)
    def set_availability(command: Availability, account: Account, socials: Store):
        return socials.listings.mine(account['id'], command)

    @app.get(f'{APPLICATION}/status', response_model=ApplicationSummary)
    def expert_application_status(account: Account, socials: Store):
        return {'status': socials.applications.read(account['id'], summary=True)}

    @app.get(APPLICATION, response_model=ApplicationView)
    def expert_application(account: Account, socials: Store):
        return socials.applications.read(account['id'])

    @app.put(APPLICATION, response_model=ApplicationView)
    def save_application(command: SaveApplication, request: Request, account: Account, socials: Store):
        return socials.applications.draft(account['id'], command, request.state.publish_by)

    @app.post(f'{APPLICATION}/work-email/code', response_model=ApplicationView, responses=EMAIL_ERRORS)
    async def send_work_email(request: Request, command: ApplicationMutation, account: Account, socials: Store):
        return await socials.applications.email(account, command, request.app.state.work_email)

    @app.post(f'{APPLICATION}/work-email/verify', response_model=ApplicationView, responses={
        **EMAIL_ERRORS, 400: {'model': ErrorView, 'description': 'Incorrect work email code'},
    })
    async def verify_work_email(request: Request, command: VerifyEmail, account: Account, socials: Store):
        return await socials.applications.email(account, command, request.app.state.work_email)

    @app.post(f'{APPLICATION}/submit', response_model=ApplicationView)
    def submit_application(command: SubmitApplication, account: Account, socials: Store):
        return socials.applications.submit(account['id'], command)

    @app.put(f'{PREFIX}/experts/{{expert_id}}/saved', response_model=Bookmark, responses=NETWORK_ERRORS)
    def save_expert(expert_id: Identifier, command: Bookmark, request: Request, account: Account, socials: Store):
        target = socials.network_target(account, expert_id, removing=not command.saved)
        if command.saved:
            require_accepting(target)
        return socials.network.save(account['id'], target, command.saved, request.state.publish_by)

    @app.post(f'{PREFIX}/experts/{{expert_id}}/connection', response_model=Connection, responses=NETWORK_ERRORS)
    def change_connection(expert_id: Identifier, command: ChangeConnection, request: Request, account: Account, socials: Store):
        target = socials.network_target(account, expert_id, removing=command.action == 'withdraw')
        return socials.network.change(account, target, command, request.state.publish_by)

    @app.post(f'{PREFIX}/connections/{{connection_id}}/decision', response_model=IncomingConnection)
    def decide_connection(connection_id: UUID, command: DecideConnection, account: Account, socials: Store):
        return socials.network.decide(account['id'], connection_id, command, socials.peer_access(account))

    @app.get(CONVERSATIONS, response_model=list[Conversation])
    def conversations(account: Account, socials: Store):
        return socials.conversations(account)

    @app.get(f'{CONVERSATIONS}/{{connection_id}}/messages', response_model=MessagePage, responses=NETWORK_ERRORS)
    def messages(connection_id: UUID, account: Account, socials: Store, before: MessageId | None = None):
        return socials.messages.page(socials.participant(account, connection_id), before)

    @app.post(f'{CONVERSATIONS}/{{connection_id}}/messages', response_model=DirectMessage, responses=NETWORK_ERRORS)
    def send_message(connection_id: UUID, command: SendMessage, request: Request, background: BackgroundTasks,
                     account: Account, socials: Store):
        return socials.messages.send(socials.participant(account, connection_id), command, notifier(request, background))

    @app.post(f'{CONVERSATIONS}/{{connection_id}}/read', response_model=ReadReceipt, responses=NETWORK_ERRORS)
    def read_messages(connection_id: UUID, command: ReadMessages, account: Account, socials: Store):
        return socials.messages.mark_read(socials.participant(account, connection_id), command)

    @app.get(f'{PREFIX}/experts/{{expert_id}}/slots', response_model=list[Slot], responses=NETWORK_ERRORS)
    def list_slots(expert_id: Identifier, account: Account, socials: Store):
        return socials.slots(account, expert_id)

    @app.post(f'{PREFIX}/bookings', response_model=Booking, responses=NETWORK_ERRORS)
    def request_chat(command: RequestChat, request: Request, background: BackgroundTasks, account: Account, socials: Store):
        return socials.request_chat(account, command, request.state.publish_by, notifier(request, background))

    @app.get(f'{PREFIX}/expert/requests', response_model=list[Booking])
    def expert_requests(account: Account, socials: Store):
        return socials.assigned(account['id'])

    @app.post(f'{PREFIX}/bookings/{{booking_id}}/decision', response_model=Booking)
    def decide_chat(booking_id: UUID, command: DecideChat, request: Request, background: BackgroundTasks,
                    account: Account, socials: Store):
        return socials.decision(account['id'], str(booking_id), command, notifier(request, background))

    @app.post(f'{PREFIX}/bookings/{{booking_id}}/reports', response_model=ReportReceipt)
    def submit_report(booking_id: UUID, command: ReportCreate, request: Request, account: Account, socials: Store):
        return socials.report(account['id'], str(booking_id), command, request.state.publish_by)

    @app.get(f'{PREFIX}/agenda', response_model=list[Booking])
    def agenda(account: Account, socials: Store):
        return socials.agenda(account['id'])

    @app.patch(f'{PREFIX}/bookings/{{booking_id}}/follow-up', response_model=Booking)
    def update_follow_up(booking_id: UUID, command: FollowUp, account: Account, socials: Store):
        return socials.follow_up(account['id'], str(booking_id), command)

    @app.put(f'{PREFIX}/operator/members/{{member_id}}/access', response_model=Access, dependencies=[Depends(operator)])
    def set_access(member_id: Identifier, command: AccessUpdate, socials: Store, request: Request, background: BackgroundTasks):
        notices = []
        result = socials.set_access(member_id, command, notices.append if hosting else None)
        queue_notices(request, background, notices)
        return result

    @app.get(REVIEWS, response_model=list[ApplicationQueueItem], dependencies=[Depends(reviewer)])
    def review_queue(account: Account, socials: Store):
        return socials.applications.queue(account['id'])

    @app.get(f'{REVIEWS}/{{account_id}}', response_model=ReviewApplication, dependencies=[Depends(reviewer)])
    def review_application(account_id: Identifier, socials: Store):
        return socials.applications.review(account_id)

    @app.post(f'{REVIEWS}/{{account_id}}/decision', response_model=ApplicationDecision, dependencies=[Depends(reviewer)])
    def decide_application(account_id: Identifier, command: DecideApplication, account: Account, socials: Store):
        return socials.applications.decide(account_id, account['id'], command)

    @app.put(f'{PREFIX}/operator/experts/{{expert_id}}', response_model=Expert, dependencies=[Depends(operator)])
    def put_expert(expert_id: Identifier, command: ExpertUpdate, socials: Store):
        return socials.put_expert(expert_id, command)

    @app.post(f'{PREFIX}/operator/experts/{{expert_id}}/slots', response_model=Slot, dependencies=[Depends(operator)])
    def publish_slot(expert_id: Identifier, command: SlotCreate, socials: Store):
        return socials.publish_slot(expert_id, command)

    @app.get(f'{PREFIX}/operator/reports', response_model=list[Report], dependencies=[Depends(operator)])
    def report_queue(socials: Store):
        return socials.report_queue()

    return app


app = create_app()
