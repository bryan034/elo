from datetime import date, datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.mail import normalize_email

Page = Literal['calendar', 'career', 'career-goal', 'chats-socials', 'cv', 'dashboard', 'jobs',
               'profile', 'reviews', 'roadmap', 'settings']


class Activity(BaseModel):
    model_config = ConfigDict(extra='forbid')
    page: Page
    seconds: int = Field(default=0, strict=True, ge=0, le=14400)
    buy_week: bool = Field(default=False, strict=True)


class Approval(BaseModel):
    model_config = ConfigDict(extra='forbid')
    request_id: str = Field(pattern='^[0-9a-f]{64}$')
    through: date | None


class EmailApproval(BaseModel):
    model_config = ConfigDict(extra='forbid')
    email: str = Field(max_length=254)
    through: date | None

    @field_validator('email')
    @classmethod
    def valid_email(cls, value: str) -> str:
        return normalize_email(value.strip())


class EmailGrant(EmailApproval):
    actor: str = Field(pattern='^[a-f0-9]{64}$')


class Grant(Approval):
    actor: str = Field(pattern='^[a-f0-9]{64}$')


class RequestRow(BaseModel):
    request_id: str
    email: str
    source: Literal['google_forms']
    requested_at: datetime
    status: Literal['eligible', 'premium', 'billing', 'expired']
    through: date | None


class Requests(BaseModel):
    rows: list[RequestRow]
    total: int


class Day(BaseModel):
    day: date
    active: int
    regular: int


class PageUsage(BaseModel):
    page: Page
    users: int
    seconds: int


class ReportingPeriod(BaseModel):
    days: Literal['7', '14', '30', 'all', 'custom']
    start: date | None = None
    end: date | None = None


class Overview(BaseModel):
    accounts: int
    premium: int
    subscriptions: int
    signups: int
    previous_signups: int | None
    repeat_users: int
    waitlist_clickers: int
    regular: int
    active: int
    clickers: int
    clicks: int
    week_interest: int
    daily: list[Day]
    pages: list[PageUsage]
    start: datetime
    end: datetime
    first_day: date | None
