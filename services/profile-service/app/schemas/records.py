from datetime import date, datetime
from typing import Literal
from uuid import UUID

from elo_shared.admin_records import RecordPage, RecordQuery
from pydantic import BaseModel, ConfigDict, Field


Purpose = Literal['support', 'safety', 'profile']


class UserSearch(BaseModel):
    purpose: Purpose = 'profile'
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    search: str = Field(default='', max_length=254, pattern=r'^[^\x00]*$')
    created_from: date | None = None
    created_to: date | None = None
    has_goal: bool | None = None
    has_cv: bool | None = None
    has_skills: bool | None = None
    order: Literal['newest', 'oldest'] = 'newest'
    offset: int = Field(default=0, ge=0, le=1000000)


class ActivitySearch(BaseModel):
    model_config = ConfigDict(extra='forbid')
    day: date
    cohort: Literal['day', 'week', 'month', 'regular', 'daily']
    offset: int = Field(default=0, ge=0, le=1000000)


class UserSummary(BaseModel):
    last_active: date | None = None
    active_days: int = 0
    account_id: UUID
    name: str
    email: str
    plan: Literal['free', 'premium']
    created_at: datetime


class UserResults(BaseModel):
    rows: list[UserSummary]
    total: int
    counts: dict[str, int] | None = None


class RecordSelection(RecordQuery):
    purpose: Purpose = 'profile'
    section: Literal['account', 'profile', 'skills', 'cv', 'career', 'assessments', 'roadmaps', 'jobs']


class UserRecords(RecordPage):
    user: UserSummary
