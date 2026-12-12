import re
from datetime import datetime
from typing import Annotated, Literal

from pydantic import Field, SecretStr, field_validator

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
    email: str = Field(min_length=3, max_length=320, pattern=r'^[^\s:@]+@[^\s@]+$')
    password: SecretStr
    edit: bool

    @field_validator('password')
    @classmethod
    def app_password(cls, password):
        if not re.fullmatch(r'[a-zA-Z]{4}(-[a-zA-Z]{4}){3}', password.get_secret_value()):
            raise ValueError('Use an app-specific password.')
        return password


class CalendarOption(Contract):
    id: Identifier
    name: str
    writable: bool


class Discovery(Contract):
    ticket: Identifier
    calendars: list[CalendarOption]


class Selection(Contract):
    ticket: Identifier
    selected: list[Identifier] = Field(min_length=1, max_length=10)
    destination: Identifier | None = None


class Disconnect(Contract):
    provider: Provider


class Connection(Contract):
    provider: Provider
    names: list[str]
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
