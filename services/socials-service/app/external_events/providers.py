import html
import json
import re
import unicodedata
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Callable

from elo_shared.runtime import digest
from icalendar import Calendar

from app.schemas import SGT, EventListing, EventProviderName, EventSource

COMMUNITY = 'CommunityGoWhere'
ENGINEERS = 'Engineers.SG'

MAX_RECORDS = 500
CATEGORY_TERMS = (
    ('Career fair', r'career fairs?|job fairs?|recruitment drives?|hiring events?'),
    ('Workshop', r'workshops?|hands.on|bootcamps?|masterclass(?:es)?'),
    ('Hackathon', r'hackathons?'),
    ('Conference', r'conferences?|summits?|symposiums?'),
    ('Expo', r'expos?|exhibitions?'),
    ('Festival', r'festivals?'),
    ('Webinar', r'webinars?'),
    ('Networking', r'networking|roundtables?|meetups?|co.working|mixer'),
    ('Talk', r'talks?|seminars?|panel|show & tell'),
)
INDUSTRY_TERMS = (
    ('Technology', r'tech|technology|developer|software|ai|cloud|python|cybersecurity|data science'),
    ('Startups', r'startups?|entrepreneur(?:ship)?|founders?'),
    ('Finance', r'finance|fintech|financial|banking|accountancy'),
    ('Design', r'design|ux|figma'),
    ('Healthcare', r'healthcare|healthtech|medical|nursing'),
    ('Engineering', r'engineering|manufacturing|robotics|industrial'),
    ('Marketing', r'marketing|advertising|ecommerce'),
    ('Sustainability', r'sustainability|energy|fuels?|climate'),
)
CANCELLED = re.compile(r'^[\[(]?(?:cancelled|canceled|postponed)\b[\]) :\-]*', re.I)


@dataclass
class FeedSnapshot:
    active: list[EventListing]
    cancelled: list[EventListing]


def plain(value, limit=220):
    if not isinstance(value, str):
        return ''
    value = html.unescape(value[:8192])
    value = re.sub(r'<[^<>]{1,500}>', ' ', value)
    text = ' '.join(value.split())
    return ''.join(c for c in text if unicodedata.category(c) not in ('Cc', 'Cf', 'Cs'))[:limit].strip()


def source_key(provider, value):
    if not isinstance(value, str) or not value.strip() or len(value) > 1024:
        raise ValueError('Invalid provider identifier')
    return digest([provider, value.strip()])[:32]


def matches(value, terms):
    return [label for label, pattern in terms if re.search(rf'\b(?:{pattern})\b', value, re.I)]


def details(title, venue, tags):
    title = CANCELLED.sub('', plain(title))
    venue = plain(venue, 350)
    category = matches(title, CATEGORY_TERMS)
    industries = matches(' '.join([title, *tags]), INDUSTRY_TERMS)
    online = re.search(r'\b(?:online|virtual|webinar|zoom)\b', f'{title} {venue}', re.I)
    in_person = venue and venue.casefold() not in ('tbc', 'tba', 'to be confirmed')
    return {
        'title': title, 'location_label': venue or None,
        'format': 'online' if online else 'in_person' if in_person else 'unknown',
        'category': category[0] if category else 'Community event',
        'industries': industries,
    }


def timestamp(value):
    if not isinstance(value, str) or len(value) > 48:
        raise ValueError('Missing timestamp')
    result = datetime.fromisoformat(value)
    if result.tzinfo is None:
        raise ValueError('Expected an offset')
    return result.astimezone(SGT)


def midnight(value):
    return datetime.combine(value, time.min, SGT)


def community_cancelled(record):
    row, major = record
    if not isinstance(row, dict):
        raise ValueError('Invalid event')
    return (plain(row.get('status')).casefold() in ('cancelled', 'canceled', 'postponed')
            or row.get('cancelled') is True or CANCELLED.match(plain(row.get('name' if major else 'title'))))


