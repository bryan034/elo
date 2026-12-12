"""iCloud CalDAV discovery, availability and conditional calendar writes."""
import asyncio
import re
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, time, timedelta
from io import BytesIO
from typing import NamedTuple
from urllib.parse import unquote, urljoin, urlsplit
from xml.etree.ElementTree import ParseError
from zoneinfo import ZoneInfo

import httpx
from defusedxml import ElementTree
from icalendar import Calendar, Event
from icalendar.parser import Contentlines

ROOT = 'https://caldav.icloud.com/'
HOST = re.compile(r'(?:p[0-9]{1,3}-)?caldav\.icloud\.com(?::443)?', re.ASCII | re.I)
KEY = re.compile('[0-9a-fA-F]{48}')
DAV = '{DAV:}'
CAL = '{urn:ietf:params:xml:ns:caldav}'
NAMESPACES = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"'
MAX_RESPONSE_BYTES = 4 * 1024 * 1024
MAX_OBJECT_BYTES = 512 * 1024
MAX_EVENTS = 5000


class ICloudError(Exception):
    pass


def _url(value: str, base: str = ROOT) -> str:
    if (not isinstance(value, str) or not value or len(value) > 2048
            or re.search(r'[\s\x00-\x1f\x7f\\?#]', value) or value.startswith('//')):
        raise ICloudError('Invalid iCloud URL.')
    parts = urlsplit(value)
    if parts.scheme or parts.netloc:
        if parts.scheme != 'https' or not HOST.fullmatch(parts.netloc):
            raise ICloudError('Invalid iCloud host.')
    for segment in parts.path.split('/'):
        decoded = unquote(segment, errors='strict')
        if decoded in {'.', '..'} or re.search(r'[/\\%\x00-\x1f\x7f]', decoded):
            raise ICloudError('Invalid iCloud path.')
    return str(httpx.URL(urljoin(base, value)))


def _collection(value: str) -> str:
    url = _url(value)
    if not urlsplit(url).path.strip('/'):
        raise ICloudError('Missing iCloud calendar.')
    return url.rstrip('/') + '/'


def _resource(calendar: str, href: str) -> str:
    url = _url(href, calendar)
    name = url.removeprefix(calendar)
    if not name or '/' in name:
        raise ICloudError('Invalid calendar resource.')
    return url


