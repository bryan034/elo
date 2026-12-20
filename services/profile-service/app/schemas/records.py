from datetime import datetime
from typing import Literal
from uuid import UUID

from elo_shared.admin_records import RecordPage, RecordQuery
from pydantic import BaseModel, ConfigDict, Field


Purpose = Literal['support', 'safety']


class UserSearch(BaseModel):
    purpose: Purpose
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    search: str = Field(min_length=2, max_length=254, pattern=r'^[^\x00]+$')
    offset: int = Field(default=0, ge=0, le=1000000)


class UserSummary(BaseModel):
    account_id: UUID
    name: str
    email: str
    plan: Literal['free', 'premium']
    created_at: datetime


class UserResults(BaseModel):
    rows: list[UserSummary]
    total: int


class RecordSelection(RecordQuery):
    purpose: Purpose
    section: Literal['account', 'profile', 'skills', 'cv', 'career', 'assessments', 'roadmaps', 'jobs']


class UserRecords(RecordPage):
    user: UserSummary
