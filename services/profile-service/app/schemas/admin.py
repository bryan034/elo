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
    password: SecretStr = Field(min_length=8, max_length=128)
    code: str = Field(pattern=r'^[0-9]{6}$')
    reset_code: str | None = Field(default=None, pattern=r'^[0-9]{6}$')
    replace_authenticator: bool = Field(default=False, strict=True)


class AuthenticatorProof(BaseModel):
    model_config = ConfigDict(extra='forbid')
    password: SecretStr = Field(min_length=8, max_length=128)
    email_code: str = Field(pattern=r'^[0-9]{6}$')


class Enrollment(BaseModel):
    email: str
    secret: str | None = None
    qr: list[list[bool]] | None = None


class Timing(BaseModel):
    p75: float = Field(ge=0, allow_inf_nan=False)


class Performance(BaseModel):
    count: int = Field(ge=0)
    lcp: Timing
    inp: Timing
    ttfb: Timing


class BrowserErrors(BaseModel):
    occurrences: int = Field(ge=0)
    visits: int = Field(ge=0)


class Traffic(BaseModel):
    visitors: int = Field(ge=0)
    visits: int = Field(ge=0)
    pageviews: int = Field(ge=0)
    bounces: int = Field(ge=0)
    totaltime: int = Field(ge=0)
    performance: Performance | None = None
    errors: BrowserErrors | None = None


UmamiStatus = Literal['connected', 'website', 'credentials', 'login', 'two_factor', 'access', 'unavailable', 'invalid_report']


class Report(BaseModel):
    metrics: Overview
    traffic: Traffic | None
    umami_status: UmamiStatus


class Removal(BaseModel):
    email: str = Field(max_length=254)
