import asyncio
import logging
import os
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx
from elo_shared.runtime import Problem, digest
from pymongo import UpdateMany
from pymongo.errors import DuplicateKeyError, PyMongoError
from starlette.concurrency import run_in_threadpool

from app.external_events.matching import event_keys, grouped, merged
from app.external_events.providers import MAX_RECORDS, PROVIDERS
from app.schemas import EventFeed, EventListing, ExternalEvent, ExternalEvents

logger = logging.getLogger(__name__)
MAX_BYTES = 1024 * 1024


def seconds(key, default):
    try:
        return min(604800, max(900, int(os.getenv(key, str(default)))))
    except ValueError:
        return default


async def download(http, provider):
    async with asyncio.timeout(20):
        async with http.stream('GET', provider.url, follow_redirects=False, timeout=10,
                               headers={'Accept-Encoding': 'identity', 'User-Agent': 'elo-event-discovery/1.0'}) as response:
            response.raise_for_status()
            if response.status_code != 200 or response.headers.get('content-encoding', 'identity') != 'identity':
                raise ValueError('Unexpected provider response')
            data = bytearray()
            async for chunk in response.aiter_bytes():
                if len(data) + len(chunk) > MAX_BYTES:
                    raise ValueError('Oversized provider response')
                data.extend(chunk)
    return await run_in_threadpool(provider.parse, bytes(data))


def session_keys(group):
    return sorted({digest(key) for event in group for key in event_keys(event) if key[0] != 'id'})


def bookmark_selector(ids, keys):
    by_id = {'event_ids': {'$in': ids}}
    if not keys:
        return by_id
    return {'$or': [by_id, {'session_keys.0': {'$exists': True}, 'session_keys': {'$in': keys}}]}


def bookmark_expiry(expiry, ids):
    if expiry is None:
        return {'$set': {'expires_at': None}}
    return [{'$set': {'expires_at': {'$cond': [
        {'$and': [{'$eq': [{'$size': '$event_ids'}, 1]}, {'$in': [{'$first': '$event_ids'}, ids]}]},
        expiry, {'$max': ['$expires_at', expiry]},
    ]}}}]


