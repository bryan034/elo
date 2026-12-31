import re
from datetime import UTC, datetime, time, timedelta
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID
from zoneinfo import ZoneInfo

from elo_shared.skills import REGISTRY
from pydantic import (AfterValidator, AwareDatetime, BaseModel, ConfigDict, Field, HttpUrl, StringConstraints,
                      field_validator, model_validator)

Identifier = Annotated[str, StringConstraints(min_length=1, max_length=128, pattern=r'^[A-Za-z0-9_-]+$')]
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
WebLink = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2048)]
Duration = Literal[30, 60]
BookingStatus = Literal['submitting', 'requested', 'accepted', 'declined', 'expired', 'slot_unavailable']
Version = Annotated[int, Field(ge=1)]
CAREER_ROLE_LIMIT = 160
ApplicationStatus = Literal['none', 'draft', 'submitted', 'approved', 'declined', 'listed', 'inactive']
Bio = Annotated[str, StringConstraints(strip_whitespace=True, max_length=260)]
Experience = Annotated[int, Field(strict=True, ge=0, le=100)]
WorkEmail = Annotated[str, StringConstraints(strip_whitespace=True, max_length=254, pattern=r'^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$')]
Mobile = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r'^\+[1-9][0-9]{6,14}$')]
ChallengeId = Annotated[str, StringConstraints(min_length=1, max_length=128, pattern=r'^[A-Za-z0-9_-]+$')]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


def https_host(link: str) -> str:
    if any(character.isspace() or ord(character) < 32 or character == '\\' for character in link):
        raise ValueError('Enter a link that starts with https://')
    parts = urlsplit(link)
    if parts.scheme != 'https' or not parts.hostname or parts.username is not None or parts.password is not None:
        raise ValueError('Enter a link that starts with https://')
    if parts.port == 0:
        raise ValueError('Enter a link that starts with https://')
    return parts.hostname


class Contract(BaseModel):
    model_config = ConfigDict(extra='forbid')


Photo = Annotated[str, StringConstraints(max_length=512 * 1024, pattern=r'^data:image/jpeg;base64,')]
GoalText = Annotated[str, StringConstraints(min_length=1, max_length=CAREER_ROLE_LIMIT)]


class MemberExperience(Contract):
    role: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)]
    company: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)]
    dates: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)]
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]

    @model_validator(mode='after')
    def role_or_company(self):
        if not self.role and not self.company:
            raise ValueError('Enter a role or company.')
        return self


class ProfileDetails(Contract):
    headline: Annotated[str, StringConstraints(strip_whitespace=True, max_length=220)]
    experiences: Annotated[list[MemberExperience], Field(max_length=20)]
    photo: Photo | None


class Member(ProfileDetails):
    id: Identifier
    name: ShortText


class MemberProfile(Member):
    discoverable: bool
    version: Annotated[int, Field(ge=0)]


class SaveProfile(ProfileDetails):
    discoverable: bool = Field(strict=True)
    adult_attested: bool = Field(default=False, strict=True)
    expected_version: Annotated[int, Field(strict=True, ge=0, le=9007199254740991)]

    @model_validator(mode='after')
    def confirm_publication(self):
        if self.discoverable and not self.adult_attested:
            raise ValueError('Confirm that you are at least 18 before publishing.')
        return self


class ExpertProfile(Contract):
    name: ShortText
    role: ShortText
    field: ShortText
    organisation: ShortText
    linkedin_url: WebLink | None = None

    @field_validator('linkedin_url')
    @classmethod
    def linkedin_profile(cls, link):
        if link is not None:
            host = https_host(link)
            if not (host == 'linkedin.com' or host.endswith('.linkedin.com')) or not urlsplit(link).path.startswith('/in/'):
                raise ValueError('Enter a LinkedIn profile link.')
        return link


class ChatSkill(Contract):
    id: str
    name: str


SKILLS = {item['id']: ChatSkill(id=item['id'], name=item['names'][0]) for item in REGISTRY['skills']}
MAX_DISCUSSION_SKILLS = 5
CUSTOM_SKILL = re.compile(r'^[A-Za-z0-9][A-Za-z0-9+#.\-]*(?: [A-Za-z0-9+#.\-]+)?$')


def custom_skill_view(name):
    return ChatSkill(id='custom.' + re.sub(r'[^a-z0-9]+', '-', name.casefold()).strip('-'), name=name)


