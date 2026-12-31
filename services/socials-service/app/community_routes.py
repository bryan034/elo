import asyncio
import logging
from typing import Annotated
from uuid import UUID

from elo_shared.runtime import ErrorView, authenticated
from fastapi import BackgroundTasks, Depends, FastAPI, Query, Request
from starlette.concurrency import run_in_threadpool

from app.bookings import Socials
from app.community_events import event_view
from app.schemas import (
    CommunityDiscovery, CommunityEvent, CommunityEventList, EventAction, EventAttendees, EventCalendar,
    EventSave, RegistrationAction,
)

COMMUNITY = '/api/v1/socials/events/community'
NOTICE_CONCURRENCY = 8
NOTICE_TIMEOUT = 30
logger = logging.getLogger(__name__)


async def send_notices(send, notices, slots):
    queue = iter(notices)

    async def deliver():
        for notice in queue:
            async with slots:
                await send(notice)

    try:
        async with asyncio.timeout(NOTICE_TIMEOUT):
            await asyncio.gather(*(deliver() for _ in range(min(NOTICE_CONCURRENCY, len(notices)))))
    except TimeoutError:
        logger.warning('Event notification delivery timed out.')


def queue_notices(request, background, notices):
    if notices:
        background.add_task(send_notices, request.app.state.notifications.send, notices, request.app.state.notice_slots)


def register_community_routes(app: FastAPI, get_socials, *, discovery):
    Store = Annotated[Socials, Depends(get_socials)]
    app.state.notice_slots = asyncio.Semaphore(NOTICE_CONCURRENCY)

    def member(account: Annotated[dict, Depends(authenticated)], socials: Store):
        socials.community_events.require_access(account)
        return account

    Member = Annotated[dict, Depends(member)]

    def change(request, background, account, socials, event_id, command):
        notices = []
        result = socials.community_events.change(account, event_id, command, request.state.publish_by, notices.append)
        queue_notices(request, background, notices)
        return result

    @app.get(COMMUNITY, response_model=CommunityDiscovery, response_model_exclude_unset=True)
    async def community_discovery(account: Member, socials: Store, request: Request, after: UUID | None = None,
                                  personalise: bool = False):
        page = await run_in_threadpool(socials.community_events.discover, after)
        if discovery and personalise and page['items']:
            from app.external_events.matching import interests, recommend

            goal, skills, limited = await interests(request.app.state.upstream, account['token'])
            page['items'] = await run_in_threadpool(recommend, CommunityDiscovery.model_validate(page).items, goal, skills)
            page['matching_limited'] = limited
        return page

    @app.post(COMMUNITY, response_model=CommunityEvent, responses={429: {'model': ErrorView}})
    def create_event(command: EventSave, request: Request, account: Member, socials: Store):
        return socials.community_events.create(account, command, request.state.publish_by)

    @app.get(f'{COMMUNITY}/hosting', response_model=CommunityEventList)
    def hosted_events(account: Member, socials: Store, after: UUID | None = None):
        return socials.community_events.mine(account['id'], 'hosting', after)

    @app.get(f'{COMMUNITY}/going', response_model=CommunityEventList)
    def attending_events(account: Member, socials: Store, after: UUID | None = None):
        return socials.community_events.mine(account['id'], 'going', after)

    @app.get(f'{COMMUNITY}/calendar', response_model=EventCalendar)
    def event_calendar(account: Member, socials: Store, after: UUID | None = None):
        return socials.community_events.mine(account['id'], 'calendar', after)

    @app.get(f'{COMMUNITY}/{{event_id}}', response_model=CommunityEvent)
    def community_event(event_id: UUID, account: Member, socials: Store):
        return event_view(socials.community_events.read(account['id'], event_id), account['id'])

    @app.get(f'{COMMUNITY}/{{event_id}}/attendees', response_model=EventAttendees)
    def event_attendees(event_id: UUID, account: Member, socials: Store):
        return socials.community_events.attendees(account['id'], event_id)

    @app.delete(f'{COMMUNITY}/{{event_id}}', status_code=204)
    def discard_draft(event_id: UUID, expected_version: Annotated[int, Query(ge=1, le=9007199254740991)],
                      account: Member, socials: Store):
        socials.community_events.discard(account['id'], event_id, expected_version)

    @app.put(f'{COMMUNITY}/{{event_id}}', response_model=CommunityEvent)
    def edit_event(event_id: UUID, command: EventSave, request: Request, background: BackgroundTasks,
                   account: Member, socials: Store):
        return change(request, background, account, socials, event_id, command)

    @app.post(f'{COMMUNITY}/{{event_id}}/status', response_model=CommunityEvent)
    def event_status(event_id: UUID, command: EventAction, request: Request, background: BackgroundTasks,
                     account: Member, socials: Store):
        return change(request, background, account, socials, event_id, command)

    @app.post(f'{COMMUNITY}/{{event_id}}/registration', response_model=CommunityEvent)
    def event_registration(event_id: UUID, command: RegistrationAction, request: Request, background: BackgroundTasks,
                           account: Member, socials: Store):
        return change(request, background, account, socials, event_id, command)
