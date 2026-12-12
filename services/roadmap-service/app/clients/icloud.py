"""Read-only iCloud public calendar feeds, fetched from a share link without account credentials."""
import asyncio
import re
from datetime import UTC, date, datetime, time
from zoneinfo import ZoneInfo

import httpx
import recurring_ical_events
from icalendar import Calendar, Event
from icalendar.parser import Contentlines

LINK = re.compile(r'(?:webcal|https)://(p[0-9]{1,3}-caldav\.icloud\.com)(?::443)?/published/2/([A-Za-z0-9_-]{16,1024})',
                  re.ASCII | re.I)
FEED = 'feed'
MAX_FEED_BYTES = 8 * 1024 * 1024
MAX_LINES = 250_000
MAX_EVENTS = 5000


class ICloudError(Exception):
    pass


def feed_url(value: str) -> str:
    match = LINK.fullmatch(value.strip()) if isinstance(value, str) else None
    if not match:
        raise ICloudError('Use an iCloud public calendar link.')
    return f'https://{match[1].lower()}/published/2/{match[2]}'


async def _download(client, url):
    for _ in range(4):
        async with client.stream('GET', url) as response:
            if response.status_code in (301, 302, 307, 308):
                url = feed_url(str(httpx.URL(url).join(response.headers.get('Location', ''))))
                continue
            if response.status_code != 200:
                raise ICloudError('iCloud calendar feed unavailable.')
            if response.headers.get('Content-Encoding', 'identity').lower() != 'identity':
                raise ICloudError('Unexpected calendar encoding.')
            data = bytearray()
            async for chunk in response.aiter_bytes():
                if len(data) + len(chunk) > MAX_FEED_BYTES:
                    raise ICloudError('Calendar feed too large.')
                data.extend(chunk)
            return bytes(data)
    raise ICloudError('Too many iCloud redirects.')


def _parse(data: bytes) -> Calendar:
    lines = Contentlines.from_ical(data.decode('utf-8'))
    if len(lines) > MAX_LINES or any(len(line) > 16_384 for line in lines):
        raise ICloudError('Calendar feed too complex.')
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
        if name.upper() == 'END' and (not stack or stack.pop() != value.upper()):
            raise ICloudError('Invalid calendar component.')
    calendar = Calendar.from_ical(content)
    if stack or not isinstance(calendar, Calendar):
        raise ICloudError('Invalid calendar feed.')
    for event in calendar.walk('VEVENT'):
        if event.errors or not isinstance(event.get('UID'), str) or not event['UID']:
            raise ICloudError('Invalid calendar event.')
    return calendar


def _instant(value: date, zone: ZoneInfo) -> datetime:
    if not isinstance(value, datetime):
        value = datetime.combine(value, time.min)
    if value.tzinfo is None:
        value = value.replace(tzinfo=zone)
    return value.astimezone(UTC)


def _occurrences(data: bytes, start: datetime, end: datetime, zone: ZoneInfo) -> list[dict]:
    calendar = _parse(data)
    for event in calendar.walk('VEVENT'):
        for name in ('DTSTART', 'DTEND', 'RECURRENCE-ID'):
            if name in event and 'TZID' in event[name].params and not getattr(event[name].dt, 'tzinfo', None):
                raise ICloudError('Unknown calendar timezone.')
    result = []
    for event in recurring_ical_events.of(calendar).between(start, end):
        if not isinstance(event, Event) or str(event.get('STATUS', '')).upper() == 'CANCELLED':
            continue
        left, right = _instant(event.start, zone), _instant(event.end, zone)
        if left < end and right > start and left < right:
            result.append({'id': FEED, 'etag': '', 'start': left, 'end': right,
                           'busy': str(event.get('TRANSP', 'OPAQUE')).upper() != 'TRANSPARENT',
                           'uid': str(event['UID'])})
            if len(result) > MAX_EVENTS:
                raise ICloudError('Too many calendar events.')
    return result


class ICloud:
    def __init__(self, link: str):
        self._url = feed_url(link)

    async def _feed(self) -> bytes:
        try:
            async with asyncio.timeout(30), httpx.AsyncClient(
                trust_env=False, follow_redirects=False, headers={'Accept-Encoding': 'identity'}, timeout=10,
            ) as client:
                return await _download(client, self._url)
        except (httpx.HTTPError, httpx.InvalidURL, OSError, ValueError, TypeError):
            raise ICloudError('Invalid or unavailable iCloud calendar.') from None

    async def calendars(self) -> list[dict]:
        data = await self._feed()
        try:
            calendar = await asyncio.to_thread(_parse, data)
        except (ValueError, TypeError, LookupError, AttributeError, RecursionError):
            raise ICloudError('Invalid calendar feed.') from None
        name = str(calendar.get('X-WR-CALNAME', '')).strip()[:200]
        return [{'id': FEED, 'name': name or 'iCloud', 'writable': False}]

    async def events(self, calendar_id: str, start: datetime, end: datetime, zone: str) -> list[dict]:
        if calendar_id != FEED or end.astimezone(UTC) <= start.astimezone(UTC):
            raise ICloudError('Invalid calendar window.')
        data = await self._feed()
        try:
            return await asyncio.to_thread(_occurrences, data, start, end, ZoneInfo(zone))
        except (ValueError, TypeError, LookupError, AttributeError, OverflowError, RecursionError):
            raise ICloudError('Invalid calendar feed.') from None