class Expert(ExpertProfile):
    photo: Photo | None = None
    bio: Bio
    accepting: bool
    id: Identifier
    open_slots: int
    skills: list[ChatSkill]
    verified: bool
    years_experience: Experience | None


class ExpertUpdate(ExpertProfile):
    account_id: Identifier
    aliases: Annotated[list[ShortText], Field(max_length=20)] = Field(default_factory=list)
    active: bool = True


class Recommendation(Contract):
    expert_id: Identifier
    role: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=CAREER_ROLE_LIMIT)]
    matched_skills: list[ChatSkill]


class ExpertMatch(Contract):
    expert_id: Identifier
    role_match: bool
    field_match: bool
    matched_skills: list[ChatSkill]


class Suggestions(Contract):
    goal_role: GoalText | None
    goal_company: GoalText | None
    goal_available: bool
    recommendation: Recommendation | None
    recommendations: Annotated[list[ExpertMatch], Field(max_length=3)]


class Slot(Contract):
    id: UUID
    version: Version
    starts_at: datetime
    durations: Annotated[tuple[Duration, ...], Field(min_length=1, max_length=2)]


class SlotCreate(Contract):
    mutation_id: UUID
    starts_at: AwareDatetime
    durations: Annotated[tuple[Duration, ...], Field(min_length=1, max_length=2)]

    @field_validator('starts_at')
    @classmethod
    def whole_minute(cls, starts_at):
        if starts_at.second or starts_at.microsecond:
            raise ValueError('Choose a start time on the minute.')
        return starts_at

    @field_validator('durations')
    @classmethod
    def distinct_durations(cls, durations):
        if len(set(durations)) != len(durations):
            raise ValueError('List each duration once.')
        return tuple(sorted(durations))


class Booking(Contract):
    id: UUID
    version: Version
    expert_id: Identifier
    expert_name: ShortText
    starts_at: datetime
    duration_minutes: Duration
    status: BookingStatus
    question: str
    meeting_url: str | None
    prep_done: bool
    notes: str
    member_name: str


class Bookmark(Contract):
    saved: bool = Field(strict=True)


SGT = ZoneInfo('Asia/Singapore')
EventProviderName = Literal['CommunityGoWhere', 'Engineers.SG']
EventTitle = Annotated[str, StringConstraints(min_length=1, max_length=220)]
EVENT_HOST = re.compile(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}')


def public_event_url(value: str) -> str:
    host = https_host(value)
    parts = urlsplit(value)
    if (not EVENT_HOST.fullmatch(host) or len(host) > 253
            or host.endswith(('.internal', '.localhost', '.local', '.home', '.lan', '.arpa', '.onion'))
            or parts.port not in (None, 443)
            or any(char in value for char in '<>"\x7f')
            or re.search(r'%0[ad]|%00', value, re.I)):
        raise ValueError('Invalid event URL')
    return parts.geturl()


EventLink = Annotated[WebLink, AfterValidator(public_event_url)]


class EventSource(Contract):
    name: EventProviderName
    url: EventLink


class EventListing(Contract):
    id: Identifier
    title: EventTitle
    description: str = Field(max_length=1600)
    organiser_name: EventTitle | None
    starts_at: AwareDatetime | None
    ends_at: AwareDatetime | None
    date_only: bool
    date_label: EventTitle | None
    location_label: str | None = Field(max_length=350)
    format: Literal['online', 'in_person', 'unknown']
    price: Literal['free', 'paid', 'unknown']
    category: EventTitle
    industries: list[EventTitle]
    official_url: EventLink
    registration_url: EventLink | None
    registration_closes: AwareDatetime | None
    requires_approval: bool
    sources: list[EventSource] = Field(min_length=1)

    @model_validator(mode='after')
    def check_dates(self):
        if self.starts_at is None and not self.date_label:
            raise ValueError('Missing date')
        if self.starts_at and self.starts_at.year == datetime.max.year:
            raise ValueError('Invalid event date')
        if self.ends_at and (not self.starts_at or self.ends_at <= self.starts_at):
            raise ValueError('Invalid event time range')
        return self

    def expiry(self) -> datetime | None:
        if self.ends_at or not self.starts_at:
            return self.ends_at
        return datetime.combine(self.starts_at.astimezone(SGT).date() + timedelta(days=1), time.min, SGT)


class ExternalEvent(EventListing):
    saved: bool
    match_reasons: list[str]
    match_score: int = 0


