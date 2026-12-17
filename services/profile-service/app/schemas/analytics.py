from datetime import date, datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field

Page = Literal['calendar', 'career', 'career-goal', 'chats-socials', 'cv', 'dashboard', 'jobs',
               'profile', 'reviews', 'roadmap', 'settings']


class Activity(BaseModel):
    model_config = ConfigDict(extra='forbid')
    page: Page
    seconds: int = Field(default=0, strict=True, ge=0, le=14400)
    buy_week: bool = Field(default=False, strict=True)


class Grant(BaseModel):
    model_config = ConfigDict(extra='forbid')
    request_id: str = Field(pattern='^[0-9a-f]{24}$')
    through: date
    actor: str = Field(pattern='^[a-f0-9]{64}$')


class RequestRow(BaseModel):
    request_id: str
    email: str
    source: Literal['premium_request', 'premium_waitlist']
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


class Overview(BaseModel):
    accounts: int
    premium: int
    subscriptions: int
    signups: int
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
