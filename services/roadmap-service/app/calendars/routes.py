import asyncio
import logging
import os
import secrets
from contextlib import asynccontextmanager

import httpx
from fastapi import Depends, Request
from starlette.concurrency import run_in_threadpool as thread

from elo_shared.runtime import Problem, authenticated, digest
from app.calendars.repository import cipher, seal, unseal
from app.calendars.sync import (FAILURES, PROVIDERS, apple_feeds, intervals, provider_client, synchronize,
                                upcoming)
from app.clients.google_calendar import (client_settings, consent_url, exchange, redirect_uri,
                                         revoke)
from app.clients.icloud import FEED
from app.planning.calendar_busy import calendar_busy
from app.schemas.calendars import (AppleDiscovery, CalendarRemoval, CalendarStatus, Consent, Disconnect,
                                    Discovery, Export, GoogleChoices, GoogleDiscovery, GoogleStart, Selection)

APPLE_FEED_LIMIT = 10
log = logging.getLogger(__name__)


def google_connections_enabled():
    return os.getenv('APP_ENV') == 'development'


def available(*, existing=False):
    try:
        cipher()
    except Problem:
        return []
    if not existing and not google_connections_enabled():
        return ['apple']
    return ['apple', 'google'] if all(client_settings().values()) and redirect_uri() else ['apple']


def require_provider(name, *, existing=False):
    if name not in available(existing=existing):
        raise Problem('This calendar provider is not configured.', 503, 'calendar_unavailable')


def public_id(provider, calendar_id):
    return digest([provider, calendar_id])[:24]


@asynccontextmanager
async def provider_errors():
    try:
        async with asyncio.timeout(25):
            yield
    except FAILURES:
        raise Problem('Check your calendar permissions and try connecting again.', 502, 'calendar_provider') from None


def add_apple_feed(owner, link, url, choice):
    feeds = apple_feeds(unseal(owner, 'apple', link['credentials'])) if link else {}
    feed = next((key for key, saved in feeds.items() if saved == url), FEED + digest(url)[:24])
    feeds[feed] = url
    if len(feeds) > APPLE_FEED_LIMIT:
        raise Problem(f'You can share up to {APPLE_FEED_LIMIT} Apple calendars. Remove one first.',
                      422, 'calendar_limit')
    selected = {item['id']: item for item in link.get('selected', [])}
    selected[feed] = {**choice, 'id': feed}
    return {'feeds': feeds}, list(selected.values())


async def offer(app, owner, name, credentials, edit, selected=frozenset(), destination=None):
    async with provider_errors():
        found = await provider_client(app.state.calendar_http, name, credentials).calendars()
        choices = {secrets.token_urlsafe(16): {'id': item['id'], 'name': item['name'][:200],
            'writable': edit and item['writable']} for item in found}
    ticket = await thread(app.state.calendars.ticket, owner, 'selection', [name, credentials, choices, edit])
    return {'ticket': ticket, 'calendars': [{**item, 'id': key, 'selected': item['id'] in selected,
                                             'destination': item['id'] == destination} for key, item in choices.items()]}


async def load_busy(request: Request, account=Depends(authenticated)):
    record = await thread(request.app.state.calendars.records.load, account['id'])
    token = calendar_busy.set(intervals(record))
    try:
        yield
    finally:
        calendar_busy.reset(token)


async def revoke_google(app, owner):
    """Withdraw elo's access to the account's Google Calendar; a failure never blocks deleting the account."""
    record = await thread(app.state.calendars.records.load, owner)
    if link := record.get('google'):
        try:
            credentials = unseal(owner, 'google', link['credentials'])
            token = credentials.get('refresh_token') if isinstance(credentials, dict) else None
            if isinstance(token, str) and token:
                await revoke(app.state.calendar_http, token)
        except (Problem, httpx.HTTPError):
            log.warning('Google Calendar access could not be revoked.')


