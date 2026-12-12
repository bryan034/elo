import asyncio
from datetime import UTC, datetime, timedelta
from xml.etree import ElementTree
from zoneinfo import ZoneInfo

import httpx
import pytest
from icalendar import Calendar

from app.clients import icloud
from app.clients.icloud import ICloud, ICloudError

ROOT = 'https://caldav.icloud.com/'
SHARD = 'https://p42-caldav.icloud.com'
HOME = SHARD + '/123/calendars/'
CALENDAR = HOME + 'work/'
KEY = 'ab' * 24
URL = CALENDAR + KEY + '.ics'
START = datetime(2026, 3, 8, 0, tzinfo=UTC)
END = START + timedelta(days=2)
PREVIOUS = {'id': URL, 'etag': '"v1"'}
NS = {'d': 'DAV:', 'c': 'urn:ietf:params:xml:ns:caldav'}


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
        return create_client(**options, transport=httpx.MockTransport(handle))

    monkeypatch.setattr(httpx, 'AsyncClient', client)
    return ICloud('calendar@example.test', 'synthetic-password'), calls, replies


def row(href, properties, other=''):
    return f'''<d:response><d:href>{href}</d:href>
      <d:propstat><d:prop>{properties}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
      {other}</d:response>'''


def multi(*rows):
    return httpx.Response(207, text=(
        '<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">'
        + ''.join(rows) + '</d:multistatus>'
    ))


def ics(*events):
    items = ''.join(f'BEGIN:VEVENT\n{event}\nEND:VEVENT\n' for event in events)
    return 'BEGIN:VCALENDAR\nVERSION:2.0\n' + items + 'END:VCALENDAR\n'


def resource(name, *events):
    return row('/123/calendars/work/' + name, (
        '<d:getetag>"v1"</d:getetag><c:calendar-data><![CDATA[' + ics(*events)
        + ']]></c:calendar-data>'
    ))


def saved(title='Study', etag='"v1"', key=KEY, extra=''):
    data = ics(f'UID:{key}@elo\nX-ELO-KEY:{key}\nSUMMARY:{title}\n'
               f'DTSTART:20260308T000000Z\nDTEND:20260310T000000Z{extra}')
    return httpx.Response(200, text=data, headers={'etag': etag})


def test_discovery_follows_only_validated_shards_and_uses_successful_properties(provider):
    cloud, calls, replies = provider
    calendar = '<d:resourcetype><d:collection/><c:calendar/></d:resourcetype>'
    write = '<d:current-user-privilege-set><d:privilege><d:write/></d:privilege></d:current-user-privilege-set>'
    replies.extend([
        httpx.Response(301, headers={'location': SHARD + '/'}),
        multi(row('/', '<d:current-user-principal><d:href>/123/principal/</d:href></d:current-user-principal>')),
        multi(row('/123/principal/', f'<c:calendar-home-set><d:href>{HOME}</d:href></c:calendar-home-set>')),
        multi(
            row(HOME, '<d:resourcetype><d:collection/></d:resourcetype>'),
            row('work/', calendar + write + '<d:displayname>Work &amp; play</d:displayname>'
                '<c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>'),
            row('family/', calendar + '<d:displayname>Family</d:displayname>',
                f'<d:propstat><d:prop>{write}</d:prop><d:status>HTTP/1.1 403 Forbidden</d:status></d:propstat>'),
            row('tasks/', calendar +
                '<c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set>'),
        ),
    ])
    assert asyncio.run(cloud.calendars()) == [
        {'id': CALENDAR, 'name': 'Work & play', 'writable': True},
        {'id': HOME + 'family/', 'name': 'Family', 'writable': False},
    ]
    assert [str(r.url) for r in calls] == [ROOT, SHARD + '/', SHARD + '/123/principal/', HOME]
    assert [r.headers['depth'] for r in calls] == ['0', '0', '0', '1']
    assert all(r.method == 'PROPFIND' and r.headers['authorization'].startswith('Basic ') for r in calls)