class EventFeed(Contract):
    name: EventProviderName
    status: Literal['ready', 'refreshing', 'stale', 'unavailable']
    refreshed_at: AwareDatetime | None


class ExternalEvents(Contract):
    items: list[ExternalEvent]
    feeds: list[EventFeed]
    matching_limited: bool


class Connection(Contract):
    id: UUID
    expert_id: Identifier
    version: Version
    status: Literal['pending', 'connected', 'withdrawn', 'declined']


class IncomingConnection(Connection):
    member_name: ShortText


class Workspace(Suggestions):
    operator: bool
    saved_expert_ids: list[Identifier]
    connections: list[Connection]
    incoming: list[IncomingConnection]
    access: Literal['locked', 'enabled']
    members: list[Member]
    saved_members: list[Member]
    connected_members: list[Member]
    experts: list[Expert]
    bookings: list[Booking]
    expert_inbox: bool
    expert_application_status: ApplicationStatus


class Mutation(Contract):
    mutation_id: UUID


EventFormat = Literal['online', 'in_person']
EventStatus = Literal['draft', 'published', 'closed', 'cancelled', 'completed']
EventCategory = Literal['Networking', 'Workshop', 'Talk', 'Mock interview', 'Portfolio review', 'Study group', 'Other']
EventTag = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
EventCapacity = Annotated[int, Field(strict=True, ge=1, le=1000)]