def community_item(record):
    row, major = record
    title = row.get('name' if major else 'title')
    if plain(row.get('city')).casefold() not in ('', 'sg', 'singapore', 'online', 'virtual'):
        return None
    tags = row.get('categories') or []
    if not isinstance(tags, list):
        raise ValueError('Invalid categories')
    fields = details(title, row.get('venue'), [plain(tag) for tag in tags[:12]])
    label = None
    if major:
        if row.get('dateStatus') == 'tbc':
            start = end = None
            label = plain(row.get('dateLabel')) or 'Dates to be confirmed'
        else:
            start = midnight(date.fromisoformat(row['startDate']))
            end = midnight(date.fromisoformat(row.get('endDate') or row['startDate']) + timedelta(days=1))
        category = plain(row.get('category')).casefold()
        if category in ('conference', 'festival', 'expo', 'hackathon'):
            fields['category'] = category.capitalize()
        original = row['officialUrl']
        register = row.get('ticketUrl') or original
        organiser = row.get('organizer')
        source = row['url']
        uid = row['slug']
    else:
        start = timestamp(row['startsAt'])
        end = timestamp(row['endsAt']) if row.get('endsAt') else None
        original = register = row['url']
        organiser = row.get('organizerName') or row.get('communityName')
        source = 'https://communitygowhere.com/events'
        uid = row['id']
    free = row.get('isFree')
    return EventListing(
        **fields, id=source_key(COMMUNITY, uid), organiser_name=plain(organiser) or None,
        description=plain(row.get('description') or row.get('shortDescription'), 1600),
        starts_at=start, ends_at=end, date_only=major, date_label=label,
        price='free' if free is True else 'paid' if free is False else 'unknown',
        official_url=original, registration_url=register, requires_approval=row.get('requiresApproval') is True,
        registration_closes=timestamp(row['registrationCloses']) if row.get('registrationCloses') else None,
        sources=[EventSource(name=COMMUNITY, url=source)],
    )


def collect(records, parse, cancelled):
    if len(records) > MAX_RECORDS:
        raise ValueError('Oversized event feed')
    snapshot = FeedSnapshot([], [])
    invalid = 0
    for record in records:
        withdrawn = False
        try:
            withdrawn = cancelled(record)
            item = parse(record)
        except (TypeError, ValueError, KeyError, OverflowError, AttributeError):
            if not withdrawn:
                invalid += 1
            continue
        if item:
            target = snapshot.cancelled if withdrawn else snapshot.active
            target.append(item)
    if invalid and invalid == len(records):
        raise ValueError('No readable events')
    return snapshot


def community_events(raw: bytes) -> FeedSnapshot:
    data = json.loads(raw)
    if not isinstance(data, dict) or not all(isinstance(data.get(key), list) for key in ('events', 'majorEvents')):
        raise ValueError('Invalid CommunityGoWhere response')
    records = [(row, major) for key, major in (('events', False), ('majorEvents', True)) for row in data[key]]
    return collect(records, community_item, community_cancelled)


def local_time(value):
    if isinstance(value, datetime):
        return value.astimezone(SGT) if value.tzinfo else value.replace(tzinfo=SGT)
    if isinstance(value, date):
        return midnight(value)
    raise ValueError('Invalid calendar date')


def engineers_item(event):
    title = str(event.get('SUMMARY', ''))
    start = event.decoded('DTSTART')
    end = event.decoded('DTEND') if 'DTEND' in event else None
    if not end and 'DURATION' in event:
        end = start + event.decoded('DURATION')
    description = str(event.get('DESCRIPTION', ''))
    organiser = re.search(r'(?im)^organi[sz]ed by[ \t]+(.+)$', description)
    rsvp = re.search(r'(?im)^RSVP:[ \t]*(\S+)', description)
    excerpt = re.sub(r'(?im)^(?:organi[sz]ed by |RSVP:|Details:).*$', '', description)
    name = organiser.group(1) if organiser else getattr(event.get('ORGANIZER'), 'params', {}).get('CN')
    original = str(event.get('URL', ''))
    tags = [str(tag) for tag in getattr(event.get('CATEGORIES'), 'cats', [])]
    return EventListing(
        **details(title, str(event.get('LOCATION', '')), tags),
        id=source_key(ENGINEERS, str(event.get('UID', ''))), organiser_name=plain(name) or None,
        starts_at=local_time(start), ends_at=local_time(end) if end else None,
        date_only=not isinstance(start, datetime), date_label=None, description=plain(excerpt, 1600),
        price='unknown', registration_closes=None, requires_approval=False,
        official_url=original, registration_url=rsvp.group(1) if rsvp else original,
        sources=[EventSource(name=ENGINEERS, url=original)],
    )


def engineers_events(raw: bytes) -> FeedSnapshot:
    if raw.upper().count(b'BEGIN:VEVENT') > MAX_RECORDS:
        raise ValueError('Oversized event feed')
    calendar = Calendar.from_ical(raw)
    if calendar.name != 'VCALENDAR' or calendar.errors:
        raise ValueError('Invalid Engineers.SG calendar')
    def cancelled(event):
        return (str(calendar.get('METHOD', '')).upper() == 'CANCEL'
                or str(event.get('STATUS', '')).upper() == 'CANCELLED'
                or CANCELLED.match(str(event.get('SUMMARY', ''))))

    return collect(calendar.events, engineers_item, cancelled)


@dataclass(frozen=True)
class EventProvider:
    name: EventProviderName
    url: str
    parse: Callable[[bytes], FeedSnapshot]
    minimum_seconds: int


PROVIDERS = (
    EventProvider(COMMUNITY, 'https://communitygowhere.com/api/events', community_events, 900),
    EventProvider(ENGINEERS, 'https://www.engineers.sg/cal', engineers_events, 21600),
)
