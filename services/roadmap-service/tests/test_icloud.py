import asyncio
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from app.clients import icloud
from app.clients.icloud import FEED, ICloud, ICloudError, feed_url

TOKEN = 'synthetic_share-token-0123456789'
LINK = 'webcal://p42-caldav.icloud.com/published/2/' + TOKEN
URL = 'https://p42-caldav.icloud.com/published/2/' + TOKEN
START = datetime(2030, 1, 1, tzinfo=UTC)
END = START + timedelta(days=7)


@pytest.fixture
def provider(monkeypatch):
    create_client = httpx.AsyncClient
    calls = []
    replies = []

    def handle(request):
        calls.append(request)
        reply = replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    def client(**options):
        assert options['trust_env'] is False
        assert options['follow_redirects'] is False
        assert 'auth' not in options
        return create_client(**options, transport=httpx.MockTransport(handle))

    monkeypatch.setattr(httpx, 'AsyncClient', client)
    return ICloud(LINK), calls, replies


def feed(*events, name='Work'):
    items = ''.join(f'BEGIN:VEVENT\n{event}\nEND:VEVENT\n' for event in events)
    return httpx.Response(200, text=f'BEGIN:VCALENDAR\nVERSION:2.0\nX-WR-CALNAME:{name}\n{items}END:VCALENDAR\n')


def test_share_links_normalise_to_https_icloud_feeds_only():
    assert feed_url(LINK) == URL
    assert feed_url(' ' + URL.replace('p42', 'P42') + ' ') == URL
    for bad in ('https://caldav.icloud.com/published/2/' + TOKEN, 'http://p42-caldav.icloud.com/published/2/' + TOKEN,
                'https://p42-caldav.icloud.com.example/published/2/' + TOKEN, URL + '/../x', URL + '?a=1',
                'https://p42-caldav.icloud.com/123/calendars/work/', 'webcal://p42-caldav.icloud.com/published/2/short'):
        with pytest.raises(ICloudError):
            feed_url(bad)


def test_discovery_reads_the_feed_name_without_sending_credentials(provider):
    cloud, calls, replies = provider
    replies.append(feed(name='Family'))
    assert asyncio.run(cloud.calendars()) == [{'id': FEED, 'name': 'Family', 'writable': False}]
    assert str(calls[0].url) == URL and calls[0].method == 'GET'
    assert 'authorization' not in calls[0].headers


def test_expands_recurring_series_with_exceptions_cancellations_and_free_time(provider):
    cloud, _, replies = provider
    replies.append(feed(
        'UID:series\nDTSTART;TZID=Asia/Singapore:20300101T090000\nDTEND;TZID=Asia/Singapore:20300101T100000\n'
        'RRULE:FREQ=DAILY;COUNT=4\nEXDATE;TZID=Asia/Singapore:20300102T090000',
        'UID:series\nRECURRENCE-ID;TZID=Asia/Singapore:20300103T090000\n'
        'DTSTART;TZID=Asia/Singapore:20300103T120000\nDTEND;TZID=Asia/Singapore:20300103T130000',
        'UID:cancelled\nSTATUS:CANCELLED\nDTSTART:20300102T000000Z\nDTEND:20300102T010000Z',
        'UID:free\nTRANSP:TRANSPARENT\nDTSTART:20300105T000000Z\nDTEND:20300105T010000Z',
        'UID:all-day\nDTSTART;VALUE=DATE:20300106\nDTEND;VALUE=DATE:20300107',
    ))
    events = asyncio.run(cloud.events(FEED, START, END, 'Asia/Singapore'))
    spans = sorted((item['uid'], item['start'], item['busy']) for item in events)
    assert spans == [
        ('all-day', datetime(2030, 1, 5, 16, tzinfo=UTC), True),
        ('free', datetime(2030, 1, 5, tzinfo=UTC), False),
        ('series', datetime(2030, 1, 1, 1, tzinfo=UTC), True),
        ('series', datetime(2030, 1, 3, 4, tzinfo=UTC), True),
        ('series', datetime(2030, 1, 4, 1, tzinfo=UTC), True),
    ]


def test_redirects_stay_on_icloud_feed_hosts(provider):
    cloud, calls, replies = provider
    moved = 'https://p07-caldav.icloud.com/published/2/' + TOKEN
    replies.extend([httpx.Response(301, headers={'Location': moved}), feed()])
    asyncio.run(cloud.calendars())
    assert str(calls[1].url) == moved
    replies.append(httpx.Response(302, headers={'Location': 'https://example.invalid/published/2/' + TOKEN}))
    with pytest.raises(ICloudError):
        asyncio.run(cloud.calendars())
    assert len(calls) == 3


@pytest.mark.parametrize('reply', [
    httpx.Response(404),
    httpx.Response(200, text='not a calendar'),
    httpx.Response(200, text='BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20300101T000000Z\nEND:VEVENT\nEND:VCALENDAR\n'),
    httpx.Response(200, text='BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nDTSTART;TZID=Nowhere/Else:20300101T090000\n'
                            'DTEND;TZID=Nowhere/Else:20300101T100000\nEND:VEVENT\nEND:VCALENDAR\n'),
    httpx.Response(200, content=b'\x1f\x8b', headers={'Content-Encoding': 'gzip'}),
    httpx.ConnectError('offline'),
])
def test_invalid_or_unavailable_feeds_fail_without_disclosing_the_link(provider, reply):
    cloud, _, replies = provider
    replies.append(reply)
    with pytest.raises(ICloudError) as error:
        asyncio.run(cloud.events(FEED, START, END, 'Asia/Singapore'))
    assert TOKEN not in str(error.value)


def test_limits_feed_size_and_event_count(monkeypatch, provider):
    cloud, _, replies = provider
    monkeypatch.setattr(icloud, 'MAX_FEED_BYTES', 16)
    replies.append(feed())
    with pytest.raises(ICloudError):
        asyncio.run(cloud.calendars())
    monkeypatch.setattr(icloud, 'MAX_FEED_BYTES', 1024 * 1024)
    monkeypatch.setattr(icloud, 'MAX_EVENTS', 2)
    replies.append(feed('UID:a\nDTSTART:20300101T000000Z\nDTEND:20300101T010000Z\nRRULE:FREQ=DAILY;COUNT=5'))
    with pytest.raises(ICloudError):
        asyncio.run(cloud.events(FEED, START, END, 'UTC'))


def test_only_the_feed_calendar_and_forward_windows_are_read(provider):
    cloud, calls, _ = provider
    for calendar, start, end in ((URL, START, END), (FEED, END, START)):
        with pytest.raises(ICloudError):
            asyncio.run(cloud.events(calendar, start, end, 'UTC'))
    assert not calls
