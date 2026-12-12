import asyncio
import copy
import logging
from datetime import UTC, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from elo_shared.runtime import Problem, digest, stamp
from pymongo.errors import PyMongoError
from starlette.concurrency import run_in_threadpool as thread

from app.calendars.repository import unseal
from app.clients.google_calendar import GoogleCalendar, GoogleError
from app.clients.icloud import FEED, ICloud, ICloudError
from app.planning.calendar_busy import calendar_busy, reconcile_calendar
from app.planning.sessions import calendar, move_sessions
from app.planning.state import planner_state
from app.planning.tasks import ensure_tasks, finished_sessions, slot_id
from app.planning.visibility import active_visibility
from app.schemas.roadmap import SessionMove

PROVIDERS = ('google', 'apple')
FAILURES = (httpx.HTTPError, GoogleError, ICloudError, ValueError, KeyError, TypeError,
            OverflowError, ZoneInfoNotFoundError, TimeoutError)
RETRY = 'Sync failed. Try again or reconnect this calendar.'
log = logging.getLogger(__name__)


def apple_feeds(credentials):
    return dict(credentials['feeds']) if 'feeds' in credentials else {FEED: credentials['url']}


class AppleFeeds:
    def __init__(self, feeds):
        self.feeds = feeds

    async def events(self, calendar_id, start, end, zone):
        return await ICloud(self.feeds[calendar_id]).events(FEED, start, end, zone)


def provider_client(client, provider, credentials):
    if provider == 'google':
        return GoogleCalendar(client, credentials['refresh_token'])
    if 'feeds' in credentials:
        return AppleFeeds(credentials['feeds'])
    return ICloud(credentials['url'])


def intervals(record):
    return tuple((start, end) for provider in PROVIDERS for start, end in record.get(provider, {}).get('busy', []))


def upcoming(row, now, account):
    state = planner_state(row)
    plan = state['active']
    if not plan:
        return {}
    access = active_visibility(state, account, now)
    zone = ZoneInfo(plan['config']['time_zone'])
    sessions = {}
    for task in ensure_tasks(plan):
        if task.get('removed') or task['status'] == 'completed' or not access.task_visible(task):
            continue
        done = finished_sessions(task)
        for i, slot in enumerate(task['schedule']):
            key = slot_id(task, i)
            start = datetime.fromisoformat(f"{slot['date']}T{slot['start_time']}").replace(tzinfo=zone)
            if key not in done and now <= start < now + timedelta(days=367):
                sessions[key] = (task['title'], start, start + timedelta(minutes=slot['duration_minutes']))
    return sessions


def event_key(owner, destination, session):
    return digest([owner, destination, session])[:48]


async def read_events(provider, link, now, zone, known):
    busy = []
    managed = {}
    first, last = now - timedelta(days=1), now + timedelta(days=367)
    for item in link['selected']:
        events = await provider.events(item['id'], first, last, zone)
        for event in events:
            if event['start'].tzinfo is None or event['end'].tzinfo is None or event['start'] >= event['end']:
                raise ValueError()
            key = event['uid'].removesuffix('@elo')
            if item['id'] == link['destination'] and event['uid'].endswith('@elo') and key in known:
                managed[key] = event
            elif event['busy'] and event['start'] < last and event['end'] > first:
                busy.append([max(first, event['start'].astimezone(UTC)), min(last, event['end'].astimezone(UTC))])
            if len(busy) > 12000:
                raise ValueError()
    merged = []
    for start, end in sorted(busy):
        if merged and start <= merged[-1][1]:
            merged[-1][1] = max(end, merged[-1][1])
        else:
            merged.append([start, end])
    link.update(busy=merged, synced_at=now, error=None)
    return managed


def accept_moves(plan, now, link, remote, sessions, owner):
    if not plan or not link['destination']:
        return
    capacity = calendar(plan, now)
    for session, (title, start, end) in sessions.items():
        key = event_key(owner, link['destination'], session)
        event = remote.get(key)
        prior = link['published'].get(key)
        if not event or not prior or prior['hash'] != digest([title, start, end]):
            continue
        if start == event['start'] or end - start != event['end'] - event['start']:
            continue
        moved = event['start'].astimezone(start.tzinfo)
        if moved.second or moved.microsecond:
            continue
        try:
            move_sessions(plan, capacity, [SessionMove(session_id=session, date=moved.date(), start_time=moved.strftime('%H:%M'))])
        except Problem:
            continue