class EventFields(Contract):
    title: ShortText
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)] = ''
    category: EventCategory | None = None
    industries: Annotated[list[EventTag], Field(max_length=10)] = Field(default_factory=list)
    skills: Annotated[list[EventTag], Field(max_length=10)] = Field(default_factory=list)
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None
    registration_deadline: AwareDatetime | None = None
    format: EventFormat = 'in_person'
    venue: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240)] | None = None
    meeting_url: WebLink | None = None
    capacity: EventCapacity | None = None

    @field_validator('starts_at', 'ends_at', 'registration_deadline', mode='before')
    @classmethod
    def iso_timestamp(cls, value):
        if value is not None and not isinstance(value, datetime) and (
                not isinstance(value, str) or 'T' not in value):
            raise ValueError('Enter a date and time with a timezone.')
        return value

    @field_validator('starts_at', 'ends_at', 'registration_deadline')
    @classmethod
    def event_time(cls, value):
        if value is None:
            return value
        if value.year in (1, 9999) or value.astimezone(UTC).year in (1, 9999):
            raise ValueError('Choose a valid calendar date.')
        return value.astimezone(UTC).replace(microsecond=value.microsecond // 1000 * 1000)

    @field_validator('industries', 'skills')
    @classmethod
    def unique_labels(cls, labels):
        if len({item.casefold() for item in labels}) != len(labels):
            raise ValueError('List each topic once.')
        return labels

    @model_validator(mode='after')
    def consistent_fields(self):
        if self.starts_at and self.ends_at and self.starts_at >= self.ends_at:
            raise ValueError('Choose an end time after the start.')
        if self.starts_at and self.ends_at and self.ends_at - self.starts_at > timedelta(days=7):
            raise ValueError('One-off events can last up to seven days.')
        if self.starts_at and self.registration_deadline and self.registration_deadline > self.starts_at:
            raise ValueError('Close registration by the start time.')
        if self.format == 'online' and self.venue or self.format == 'in_person' and self.meeting_url:
            raise ValueError('Use a venue for in-person events and a private meeting link for online events.')
        if self.meeting_url:
            if not https_host(self.meeting_url) or not HttpUrl(self.meeting_url).host:
                raise ValueError('Enter a valid HTTPS meeting link.')
        public = [self.title, self.description, self.venue or '', *self.industries, *self.skills]
        if any('://' in value for value in public):
            raise ValueError('Keep links out of public event details.')
        return self


class EventSave(Mutation):
    expected_version: Annotated[int, Field(strict=True, ge=0, le=9007199254740991)]
    details: EventFields
    publish: bool = Field(default=False, strict=True)


class EventAction(Mutation):
    expected_version: Annotated[int, Field(strict=True, ge=1, le=9007199254740991)]
    action: Literal['publish', 'close', 'cancel']


class RegistrationAction(Mutation):
    expected_version: Annotated[int, Field(strict=True, ge=1, le=9007199254740991)]
    action: Literal['register', 'withdraw']


class DiscoverableEvent(Contract):
    id: UUID
    title: str
    description: str
    category: EventCategory
    industries: Annotated[list[EventTag], Field(max_length=10)]
    skills: Annotated[list[EventTag], Field(max_length=10)]
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    organiser_name: str
    location_label: str
    format: EventFormat
    capacity: EventCapacity
    remaining_seats: int
    match_reasons: list[str] = Field(default_factory=list)
    match_score: int = 0


class CommunityDiscovery(Contract):
    items: list[DiscoverableEvent]
    matching_limited: bool = False
    next_after: UUID | None = None


class CommunityEvent(EventFields):
    id: UUID
    version: Version
    organiser_name: str
    status: EventStatus
    viewer: Literal['organiser', 'attendee', 'visitor']
    remaining_seats: int | None
    registration_open: bool
    started: bool


class CommunityEventList(Contract):
    items: list[CommunityEvent]
    next_after: UUID | None = None


class EventAttendee(Contract):
    name: str
    registered_at: AwareDatetime


class EventAttendees(Contract):
    items: list[EventAttendee]


class CalendarEvent(Contract):
    id: UUID
    title: str
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    role: Literal['organiser', 'attendee']


class EventCalendar(Contract):
    items: list[CalendarEvent]
    next_after: UUID | None = None


class ChangeConnection(Mutation):
    action: Literal['request', 'withdraw']
    expected_version: Annotated[int, Field(strict=True, ge=0)]


class DecideConnection(Mutation):
    decision: Literal['accept', 'decline']
    expected_version: Annotated[int, Field(strict=True, ge=1)]


MessageId = Annotated[str, StringConstraints(pattern=r'^[a-f0-9]{24}$')]


class SendMessage(Mutation):
    expected_version: Annotated[int, Field(strict=True, ge=1)]
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class DirectMessage(Contract):
    id: MessageId
    text: str
    sent_at: datetime
    mine: bool
    unread: bool


class Conversation(Contract):
    id: UUID
    expert_id: Identifier
    version: Version
    status: Literal['pending', 'connected']
    as_expert: bool
    name: ShortText
    latest: DirectMessage | None
    unread: bool


class MessagePage(Contract):
    messages: list[DirectMessage]
    more: bool


class ReadMessages(Contract):
    message_ids: Annotated[list[MessageId], Field(min_length=1, max_length=40)]


class ReadReceipt(Contract):
    updated: int


class DiscussionSkills(Contract):
    skill_ids: Annotated[list[str], Field(max_length=MAX_DISCUSSION_SKILLS)]
    custom_skills: Annotated[list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=24)]],
                             Field(max_length=MAX_DISCUSSION_SKILLS)] = Field(default_factory=list)

    @field_validator('skill_ids')
    @classmethod
    def known_skills(cls, values):
        if len(set(values)) != len(values) or any(value not in SKILLS for value in values):
            raise ValueError('Choose distinct skills from the list.')
        return values

    @field_validator('custom_skills')
    @classmethod
    def own_skills(cls, values):
        cleaned = [' '.join(value.split()) for value in values]
        if any(not CUSTOM_SKILL.match(value) for value in cleaned):
            raise ValueError('Use up to two words per skill, with letters and numbers only.')
        if len({value.casefold() for value in cleaned}) != len(cleaned):
            raise ValueError('Each skill can only be added once.')
        return cleaned

    @model_validator(mode='after')
    def skill_limit(self):
        if len(self.skill_ids) + len(self.custom_skills) > MAX_DISCUSSION_SKILLS:
            raise ValueError(f'Choose up to {MAX_DISCUSSION_SKILLS} skills.')
        if {value.casefold() for value in self.custom_skills} & {SKILLS[key].name.casefold() for key in self.skill_ids}:
            raise ValueError('Each skill can only be added once.')
        return self


class WeeklyTime(Contract):
    weekday: Annotated[int, Field(strict=True, ge=0, le=6)]
    time: Annotated[str, StringConstraints(pattern=r'^(?:[01]\d|2[0-3]):(?:00|30)$')]

    @field_validator('time')
    @classmethod
    def same_day(cls, value):
        if value == '23:30':
            raise ValueError('Choose a time that ends before midnight.')
        return value


class HostListing(Contract):
    expert: Expert
    active: bool
    version: Annotated[int, Field(ge=0)]
    weekly: WeeklyTime | None
    skills: list[ChatSkill]


