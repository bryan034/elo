import asyncio
import secrets

from fastapi import Depends, Request
from starlette.concurrency import run_in_threadpool as thread

from elo_shared.runtime import Problem, authenticated
from app.calendars.repository import cipher, seal
from app.calendars.sync import FAILURES, PROVIDERS, intervals, provider_client, synchronize, upcoming
from app.clients.google_calendar import client_settings, consent_url, exchange, redirect_uri
from app.planning.calendar_busy import calendar_busy
from app.schemas.calendars import (AppleDiscovery, CalendarStatus, Consent, Disconnect,
                                    Discovery, Export, GoogleDiscovery, GoogleStart, Selection)


def available():
    try:
        cipher()
    except Problem:
        return []
    return ['apple', 'google'] if all(client_settings().values()) and redirect_uri() else ['apple']


def require_provider(name):
    if name not in available():
        raise Problem('This calendar provider is not configured.', 503, 'calendar_unavailable')


async def load_busy(request: Request, account=Depends(authenticated)):
    record = await thread(request.app.state.calendars.records.load, account['id'])
    token = calendar_busy.set(intervals(record))
    try:
        yield
    finally:
        calendar_busy.reset(token)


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
                connections.append({'provider': name, 'names': list(calendars.values()),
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
        client = app.state.calendar_http
        try:
            async with asyncio.timeout(25):
                if isinstance(body, GoogleDiscovery):
                    verifier, edit = await thread(app.state.calendars.consume, owner, 'oauth', body.state)
                    credentials = {'refresh_token': await exchange(client, body.code.get_secret_value(), verifier)}
                else:
                    edit = body.edit
                    credentials = {'email': body.email, 'password': body.password.get_secret_value()}
                found = await provider_client(client, name, credentials).calendars()
                choices = {secrets.token_urlsafe(16): {'id': item['id'], 'name': item['name'][:200],
                    'writable': edit and item['writable']} for item in found}
        except FAILURES:
            raise Problem('Check your calendar permissions and try connecting again.', 502, 'calendar_provider') from None
        ticket = await thread(app.state.calendars.ticket, owner, 'selection', [name, credentials, choices])
        return {'ticket': ticket, 'calendars': [{**item, 'id': key} for key, item in choices.items()]}

    @app.post(path + '/connect', response_model=CalendarStatus)
    async def connect(body: Selection, account=Depends(authenticated)):
        repo = app.state.calendars
        owner = account['id']
        name, credentials, choices = await thread(repo.consume, owner, 'selection', body.ticket)
        if (not set(body.selected).issubset(choices) or (body.destination and
                (body.destination not in body.selected or not choices[body.destination]['writable']))):
            raise Problem('Choose a calendar with the required access.', 422, 'calendar_selection')
        destination = choices[body.destination]['id'] if body.destination else None
        async with repo.editing(owner) as record:
            previous = record.get(name, {})
            record[name] = {'credentials': seal(owner, name, credentials),
                'selected': [choices[key] for key in dict.fromkeys(body.selected)], 'destination': destination,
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