async def publish(provider, link, owner, sessions, remote, now, withheld):
    destination = link['destination']
    if not destination:
        return
    previous = link['published']
    wanted = {event_key(owner, destination, ident): values for ident, values in sessions.items()}
    for key in list(previous):
        if key in wanted or key in withheld:
            continue
        if key in remote and remote[key]['start'] >= now:
            await provider.delete(destination, remote[key])
        del previous[key]
    for key, (title, start, end) in wanted.items():
        fingerprint = digest([title, start, end])
        prior = previous.get(key)
        event = remote.get(key)
        if prior and not event:
            continue
        if (event and event['start'] == start and event['end'] == end
                and prior and prior['hash'] == fingerprint and prior['etag'] == event['etag']):
            continue
        result = await provider.put(destination, key, title, start, end, event)
        previous[key] = {'hash': fingerprint, 'etag': result['etag']}


async def save_changes(store, row, before):
    plan = row['planner']['active']
    if plan != before:
        plan.update(id=str(uuid4()), updated_at=stamp(), request_hash=digest(plan))
        await thread(store.save_result, row['_id'], plan)
        await thread(store.cas, row['_id'], row['version'], row)


async def synchronize(app, record, account):
    owner = record['_id']
    now = app.state.clock()
    store = app.state.store
    row = await thread(store.load, owner)
    state = planner_state(row)
    plan = state['active']
    zone = ((plan or {}).get('config') or state['config'] or {}).get('time_zone', 'Asia/Singapore')
    before = copy.deepcopy(plan)
    sessions = upcoming(row, now, account)
    loaded = []
    for name in PROVIDERS:
        if not (link := record.get(name)):
            continue
        try:
            provider = provider_client(app.state.calendar_http, name, unseal(owner, name, link['credentials']))
            known = set(link['published']) | {event_key(owner, link['destination'], key) for key in sessions}
            async with asyncio.timeout(25):
                remote = await read_events(provider, link, now, zone, known)
            loaded.append((provider, link, remote))
        except (*FAILURES, Problem):
            link['error'] = RETRY
    if row.get('pending') or (not loaded and any(record.get(name) for name in PROVIDERS)):
        return
    token = calendar_busy.set(intervals(record))
    try:
        for _, link, remote in loaded:
            accept_moves(plan, now, link, remote, sessions, owner)
        if plan:
            reconcile_calendar(row, now)
            await save_changes(store, row, before)
        sessions = upcoming(row, now, account)
        all_slots = {slot_id(task, i) for task in ensure_tasks(plan) if not task.get('removed')
                     for i in range(len(task['schedule']))} if plan else set()
        for provider, link, remote in loaded:
            withheld = {event_key(owner, link['destination'], ident) for ident in all_slots - sessions.keys()}
            try:
                async with asyncio.timeout(25):
                    await publish(provider, link, owner, sessions, remote, now, withheld)
            except FAILURES:
                link['error'] = RETRY
    finally:
        calendar_busy.reset(token)


async def planning_intervals(app, account):
    repo = app.state.calendars
    record = await thread(repo.records.load, account['id'])
    if any(record.get(name) for name in PROVIDERS):
        try:
            async with repo.editing(account['id']) as record:
                await synchronize(app, record, account)
        except Problem as exc:
            if exc.status != 409:
                raise
            record = await thread(repo.records.load, account['id'])
    return intervals(record)


async def background_sync(app):
    repo = app.state.calendars
    slots = asyncio.Semaphore(4)

    async def refresh(owner):
        async with slots:
            try:
                async with repo.editing(owner) as record:
                    await synchronize(app, record, {})
            except (Problem, PyMongoError, *FAILURES):
                log.warning('Calendar refresh deferred.')

    while True:
        await asyncio.sleep(60)
        try:
            owners = await thread(repo.owners)
            await asyncio.gather(*(refresh(owner) for owner in owners))
        except PyMongoError:
            log.warning('Calendar storage unavailable.')