class ListingMutation(Mutation):
    expected_version: Annotated[int, Field(strict=True, ge=0)]


class EditListing(ListingMutation, DiscussionSkills):
    bio: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=260)]
    years_experience: Experience

    @model_validator(mode='after')
    def has_skill(self):
        if not self.skill_ids and not self.custom_skills:
            raise ValueError('Choose at least one skill.')
        return self


class Availability(ListingMutation):
    accepting: bool = Field(strict=True)
    weekly: WeeklyTime | None


class ApplicationDetails(ExpertProfile, DiscussionSkills):
    years_experience: Experience
    bio: Bio = ''
    qualification: Annotated[str, StringConstraints(strip_whitespace=True, max_length=160)] = ''
    work_email: WorkEmail | None = None
    mobile: Mobile | None = None

    @field_validator('work_email', mode='before')
    @classmethod
    def normalized_email(cls, value):
        return value.casefold() if isinstance(value, str) else value


class EmailChallenge(Contract):
    challenge_id: ChallengeId
    masked_email: Annotated[str, StringConstraints(max_length=260, min_length=1)]
    expires_at: AwareDatetime
    resend_at: AwareDatetime


class ApplicationSummary(Contract):
    status: ApplicationStatus


class ApplicationView(ApplicationSummary):
    version: Annotated[int, Field(ge=0)]
    details: ApplicationDetails | None
    email_verified: bool
    challenge: EmailChallenge | None
    reason: Reason | None
    skills: list[ChatSkill]


class SaveApplication(Mutation):
    expected_version: Annotated[int, Field(strict=True, ge=0)]
    details: ApplicationDetails


class ApplicationMutation(Mutation):
    expected_version: Annotated[int, Field(strict=True, ge=1)]


class VerifyEmail(ApplicationMutation):
    challenge_id: ChallengeId
    code: Annotated[str, StringConstraints(pattern=r'^[0-9]{6}$')]


class AdultAttestation(Contract):
    adult_attested: Literal[True]

    @field_validator('adult_attested', mode='before')
    @classmethod
    def requires_age_attestation(cls, value):
        if value is not True:
            raise ValueError('Confirm that you are at least 18.')
        return value


class SubmitApplication(ApplicationMutation, AdultAttestation):
    pass


class ApplicationQueueItem(Contract):
    account_id: Identifier
    version: Version
    name: ShortText
    role: ShortText
    organisation: ShortText
    submitted_at: datetime


class ReviewApplication(Contract):
    skills: list[ChatSkill]
    account_id: Identifier
    version: Version
    status: Literal['submitted', 'approved', 'declined']
    details: ApplicationDetails
    submitted_at: datetime
    email_verified_at: datetime
    expert_id: Identifier | None
    reason: Reason | None


class DecideApplication(ApplicationMutation):
    decision: Literal['approve', 'decline']
    reason: Reason | None = None

    @model_validator(mode='after')
    def decline_reason(self):
        if (self.decision == 'decline') != (self.reason is not None):
            raise ValueError('Only a decline needs a reason for the applicant.')
        return self


class ApplicationDecision(Contract):
    account_id: Identifier
    version: Version
    status: Literal['approved', 'declined']
    expert_id: Identifier | None
    reason: Reason | None


class RequestChat(Mutation, AdultAttestation):
    expert_id: Identifier
    slot_id: UUID
    slot_version: Version
    duration_minutes: Duration
    question: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]


class BookingMutation(Mutation):
    expected_version: Version


class DecideChat(BookingMutation):
    decision: Literal['accept', 'decline']
    meeting_url: WebLink | None = None

    @model_validator(mode='after')
    def meeting_details(self):
        if self.decision == 'accept':
            if self.meeting_url is None:
                raise ValueError('Add a meeting link (starting with https://) to accept.')
            https_host(self.meeting_url)
        elif self.meeting_url is not None:
            raise ValueError('A declined request has no meeting link.')
        return self


class FollowUp(BookingMutation):
    prep_done: bool
    notes: Annotated[str, StringConstraints(max_length=4000)]


class AccessUpdate(Mutation):
    enabled: bool


class Access(Contract):
    access: Literal['locked', 'enabled']


class ReportCreate(Mutation):
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class ReportReceipt(Contract):
    id: UUID


class Report(ReportReceipt):
    booking_id: UUID
    reporter_id: Identifier
    reason: str
    created_at: datetime