def _etag(value: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(r'"[!#-~]{1,512}"', value):
        raise ICloudError('Missing or invalid calendar revision.')
    return value


class _Response(NamedTuple):
    url: str
    status: int
    etag: str
    data: bytes


async def _request(client, method, url, headers=None, body=b'') -> _Response:
    for _ in range(4):
        url = _url(url)
        async with client.stream(method, url, headers=headers, content=body) as response:
            status = response.status_code
            if method == 'PROPFIND' and status in (301, 302, 307, 308):
                url = _url(response.headers.get('Location'), url)
                continue
            data = bytearray()
            if status in (200, 207) and method in ('GET', 'PROPFIND', 'REPORT'):
                if response.headers.get('Content-Encoding', 'identity').lower() != 'identity':
                    raise ICloudError('Unexpected CalDAV encoding.')
                limit = MAX_OBJECT_BYTES if method == 'GET' else MAX_RESPONSE_BYTES
                async for chunk in response.aiter_bytes():
                    if len(data) + len(chunk) > limit:
                        raise ICloudError('CalDAV response too large.')
                    data.extend(chunk)
            return _Response(url, status, response.headers.get('ETag', ''), bytes(data))
    raise ICloudError('Too many iCloud redirects.')


def _rows(data: bytes):
    depth = 0
    parser = ElementTree.iterparse(BytesIO(data), events=('start', 'end'), forbid_dtd=True)
    for count, (action, _) in enumerate(parser):
        depth += 1 if action == 'start' else -1
        if depth > 32 or count > 150_000:
            raise ICloudError('CalDAV response too complex.')
    if parser.root.tag != DAV + 'multistatus':
        raise ICloudError('Invalid CalDAV response.')
    for row in parser.root.findall(DAV + 'response'):
        props = {}
        for item in row.findall(DAV + 'propstat'):
            status = item.findtext(DAV + 'status', '').split()
            if len(status) >= 2 and status[1] == '200':
                for prop in item.findall(DAV + 'prop/*'):
                    props[prop.tag] = prop
        if not props:
            raise ICloudError('Incomplete CalDAV response.')
        yield row.findtext(DAV + 'href'), props


async def _dav(client, url, properties, depth='0', filters=''):
    method, tag = ('REPORT', 'c:calendar-query') if filters else ('PROPFIND', 'd:propfind')
    body = f'<{tag} {NAMESPACES}><d:prop>{properties}</d:prop>{filters}</{tag}>'
    headers = {'Depth': depth, 'Content-Type': 'application/xml; charset=utf-8'}
    response = await _request(client, method, url, headers, body.encode())
    if response.status != 207:
        raise ICloudError('iCloud calendar query failed.')
    return response.url, _rows(response.data)


async def _discover(client, url, prop, name):
    base, rows = await _dav(client, url, prop)
    [(_, properties)] = rows
    return _url(properties[name].findtext(DAV + 'href'), base)


def _calendars(base, rows):
    result = []
    for href, props in rows:
        if props[DAV + 'resourcetype'].find(CAL + 'calendar') is None:
            continue
        components = props.get(CAL + 'supported-calendar-component-set')
        if components is not None and components.find(CAL + 'comp[@name="VEVENT"]') is None:
            continue
        privileges = props.get(DAV + 'current-user-privilege-set')
        rights = set() if privileges is None else {p.tag for p in privileges.findall(DAV + 'privilege/*')}
        writable = bool(rights & {DAV + 'all', DAV + 'write'}) or {
            DAV + 'write-content', DAV + 'bind', DAV + 'unbind'
        } <= rights
        display = props.get(DAV + 'displayname')
        name = (display.text or '').strip() if display is not None else ''
        result.append({'id': _collection(_url(href, base)), 'name': name or 'iCloud', 'writable': writable})
    return result


def _events(data: bytes) -> list[Event]:
    if len(data) > MAX_OBJECT_BYTES:
        raise ICloudError('Calendar object too large.')
    lines = Contentlines.from_ical(data.decode('utf-8'))
    if len(lines) > 20_000 or any(len(line) > 16_384 for line in lines):
        raise ICloudError('Calendar object too complex.')
    # Embedded VTIMEZONE rules can populate icalendar's process-wide timezone cache.
    stack = []
    content = Contentlines()
    for line in lines:
        if not line:
            continue
        name, _, value = line.parts()
        if name.upper() == 'BEGIN':
            stack.append(value.upper())
            if len(stack) > 8:
                raise ICloudError('Calendar components nested too deeply.')
        if 'VTIMEZONE' not in stack:
            content.append(line)
        if name.upper() == 'END' and stack.pop() != value.upper():
            raise ICloudError('Invalid calendar component.')
    calendar = Calendar.from_ical(content)
    if stack or not isinstance(calendar, Calendar) or not calendar.subcomponents:
        raise ICloudError('Invalid calendar object.')
    for event in calendar.subcomponents:
        if not isinstance(event, Event) or event.errors or not isinstance(event.get('UID'), str) or not event['UID']:
            raise ICloudError('Invalid calendar event.')
        if any(field in event for field in ('RRULE', 'RDATE', 'EXDATE', 'EXRULE')):
            raise ICloudError('iCloud did not expand recurring events.')
    return calendar.subcomponents


def _instant(value: date, zone: ZoneInfo) -> datetime:
    if not isinstance(value, datetime):
        value = datetime.combine(value, time.min)
    if value.tzinfo is None:
        value = value.replace(tzinfo=zone)
    return value.astimezone(UTC)


def _interval(event, zone):
    for name in ('DTSTART', 'DTEND'):
        if name in event and 'TZID' in event[name].params and not getattr(event[name].dt, 'tzinfo', None):
            raise ICloudError('Unknown calendar timezone.')
    start, end = _instant(event.start, zone), _instant(event.end, zone)
    if 'DURATION' in event:
        duration = event.decoded('DURATION')
        if duration <= timedelta(0):
            raise ICloudError('Invalid calendar duration.')
        # RFC 5545 durations count days in local time and smaller units in elapsed time.
        end = _instant(event.start + timedelta(days=duration.days), zone) + timedelta(seconds=duration.seconds)
    if end < start:
        raise ICloudError('Invalid calendar interval.')
    return start, end


def _busy(event):
    return str(event.get('TRANSP', 'OPAQUE')).upper() != 'TRANSPARENT'


def _listed(calendar, rows, start, end, zone):
    result = []
    for href, props in rows:
        url = _resource(calendar, href)
        etag = _etag(props[DAV + 'getetag'].text)
        for event in _events(props[CAL + 'calendar-data'].text.encode()):
            if str(event.get('STATUS', '')).upper() == 'CANCELLED':
                continue
            left, right = _interval(event, zone)
            if left < end and right > start and left < right:
                result.append({'id': url, 'etag': etag, 'start': left, 'end': right,
                               'busy': _busy(event), 'uid': str(event['UID'])})
                if len(result) > MAX_EVENTS:
                    raise ICloudError('Too many calendar events.')
    return result


def _utc(value: datetime):
    if value.utcoffset() is None:
        raise ICloudError('Missing timezone.')
    return value.astimezone(UTC).replace(microsecond=0)


def _payload(key, title, start, end):
    calendar = Calendar()
    calendar.add('prodid', '-//elo//Roadmap//EN')
    calendar.add('version', '2.0')
    event = Event()
    event.add('uid', key + '@elo')
    event.add('x-elo-key', key)
    event.add('summary', title)
    event.add('dtstamp', datetime.now(UTC))
    event.add('dtstart', start)
    event.add('dtend', end)
    calendar.add_component(event)
    return calendar.to_ical()


async def _owned(client, url, key=None):
    response = await _request(client, 'GET', url)
    if response.status == 404:
        return None
    if response.status != 200:
        raise ICloudError('Cannot verify calendar event.')
    [event] = await asyncio.to_thread(_events, response.data)
    marker = event.get('X-ELO-KEY')
    if (not isinstance(marker, str) or not KEY.fullmatch(marker) or event['UID'] != marker + '@elo'
            or (key is not None and marker != key) or 'RECURRENCE-ID' in event
            or 'ORGANIZER' in event or 'ATTENDEE' in event):
        raise ICloudError('Calendar event is not managed by elo.')
    return event, _etag(response.etag)


def _matches(event, title, start, end):
    return (event.get('SUMMARY') == title and event.start == start and event.end == end
            and _busy(event) and str(event.get('STATUS', '')).upper() != 'CANCELLED')


class ICloud:
    def __init__(self, email: str, password: str):
        if not email.strip() or ':' in email or not password.strip():
            raise ICloudError('Missing or invalid iCloud credentials.')
        self._auth = httpx.BasicAuth(email, password)

    @asynccontextmanager
    async def _client(self):
        try:
            async with asyncio.timeout(30), httpx.AsyncClient(
                auth=self._auth, trust_env=False, follow_redirects=False,
                headers={'Accept-Encoding': 'identity'}, timeout=10,
            ) as client:
                yield client
        except (httpx.HTTPError, httpx.InvalidURL, OSError, ValueError, TypeError,
                LookupError, AttributeError, OverflowError, ParseError, RecursionError):
            raise ICloudError('Invalid or unavailable iCloud calendar.') from None

    async def calendars(self) -> list[dict]:
        async with self._client() as client:
            principal = await _discover(client, ROOT, '<d:current-user-principal/>', DAV + 'current-user-principal')
            home = await _discover(client, principal, '<c:calendar-home-set/>', CAL + 'calendar-home-set')
            base, rows = await _dav(client, home, (
                '<d:resourcetype/><d:displayname/><d:current-user-privilege-set/>'
                '<c:supported-calendar-component-set/>'
            ), '1')
            return await asyncio.to_thread(_calendars, base, rows)

    async def events(self, calendar_id: str, start: datetime, end: datetime, zone: str) -> list[dict]:
        async with self._client() as client:
            calendar = _collection(calendar_id)
            timezone = ZoneInfo(zone)
            left, right = _utc(start), _utc(end)
            if end.microsecond:
                right += timedelta(seconds=1)
            if end.astimezone(UTC) <= start.astimezone(UTC):
                raise ICloudError('Invalid calendar window.')
            window = f'start="{left:%Y%m%dT%H%M%SZ}" end="{right:%Y%m%dT%H%M%SZ}"'
            _, rows = await _dav(
                client, calendar, f'<d:getetag/><c:calendar-data><c:expand {window}/></c:calendar-data>', '1',
                f'<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">'
                f'<c:time-range {window}/></c:comp-filter></c:comp-filter></c:filter>',
            )
            return await asyncio.to_thread(_listed, calendar, rows, start, end, timezone)

    async def put(self, calendar_id: str, key: str, title: str, start: datetime, end: datetime,
                  previous: dict | None) -> dict:
        async with self._client() as client:
            calendar = _collection(calendar_id)
            start, end = _utc(start), _utc(end)
            if not KEY.fullmatch(key) or end <= start or not title.strip() or len(title) > 1024:
                raise ICloudError('Invalid elo calendar event.')
            headers = {'Content-Type': 'text/calendar; charset=utf-8'}
            if previous is None:
                url = calendar + key + '.ics'
                headers['If-None-Match'] = '*'
            else:
                url = _resource(calendar, previous['id'])
                expected = _etag(previous['etag'])
                current = await _owned(client, url, key)
                if current is None:
                    raise ICloudError('Calendar event no longer exists.')
                event, etag = current
                if _matches(event, title, start, end):
                    return {'id': url, 'etag': etag}
                if etag != expected:
                    raise ICloudError('Calendar event changed.')
                headers['If-Match'] = expected
            response = await _request(client, 'PUT', url, headers, _payload(key, title, start, end))
            if response.status not in (200, 201, 204, 412):
                raise ICloudError('Calendar event write failed.')
            if response.status != 412 and response.etag:
                return {'id': url, 'etag': _etag(response.etag)}
            current = await _owned(client, url, key)
            if current is None or not _matches(current[0], title, start, end):
                raise ICloudError('Calendar event write conflict.')
            return {'id': url, 'etag': current[1]}

    async def delete(self, calendar_id: str, previous: dict) -> None:
        async with self._client() as client:
            url = _resource(_collection(calendar_id), previous['id'])
            expected = _etag(previous['etag'])
            current = await _owned(client, url)
            if current is None:
                return
            if current[1] != expected:
                raise ICloudError('Calendar event changed.')
            response = await _request(client, 'DELETE', url, {'If-Match': expected})
            if response.status not in (200, 204, 404):
                raise ICloudError('Calendar event deletion failed.')