@pytest.mark.parametrize('target', [
    'http://caldav.icloud.com/', 'https://p42-caldav.icloud.com.attacker.test/',
    'https://other.icloud.com/', 'https://caldav.icloud.com@other.test/',
    'https://x@caldav.icloud.com/', 'https://caldav.icloud.com:8080/',
    '//other.test/', 'https://[bad/', 'https://caldav.icloud.com\\@example.test/',
    HOME + '?redirect=other', HOME + '#fragment', HOME + '../', HOME + '%2E./', HOME + '%252F',
])
def test_rejects_untrusted_redirects_and_calendar_ids_before_forwarding_auth(provider, target):
    cloud, calls, replies = provider
    replies.append(httpx.Response(307, headers={'location': target}))
    with pytest.raises(ICloudError):
        asyncio.run(cloud.calendars())
    with pytest.raises(ICloudError):
        asyncio.run(cloud.events(target, START, END, 'UTC'))
    assert [str(r.url) for r in calls] == [ROOT]


def test_rejects_untrusted_discovery_href_and_redirect_loops(provider):
    cloud, calls, replies = provider
    replies.append(multi(row('/', '<d:current-user-principal><d:href>https://example.test/</d:href>'
                                 '</d:current-user-principal>')))
    with pytest.raises(ICloudError):
        asyncio.run(cloud.calendars())
    assert len(calls) == 1
    replies.extend(httpx.Response(302, headers={'location': ROOT}) for _ in range(4))
    with pytest.raises(ICloudError):
        asyncio.run(cloud.calendars())
    assert len(calls) == 5


def test_report_expands_series_with_moved_and_cancelled_exceptions_and_floating_times(provider):
    cloud, calls, replies = provider
    replies.append(multi(
        resource('series.ics',
                 'UID:series\nDTSTART:20260308T010000Z\nDURATION:PT1H',
                 'UID:series\nRECURRENCE-ID:20260309T010000Z\nDTSTART:20260309T030000Z\n'
                 'DTEND:20260309T040000Z\nTRANSP:TRANSPARENT',
                 'UID:series\nRECURRENCE-ID:20260309T120000Z\nSTATUS:CANCELLED'),
        resource('local.ics', 'UID:floating\nDTSTART:20260308T090000\nDURATION:PT30M'),
        resource('zoned.ics', 'UID:zoned\nDTSTART;TZID=Asia/Singapore:20260309T080000\nDURATION:PT2H'),
        resource('prior.ics', 'UID:prior\nDTSTART:20260307T230000Z\nDTEND:20260308T000000Z'),
        resource('later.ics', 'UID:later\nDTSTART:20260310T000000Z\nDURATION:PT1H'),
        resource('owned.ics', f'UID:{KEY}@elo\nDTSTART:20260307T230000Z\nDURATION:PT2H'),
    ))
    events = asyncio.run(cloud.events(CALENDAR, START, END, 'America/New_York'))
    [request] = calls
    assert request.method == 'REPORT' and request.headers['depth'] == '1'
    query = ElementTree.fromstring(request.content)
    for element in ['c:expand', 'c:time-range']:
        assert query.find('.//' + element, NS).attrib == {'start': '20260308T000000Z', 'end': '20260310T000000Z'}
    assert [(e['uid'], e['start'], e['end'], e['busy']) for e in events] == [
        ('series', START + timedelta(hours=1), START + timedelta(hours=2), True),
        ('series', START + timedelta(hours=27), START + timedelta(hours=28), False),
        ('floating', START + timedelta(hours=13), START + timedelta(hours=13, minutes=30), True),
        ('zoned', START + timedelta(hours=24), START + timedelta(hours=26), True),
        (KEY + '@elo', START - timedelta(hours=1), START + timedelta(hours=1), True),
    ]
    assert events[0]['id'] == events[1]['id'] == CALENDAR + 'series.ics'
    assert all(e['etag'] == '"v1"' for e in events)


def test_all_day_end_is_exclusive_in_local_zone_across_dst(provider):
    cloud, _, replies = provider
    replies.append(multi(
        resource('day.ics', 'UID:day\nDTSTART;VALUE=DATE:20260308'),
        resource('long.ics', 'UID:long\nDTSTART;VALUE=DATE:20260308\nDTEND;VALUE=DATE:20260310'),
    ))
    day, long = asyncio.run(cloud.events(CALENDAR, START, END, 'America/New_York'))
    assert day['start'] == long['start'] == START + timedelta(hours=5)
    assert day['end'] == START + timedelta(hours=28)
    assert long['end'] == END + timedelta(hours=4)