def register_calendars(app):
    path = '/api/v1/roadmaps/calendars'

    @app.get(path, response_model=CalendarStatus)
    async def status(account=Depends(authenticated)):
        owner = account['id']
        record = await thread(app.state.calendars.records.load, owner)
        workspace = await thread(app.state.store.progress, owner)
        connections = []
        for name in PROVIDERS:
            if link := record.get(name):
                calendars = {item['id']: item['name'] for item in link['selected']}
                connections.append({'provider': name,
                    'calendars': [{'id': public_id(name, key), 'name': title} for key, title in calendars.items()],
                    'destination': calendars.get(link['destination']),
                    'synced_at': link.get('synced_at'), 'error': link.get('error')})
        return {'available': available(), 'connections': connections, 'workspace_version': workspace['version'],
                'busy': [{'start': start, 'end': end} for start, end in intervals(record)]}

    @app.post(path + '/google', response_model=Consent)
    async def google(body: GoogleStart, account=Depends(authenticated)):
        require_provider('google')
        verifier = secrets.token_urlsafe(48)
        state = await thread(app.state.calendars.ticket, account['id'], 'oauth', [verifier, body.edit])
        return {'url': consent_url(body.edit, state, verifier), 'state': state}

    @app.post(path + '/discover', response_model=Discovery)
    async def discover(body: GoogleDiscovery | AppleDiscovery, account=Depends(authenticated)):
        name = body.provider
        require_provider(name)
        owner = account['id']
        if isinstance(body, GoogleDiscovery):
            verifier, edit = await thread(app.state.calendars.consume, owner, 'oauth', body.state)
            async with provider_errors():
                token = await exchange(app.state.calendar_http, body.code.get_secret_value(), verifier)
            return await offer(app, owner, name, {'refresh_token': token}, edit)
        return await offer(app, owner, name, {'url': body.url.get_secret_value()}, False)

    @app.post(path + '/choices', response_model=Discovery)
    async def choices(body: GoogleChoices, account=Depends(authenticated)):
        require_provider(body.provider, existing=True)
        owner = account['id']
        record = await thread(app.state.calendars.records.load, owner)
        if not (link := record.get(body.provider)):
            raise Problem('Reconnect your calendar to continue.', 409, 'calendar_expired')
        return await offer(app, owner, body.provider, unseal(owner, body.provider, link['credentials']),
                           link.get('edit', link['destination'] is not None),
                           {item['id'] for item in link['selected']}, link['destination'])

    @app.post(path + '/connect', response_model=CalendarStatus)
    async def connect(body: Selection, account=Depends(authenticated)):
        repo = app.state.calendars
        owner = account['id']
        name, credentials, choices, *consent = await thread(repo.consume, owner, 'selection', body.ticket)
        edit = consent[0] if consent else any(item['writable'] for item in choices.values())
        if (not set(body.selected).issubset(choices) or (body.destination and
                (body.destination not in body.selected or not choices[body.destination]['writable']))):
            raise Problem('Choose a calendar with the required access.', 422, 'calendar_selection')
        destination = choices[body.destination]['id'] if body.destination else None
        async with repo.editing(owner) as record:
            previous = record.get(name, {})
            if name == 'google' and not google_connections_enabled():
                if not previous or unseal(owner, name, previous['credentials']) != credentials:
                    raise Problem('New Google Calendar connections are unavailable.', 503, 'calendar_unavailable')
            selected = [choices[key] for key in dict.fromkeys(body.selected)]
            if name == 'apple':
                credentials, selected = add_apple_feed(owner, previous, credentials['url'], selected[0])
            record[name] = {'credentials': seal(owner, name, credentials),
                'selected': selected, 'destination': destination, 'edit': edit, 'busy': previous.get('busy', []),
                'published': previous.get('published', {}) if destination == previous.get('destination') else {}}
            await synchronize(app, record, account)
            if not record[name].get('synced_at'):
                raise Problem('Could not read the selected calendars. Check access and reconnect.', 502, 'calendar_provider')
        return await status(account)

    @app.post(path + '/disconnect', response_model=CalendarStatus)
    async def disconnect(body: Disconnect, account=Depends(authenticated)):
        async with app.state.calendars.editing(account['id']) as record:
            record.pop(body.provider, None)
            if not any(record.get(name) for name in PROVIDERS):
                await synchronize(app, record, account)
        return await status(account)

    @app.post(path + '/remove', response_model=CalendarStatus)
    async def remove(body: CalendarRemoval, account=Depends(authenticated)):
        owner = account['id']
        name = body.provider
        async with app.state.calendars.editing(owner) as record:
            link = record.get(name, {})
            removed = next((item['id'] for item in link.get('selected', [])
                            if public_id(name, item['id']) == body.calendar), None)
            if removed is None:
                raise Problem('Choose a connected calendar.', 404, 'calendar_missing')
            link['selected'] = [item for item in link['selected'] if item['id'] != removed]
            if not link['selected']:
                del record[name]
            else:
                link.setdefault('edit', link['destination'] is not None)
                if link['destination'] == removed:
                    link.update(destination=None, published={})
                if name == 'apple':
                    feeds = apple_feeds(unseal(owner, name, link['credentials']))
                    del feeds[removed]
                    link['credentials'] = seal(owner, name, {'feeds': feeds})
            await synchronize(app, record, account)
        return await status(account)

    @app.post(path + '/sync', response_model=CalendarStatus)
    async def sync(account=Depends(authenticated)):
        async with app.state.calendars.editing(account['id']) as record:
            await synchronize(app, record, account)
        return await status(account)

    @app.post(path + '/export', response_model=Export)
    async def export(body: Export, account=Depends(authenticated)):
        owner = account['id']
        row = await thread(app.state.store.load, owner)
        sessions = upcoming(row, app.state.clock(), account)
        ids = [key for key in body.ids if key in sessions]
        return {'ids': await thread(app.state.calendars.claim, owner, ids)}