class EventCatalogue:
    def __init__(self, socials):
        self.feeds = socials.event_feeds
        self.saved = socials.event_bookmarks
        self.erasures = socials.erasures
        self.interval = seconds('ELO_EVENT_REFRESH_SECONDS', 21600)
        self.cache_seconds = seconds('ELO_EVENT_CACHE_SECONDS', 86400)

    def ensure_indexes(self):
        self.saved.create_index([('member_id', 1), ('event_ids', 1)], unique=True)
        self.saved.create_index('event_ids')
        self.saved.create_index([('session_keys', 1), ('member_id', 1)], unique=True,
                                partialFilterExpression={'session_keys.0': {'$exists': True}})
        self.saved.create_index('expires_at', expireAfterSeconds=0)
        self.saved.create_index('publish_by', expireAfterSeconds=0, name='expire_unpublished_bookmarks')
        self.erasures.recover(self.saved, 'member_id')

    def claim(self, name, now, lease):
        expires = now + timedelta(minutes=1)
        try:
            self.feeds.update_one(
                {'_id': name, '$or': [
                    {'next_attempt': {'$lte': now}},
                    {'next_attempt': {'$not': {'$type': 'date'}}},
                ]},
                {'$set': {'lease': lease, 'next_attempt': expires}}, upsert=True,
            )
        except DuplicateKeyError:
            current = self.feeds.find_one({'_id': name}, {'next_attempt': 1}) or {}
            due = current.get('next_attempt')
            return due if isinstance(due, datetime) else expires
        return None

    async def refresh(self, http, provider):
        now = datetime.now(UTC)
        lease = uuid4().hex
        due = await run_in_threadpool(self.claim, provider.name, now, lease)
        if due:
            return due
        try:
            snapshot = await download(http, provider)
            update = {'listings': [item.model_dump(mode='json') for item in snapshot.active],
                      'withdrawn': [digest(key) for item in snapshot.cancelled for key in event_keys(item)],
                      'refreshed_at': now, 'failed': False}
            delay = max(self.interval, provider.minimum_seconds)
        except Exception as error:
            logger.warning('Event refresh failed for %s (%s).', provider.name, type(error).__name__)
            update = {'failed': True}
            delay = 300
        due = now + timedelta(seconds=delay)
        written = await run_in_threadpool(
            self.feeds.update_one, {'_id': provider.name, 'lease': lease},
            {'$set': {**update, 'next_attempt': due}, '$unset': {'lease': ''}},
        )
        if written.matched_count and not update['failed'] and snapshot.active:
            await run_in_threadpool(self.update_expiries, snapshot.active)
        return due

    def update_expiries(self, listings):
        by_expiry = {}
        for item in listings:
            by_expiry.setdefault(item.expiry(), []).append(item)
        updates = []
        for expiry, records in by_expiry.items():
            ids = [event.id for event in records]
            selector = bookmark_selector(ids, session_keys(records))
            updates.append(UpdateMany({**selector, 'expires_at': {'$ne': expiry}}, bookmark_expiry(expiry, ids)))
        self.saved.bulk_write(updates)

    async def schedule(self, http, provider):
        while True:
            try:
                due = await self.refresh(http, provider)
                delay = (due - datetime.now(UTC)).total_seconds()
            except PyMongoError as error:
                logger.warning('Event cache unavailable for %s (%s).', provider.name, type(error).__name__)
                delay = 60
            await asyncio.sleep(max(delay, 1))

    async def run(self):
        async with httpx.AsyncClient(trust_env=False, follow_redirects=False) as http:
            async with asyncio.TaskGroup() as workers:
                for provider in PROVIDERS:
                    workers.create_task(self.schedule(http, provider))

    def read_feed(self, provider, row, now):
        updated = row.get('refreshed_at')
        if not updated:
            return ('unavailable' if row.get('failed') else 'refreshing'), []
        age = max(provider.minimum_seconds, self.interval, self.cache_seconds)
        if not isinstance(updated, datetime) or updated <= now - timedelta(seconds=age):
            return 'unavailable', []
        records = row.get('listings')
        if not isinstance(records, list) or len(records) > MAX_RECORDS:
            return 'unavailable', []
        if not isinstance(row.get('withdrawn', []), list):
            return 'unavailable', []
        try:
            items = [EventListing.model_validate(value) for value in records]
        except ValueError:
            return 'unavailable', []
        return ('stale' if row.get('failed') else 'ready'), items

    def current(self, now):
        feeds = []
        listings = []
        withdrawn = set()
        snapshots = {row['_id']: row for row in self.feeds.find({'_id': {'$in': [p.name for p in PROVIDERS]}})}
        for provider in PROVIDERS:
            row = snapshots.get(provider.name, {})
            updated = row.get('refreshed_at')
            status, items = self.read_feed(provider, row, now)
            if status in ('ready', 'stale'):
                withdrawn.update(key for key in row.get('withdrawn', []) if isinstance(key, str))
            for item in items:
                expiry = item.expiry()
                if expiry is None or expiry > now:
                    listings.append(item)
            feeds.append(EventFeed(name=provider.name, status=status,
                                   refreshed_at=updated if isinstance(updated, datetime) else None))
        groups = grouped(listings)
        if withdrawn:
            groups = [group for group in groups if not any(
                digest(key) in withdrawn for item in group for key in event_keys(item)
            )]
        return groups, feeds

    def browse(self, owner):
        now = datetime.now(UTC)
        groups, feeds = self.current(now)
        bookmarks = set()
        sessions = set()
        for row in self.saved.find({'member_id': owner, 'publish_by': {'$exists': False}}):
            bookmarks.update(row['event_ids'])
            sessions.update(row.get('session_keys', []))
        items = []
        for group in groups:
            item = merged(group)
            if item.registration_closes and item.registration_closes <= now:
                item.registration_url = None
            saved = any(row.id in bookmarks for row in group)
            if not saved and sessions:
                saved = not sessions.isdisjoint(session_keys(group))
            items.append(ExternalEvent(**item.model_dump(), saved=saved, match_reasons=[]))
        items.sort(key=lambda item: (item.starts_at is None, item.starts_at, item.title.casefold(), item.id))
        return ExternalEvents(items=items, feeds=feeds, matching_limited=False)

    def bookmark(self, owner, event_id, saved, publish_by):
        groups, _ = self.current(datetime.now(UTC))
        group = next((group for group in groups if any(item.id == event_id for item in group)), [])
        ids = list(dict.fromkeys(item.id for item in group)) or [event_id]
        keys = session_keys(group)
        selector = {'member_id': owner, **bookmark_selector(ids, keys)}
        if not saved:
            self.saved.delete_many(selector)
            return {'saved': False}
        if not group:
            raise Problem('This event is no longer available.', 404, 'event_not_found')
        row = {'member_id': owner, 'event_ids': ids, 'session_keys': keys,
               'publish_by': publish_by, 'expires_at': merged(group).expiry()}
        try:
            self.saved.insert_one(row)
        except DuplicateKeyError:
            row = self.saved.find_one_and_update(selector, bookmark_expiry(row['expires_at'], ids))
        if row is None or not self.erasures.publish(self.saved, row, owner):
            raise Problem('Your saved events changed. Refresh and try again.', 409, 'event_changed')
        return {'saved': True}