@pytest.mark.parametrize('reply', [
    httpx.Response(207, text='<!DOCTYPE root [<!ENTITY a "secret">]><root>&a;</root>'),
    httpx.Response(207, text='<broken>'),
    httpx.Response(207, text='<n>' * 40 + '</n>' * 40),
    httpx.Response(401, text='synthetic-password'),
    httpx.ReadTimeout('synthetic-password'),
    multi(row('item.ics', '<d:getetag>"v1"</d:getetag>')),
    multi(resource('item.ics', 'UID:secret\nDTSTART:malformed')),
    multi(resource('item.ics', 'UID:secret\nDTSTART;TZID=Invalid/Zone:20260308T080000\nDURATION:PT1H')),
    multi(resource('item.ics', 'UID:secret\nDTSTART:20260308T080000Z\nRRULE:FREQ=SECONDLY')),
])
def test_incomplete_or_unsafe_data_fails_without_disclosing_calendar_or_credentials(provider, reply):
    cloud, _, replies = provider
    replies.append(reply)
    with pytest.raises(ICloudError) as caught:
        asyncio.run(cloud.events(CALENDAR, START, END, 'UTC'))
    assert 'secret' not in str(caught.value)
    assert 'synthetic-password' not in str(caught.value)
    assert 'calendar@example.test' not in str(caught.value)


def test_limits_response_and_individual_calendar_sizes(monkeypatch, provider):
    cloud, _, replies = provider
    replies.extend([multi(resource('item.ics', 'UID:1\nDTSTART:20260308T010000Z\nDURATION:PT1H')) for _ in range(2)])
    monkeypatch.setattr(icloud, 'MAX_OBJECT_BYTES', 20)
    with pytest.raises(ICloudError, match='object too large'):
        asyncio.run(cloud.events(CALENDAR, START, END, 'UTC'))
    monkeypatch.setattr(icloud, 'MAX_RESPONSE_BYTES', 20)
    with pytest.raises(ICloudError, match='response too large'):
        asyncio.run(cloud.events(CALENDAR, START, END, 'UTC'))


def test_create_is_conditional_with_stable_id_and_escaped_text(provider):
    cloud, calls, replies = provider
    replies.append(httpx.Response(201, headers={'etag': '"v1"'}))
    title = 'Plan, learn; repeat\nATTENDEE:mailto:injected@example.test'
    result = asyncio.run(cloud.put(CALENDAR, KEY, title, START.astimezone(ZoneInfo('Asia/Singapore')), END, None))
    assert result == PREVIOUS
    [request] = calls
    assert request.method == 'PUT' and str(request.url) == URL
    assert request.headers['if-none-match'] == '*'
    [event] = Calendar.from_ical(request.content).subcomponents
    assert event['UID'] == KEY + '@elo' and event['X-ELO-KEY'] == KEY
    assert event['SUMMARY'] == title and 'ATTENDEE' not in event
    assert (event.start, event.end) == (START, END)


@pytest.mark.parametrize('status', [201, 412])
def test_missing_etag_or_replayed_create_recovers_only_the_exact_event(provider, status):
    cloud, calls, replies = provider
    replies.extend([httpx.Response(status), saved(), httpx.Response(status), saved(title='Someone changed it')])
    assert asyncio.run(cloud.put(CALENDAR, KEY, 'Study', START, END, None)) == PREVIOUS
    with pytest.raises(ICloudError):
        asyncio.run(cloud.put(CALENDAR, KEY, 'Study', START, END, None))
    assert [r.method for r in calls] == ['PUT', 'GET', 'PUT', 'GET']


