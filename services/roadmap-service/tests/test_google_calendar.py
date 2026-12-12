import asyncio
import json
from datetime import timedelta
from urllib.parse import parse_qs, urlparse

import httpx
import pytest

from app.clients.google_calendar import GoogleCalendar, GoogleError, consent_url, exchange
from planner_fixtures import NOW


def test_google_offline_consent_and_scopes(monkeypatch):
    monkeypatch.setenv('GOOGLE_CLIENT_ID', 'test')
    monkeypatch.setenv('ROADMAP_GOOGLE_REDIRECT_URI', 'https://example.invalid/calendar-oauth.html')
    for edit in (False, True):
        params = parse_qs(urlparse(consent_url(edit, 'state', 'verifier')).query)
        assert params['access_type'] == ['offline']
        assert params['state'] == ['state'] and params['code_challenge_method'] == ['S256']
        assert params['scope'][0].endswith('calendar.events' if edit else 'calendar.events.readonly')


def test_google_expands_instances_follows_pages_and_preserves_conditional_writes():
    key = 'a' * 48
    calls = []

    def respond(request):
        calls.append(request)
        if request.url.host == 'oauth2.googleapis.com':
            if b'authorization_code' in request.content:
                assert b'code_verifier=verifier' in request.content
                return httpx.Response(200, json={'refresh_token': 'synthetic'})
            return httpx.Response(200, json={'access_token': 'temporary'})
        assert request.headers['Authorization'] == 'Bearer temporary'
        if request.url.path.endswith('/calendarList'):
            return httpx.Response(200, json={'items': [{'id': 'a@b', 'summary': 'Study', 'accessRole': 'writer'}]})
        if request.method == 'GET':
            assert request.url.params['singleEvents'] == 'true'
            if request.url.params.get('pageToken'):
                return httpx.Response(200, json={'items': [{'id': key, 'etag': 'e',
                    'extendedProperties': {'private': {'eloKey': key}}, 'transparency': 'transparent',
                    'start': {'dateTime': '2030-01-09T01:00:00Z'}, 'end': {'dateTime': '2030-01-09T02:00:00Z'}}]})
            return httpx.Response(200, json={'nextPageToken': 'page2', 'timeZone': 'Asia/Singapore',
                'items': [{'status': 'cancelled'}, {'id': 'busy', 'etag': '1', 'start': {'date': '2030-01-09'},
                    'end': {'date': '2030-01-10'}}]})
        if request.method == 'POST':
            assert json.loads(request.content)['id'] == key
        else:
            assert request.headers['If-Match'] == 'e'
        if request.method == 'DELETE':
            return httpx.Response(204)
        return httpx.Response(200, json={'id': key, 'etag': 'e'})

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            provider = GoogleCalendar(client, await exchange(client, 'code', 'verifier'))
            assert (await provider.calendars())[0]['writable']
            end = NOW + timedelta(days=5)
            events = await provider.events('a@b', NOW, end, 'UTC')
            assert len(events) == 2 and events[0]['busy'] and events[0]['start'] == NOW - timedelta(hours=8)
            assert not events[1]['busy'] and events[1]['uid'] == key + '@elo'
            result = await provider.put('a@b', key, 'Study', NOW, end, None)
            await provider.put('a@b', key, 'Study', NOW, end, result)
            with pytest.raises(GoogleError):
                await provider.put('a@b', 'different', 'Study', NOW, end, result)
            await provider.delete('a@b', result)

    asyncio.run(run())
    assert [req.method for req in calls[-3:]] == ['POST', 'PATCH', 'DELETE']
