from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, SecretStr

from app.schemas.analytics import Overview


class Invitation(BaseModel):
    model_config = ConfigDict(extra='forbid')
    email: str = Field(max_length=254)
    role: Literal['viewer', 'manager']
    records: bool = Field(default=False, strict=True)


class RecordPermission(BaseModel):
    model_config = ConfigDict(extra='forbid')
    email: str = Field(max_length=254)
    records: bool = Field(strict=True)


class SessionLookup(BaseModel):
    session_id: str = Field(pattern='^[a-f0-9]{64}$')


class Identity(BaseModel):
    email: str


class Credentials(BaseModel):
    model_config = ConfigDict(extra='forbid')
    email: str = Field(max_length=254)
    password: SecretStr = Field(min_length=14, max_length=128)
    code: str = Field(pattern=r'^[0-9]{6}$')
    invitation: str | None = Field(default=None, min_length=43, max_length=43)


class Ticket(BaseModel):
    invitation: str = Field(min_length=43, max_length=43)


class Traffic(BaseModel):
    visitors: int = Field(ge=0)
    visits: int = Field(ge=0)
    pageviews: int = Field(ge=0)
    bounces: int = Field(ge=0)
    totaltime: int = Field(ge=0)


class Report(BaseModel):
    metrics: Overview
    traffic: Traffic | None


class Removal(BaseModel):
    email: str = Field(max_length=254)
