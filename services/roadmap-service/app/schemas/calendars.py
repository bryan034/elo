from datetime import datetime
from typing import Annotated, Literal

from pydantic import Field, SecretStr, field_validator

from app.clients.icloud import ICloudError, feed_url
from app.schemas.base import Contract

Provider = Literal['google', 'apple']
Identifier = Annotated[str, Field(min_length=1, max_length=128)]


class GoogleStart(Contract):
    edit: bool


class Consent(Contract):
    url: str
    state: str


class GoogleDiscovery(Contract):
    provider: Literal['google']
    state: Identifier
    code: SecretStr = Field(min_length=1, max_length=4096)


class AppleDiscovery(Contract):
    provider: Literal['apple']
    url: SecretStr = Field(min_length=1, max_length=2048)

    @field_validator('url')
    @classmethod
    def share_link(cls, url):
        try:
            return SecretStr(feed_url(url.get_secret_value()))
        except ICloudError:
            raise ValueError('Use an iCloud public calendar link.') from None


class CalendarOption(Contract):
    id: Identifier
    name: str
    writable: bool
    selected: bool
    destination: bool


class Discovery(Contract):
    ticket: Identifier
    calendars: list[CalendarOption]


class Selection(Contract):
    ticket: Identifier
    selected: list[Identifier] = Field(min_length=1, max_length=10)
    destination: Identifier | None = None


class Disconnect(Contract):
    provider: Provider


class GoogleChoices(Contract):
    provider: Literal['google']


class CalendarRemoval(Contract):
    provider: Provider
    calendar: Identifier


class LinkedCalendar(Contract):
    id: Identifier
    name: str


class Connection(Contract):
    provider: Provider
    calendars: list[LinkedCalendar]
    destination: str | None
    synced_at: datetime | None
    error: str | None


class Busy(Contract):
    start: datetime
    end: datetime


class CalendarStatus(Contract):
    available: list[Provider]
    connections: list[Connection]
    busy: list[Busy]
    workspace_version: int


class Export(Contract):
    ids: list[Identifier] = Field(max_length=1000)
