import copy
import json
import os
import re
import secrets
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta

from cryptography.fernet import Fernet, InvalidToken
from elo_shared.runtime import MemoryStore, Problem, Store, digest
from starlette.concurrency import run_in_threadpool as thread

from app.clients.icloud import FEED


def cipher():
    try:
        return Fernet(os.environ['ROADMAP_CALENDAR_KEY'])
    except (KeyError, ValueError):
        raise Problem('Calendar connections are not configured.', 503, 'calendar_unavailable') from None


def seal(owner, purpose, data):
    return cipher().encrypt(json.dumps([owner, purpose, data]).encode()).decode()


def unseal(owner, purpose, encrypted, ttl=None):
    try:
        account, kind, data = json.loads(cipher().decrypt(encrypted, ttl=ttl))
        if account == owner and purpose == kind:
            return data
    except InvalidToken:
        raise Problem('Reconnect your calendar to continue.', 409, 'calendar_expired') from None
    raise Problem('Reconnect your calendar to continue.', 409, 'calendar_expired')


class Calendars:
    def __init__(self, store):
        database = getattr(store, 'database', None)
        if database is None and isinstance(store, MemoryStore):
            self.records = MemoryStore()
            self.exports = MemoryStore()
            self.tickets = MemoryStore()
        else:
            self.records = Store()
            self.exports = Store()
            self.tickets = Store()
            if database is not None:
                self.records.rows = database.calendar_connections
                self.exports.rows = database.calendar_exports
                self.tickets.rows = database.calendar_tickets

    def owners(self):
        if isinstance(self.records, MemoryStore):
            return []
        if self.records.rows is None:
            return []
        return [row['_id'] for row in self.records.rows.find(
            {'$or': [{'google': {'$exists': True}}, {'apple': {'$exists': True}}]}, {'_id': 1})]

    def remove_apple_passwords(self):
        if isinstance(self.records, MemoryStore) or self.records.rows is None:
            return
        # Apple links made before share-link feeds held CalDAV calendars and an encrypted Apple password.
        self.records.rows.update_many({'apple': {'$exists': True},
                                       'apple.selected.id': {'$not': re.compile('^' + FEED)}},
                                      {'$unset': {'apple': ''}, '$inc': {'version': 1}})

    def claim(self, owner, ids):
        for _ in range(4):
            row = self.exports.load(owner)
            seen = set(row.get('sessions', []))
            fresh = [key for key in dict.fromkeys(ids) if digest(key) not in seen]
            if not fresh:
                return []
            row['sessions'] = sorted(seen.union(map(digest, fresh)))
            try:
                self.exports.cas(owner, row['version'], row)
                return fresh
            except Problem as exc:
                if exc.status != 409:
                    raise
        raise Problem('Another download is in progress. Try again.')

    @asynccontextmanager
    async def editing(self, owner):
        row = await thread(self.records.load, owner)
        now = datetime.now(UTC)
        if row.get('until', now) > now:
            raise Problem('Calendar sync is in progress. Try again shortly.', 409, 'calendar_busy')
        row['until'] = now + timedelta(minutes=3)
        row = await thread(self.records.cas, owner, row['version'], row)
        saved = copy.deepcopy(row)
        try:
            yield row
            saved = row
        finally:
            row = saved
            row.pop('until')
            await thread(self.records.cas, owner, row['version'], row)

    def ticket(self, owner, purpose, data):
        nonce = secrets.token_urlsafe(32)
        identifier = digest([owner, purpose])
        if getattr(self.tickets, 'rows', None) is not None:
            self.tickets.rows.create_index('expires_at', expireAfterSeconds=0)
        row = self.tickets.load(identifier)
        row.update(owner=owner, nonce=digest(nonce), payload=seal(owner, purpose, data),
                   expires_at=datetime.now(UTC) + timedelta(minutes=10))
        self.tickets.cas(identifier, row['version'], row)
        return nonce

    def consume(self, owner, purpose, ticket):
        identifier = digest([owner, purpose])
        row = self.tickets.load(identifier)
        if row.get('nonce') != digest(ticket):
            raise Problem('Start the calendar connection again.', 409, 'calendar_expired')
        payload = row.pop('payload')
        del row['nonce']
        self.tickets.cas(identifier, row['version'], row)
        return unseal(owner, purpose, payload, 600)