def test_updates_are_conditional_and_idempotent_then_delete_is_safe_to_retry(provider):
    cloud, calls, replies = provider
    replies.extend([
        saved(), httpx.Response(204, headers={'etag': '"v2"'}), saved('New', '"v2"'),
        saved('New', '"v2"'), httpx.Response(204), httpx.Response(404),
    ])
    updated = asyncio.run(cloud.put(CALENDAR, KEY, 'New', START, END, PREVIOUS))
    assert updated == {'id': URL, 'etag': '"v2"'}
    assert asyncio.run(cloud.put(CALENDAR, KEY, 'New', START, END, PREVIOUS)) == updated
    asyncio.run(cloud.delete(CALENDAR, updated))
    asyncio.run(cloud.delete(CALENDAR, updated))
    assert [r.method for r in calls] == ['GET', 'PUT', 'GET', 'GET', 'DELETE', 'GET']
    assert calls[1].headers['if-match'] == '"v1"'
    assert calls[4].headers['if-match'] == '"v2"'


@pytest.mark.parametrize('response', [
    saved(etag='"new"'), saved(extra='\nATTENDEE:mailto:guest@example.test'),
    httpx.Response(200, text=ics(f'UID:{KEY}@elo\nSUMMARY:Personal'), headers={'etag': '"v1"'}),
    httpx.Response(200, text=ics(f'UID:personal\nX-ELO-KEY:{KEY}'), headers={'etag': '"v1"'}),
])
def test_never_mutates_unowned_or_stale_event(provider, response):
    cloud, calls, replies = provider
    replies.extend([response, response])
    with pytest.raises(ICloudError):
        asyncio.run(cloud.put(CALENDAR, KEY, 'New', START, END, PREVIOUS))
    with pytest.raises(ICloudError):
        asyncio.run(cloud.delete(CALENDAR, PREVIOUS))
    assert [r.method for r in calls] == ['GET', 'GET']


@pytest.mark.parametrize('previous', [
    {'id': CALENDAR, 'etag': '"v1"'}, {'id': HOME + 'other/a.ics', 'etag': '"v1"'},
    {'id': CALENDAR + 'child/a.ics', 'etag': '"v1"'}, {'id': URL, 'etag': '*'},
    {'id': URL, 'etag': 'W/"v1"'}, {'id': URL, 'etag': '"a", "b"'},
])
def test_rejects_unsafe_write_targets_and_preconditions_locally(provider, previous):
    cloud, calls, _ = provider
    with pytest.raises(ICloudError):
        asyncio.run(cloud.delete(CALENDAR, previous))
    with pytest.raises(ICloudError):
        asyncio.run(cloud.put(CALENDAR, KEY, 'New', START, END, previous))
    assert calls == []


def test_conflicts_after_ownership_check_do_not_retry_unconditionally(provider):
    cloud, calls, replies = provider
    replies.extend([saved(), httpx.Response(412), saved('Edited', '"v2"'), saved(), httpx.Response(412)])
    with pytest.raises(ICloudError):
        asyncio.run(cloud.put(CALENDAR, KEY, 'New', START, END, PREVIOUS))
    with pytest.raises(ICloudError):
        asyncio.run(cloud.delete(CALENDAR, PREVIOUS))
    assert [r.method for r in calls] == ['GET', 'PUT', 'GET', 'GET', 'DELETE']


def test_elapsed_duration_crosses_dst_and_fractional_window_includes_its_last_second(provider):
    cloud, calls, replies = provider
    replies.append(multi(resource('dst.ics', 'UID:dst\nDTSTART;TZID=America/New_York:20260308T013000\nDURATION:PT2H')))
    [event] = asyncio.run(cloud.events(CALENDAR, START, START + timedelta(hours=6, minutes=30, milliseconds=1), 'UTC'))
    assert event['start'] == START + timedelta(hours=6, minutes=30)
    assert event['end'] == START + timedelta(hours=8, minutes=30)
    assert b'end="20260308T063001Z"' in calls[0].content


def test_write_redirects_are_not_followed_and_different_elo_keys_are_not_replaced(provider):
    cloud, calls, replies = provider
    replies.extend([httpx.Response(307, headers={'location': HOME + 'other/a.ics'}), saved(key='c' * 48)])
    with pytest.raises(ICloudError):
        asyncio.run(cloud.put(CALENDAR, KEY, 'Study', START, END, None))
    with pytest.raises(ICloudError):
        asyncio.run(cloud.put(CALENDAR, KEY, 'Study', START, END, PREVIOUS))
    assert [(r.method, str(r.url)) for r in calls] == [('PUT', URL), ('GET', URL)]
