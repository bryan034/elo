import base64
import hashlib
import os
from datetime import datetime
from urllib.parse import quote, urlencode
from zoneinfo import ZoneInfo

import httpx

API = 'https://www.googleapis.com/calendar/v3'
TOKEN = 'https://oauth2.googleapis.com/token'
REVOKE = 'https://oauth2.googleapis.com/revoke'
SCOPE = 'https://www.googleapis.com/auth/calendar.'


class GoogleError(Exception):
    pass


def client_settings():
    return {'client_id': os.getenv('GOOGLE_CLIENT_ID'), 'client_secret': os.getenv('ROADMAP_GOOGLE_CLIENT_SECRET')}


def redirect_uri():
    return os.getenv('ROADMAP_GOOGLE_REDIRECT_URI')


def consent_url(edit, state, verifier):
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
    return 'https://accounts.google.com/o/oauth2/v2/auth?' + urlencode({
        'client_id': client_settings()['client_id'], 'redirect_uri': redirect_uri(),
        'scope': SCOPE + 'calendarlist.readonly ' + SCOPE + ('events' if edit else 'events.readonly'),
        'state': state, 'response_type': 'code', 'access_type': 'offline', 'prompt': 'consent',
        'code_challenge': challenge, 'code_challenge_method': 'S256',
    })


async def exchange(client, code, verifier):
    result = await client.post(TOKEN, data={**client_settings(), 'redirect_uri': redirect_uri(),
        'code': code, 'code_verifier': verifier, 'grant_type': 'authorization_code'})
    result.raise_for_status()
    return result.json()['refresh_token']


def moment(field, zone):
    if 'dateTime' in field:
        instant = datetime.fromisoformat(field['dateTime'])
        if instant.tzinfo is not None:
            return instant
        return instant.replace(tzinfo=ZoneInfo(field.get('timeZone') or zone))
    return datetime.fromisoformat(field['date']).replace(tzinfo=ZoneInfo(zone))


async def revoke(client, refresh_token):
    response = await client.post(REVOKE, data={'token': refresh_token})
    response.raise_for_status()


class GoogleCalendar:
    def __init__(self, client, refresh_token):
        self.client = client
        self.refresh_token = refresh_token
        self.access_token = None

    async def request(self, method, path, *, etag=None, **kwargs):
        if self.access_token is None:
            token = await self.client.post(TOKEN, data={**client_settings(),
                'grant_type': 'refresh_token', 'refresh_token': self.refresh_token})
            token.raise_for_status()
            self.access_token = token.json()['access_token']
        headers = {'Authorization': 'Bearer ' + self.access_token}
        if etag:
            headers['If-Match'] = etag
        response = await self.client.request(method, API + path, headers=headers, **kwargs)
        if method == 'DELETE' and response.status_code in (204, 404, 410):
            return None
        response.raise_for_status()
        return response.json()

    async def pages(self, path, **params):
        for _ in range(50):
            page = await self.request('GET', path, params=params)
            yield page
            if not page.get('nextPageToken'):
                return
            params['pageToken'] = page['nextPageToken']
        raise GoogleError()

    async def calendars(self):
        return [{'id': item['id'], 'name': item.get('summaryOverride') or item['summary'],
                 'writable': item['accessRole'] in ('writer', 'owner')}
                async for page in self.pages('/users/me/calendarList', minAccessRole='reader',
                    fields='nextPageToken,items(id,summary,summaryOverride,accessRole)')
                for item in page.get('items', [])]

    def path(self, calendar_id):
        return '/calendars/' + quote(calendar_id, safe='') + '/events'

    async def events(self, calendar_id, start, end, zone):
        events = []
        async for page in self.pages(self.path(calendar_id), singleEvents='true', timeMin=start.isoformat(),
                timeMax=end.isoformat(), maxResults=1000,
                fields='nextPageToken,timeZone,items(id,etag,status,transparency,start,end,extendedProperties/private,attendees(self,responseStatus))'):
            for item in page.get('items', []):
                if item.get('status') == 'cancelled':
                    continue
                declined = any(a.get('self') and a.get('responseStatus') == 'declined' for a in item.get('attendees', []))
                key = item.get('extendedProperties', {}).get('private', {}).get('eloKey')
                events.append({'id': item['id'], 'etag': item['etag'],
                    'uid': key + '@elo' if key and item['id'] == key else '',
                    'start': moment(item['start'], page.get('timeZone') or zone),
                    'end': moment(item['end'], page.get('timeZone') or zone),
                    'busy': not declined and item.get('transparency') != 'transparent'})
        return events

    async def put(self, calendar_id, key, title, start, end, previous):
        body = {'summary': title, 'start': {'dateTime': start.isoformat()}, 'end': {'dateTime': end.isoformat()},
                'extendedProperties': {'private': {'eloKey': key}}}
        path = self.path(calendar_id)
        if previous:
            if previous['id'] != key or not previous['etag']:
                raise GoogleError()
            result = await self.request('PATCH', path + '/' + key, json=body, etag=previous['etag'])
        else:
            result = await self.request('POST', path, json={**body, 'id': key})
        return {'id': result['id'], 'etag': result['etag']}

    async def delete(self, calendar_id, previous):
        if not previous['etag']:
            raise GoogleError()
        await self.request('DELETE', self.path(calendar_id) + '/' + quote(previous['id'], safe=''), etag=previous['etag'])
