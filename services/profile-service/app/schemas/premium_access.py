from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.mail import normalize_email


class DirectoryQuery(BaseModel):
    order: Literal['email', 'newest', 'oldest'] = 'email'
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    plan: Literal['all', 'premium', 'free']
    search: str = Field(default='', max_length=254, pattern=r'^[^\x00]*$')
    offset: int = Field(default=0, ge=0, le=1000000)


class DomainRule(BaseModel):
    domain: str
    revision: UUID


class EmailRule(BaseModel):
    email: str
    revision: UUID


class DirectoryEntry(BaseModel):
    created_at: datetime
    account_id: UUID
    name: str
    email: str
    source: Literal['subscription', 'manual', 'trial', 'invitation', 'perpetual', 'domain', 'email', 'free']
    through: date | None
    revision: str


class Directory(BaseModel):
    rows: list[DirectoryEntry]
    total: int
    domains: list[DomainRule]
    emails: list[EmailRule]


class AccessTarget(BaseModel):
    model_config = ConfigDict(extra='forbid')
    account_id: UUID
    revision: str = Field(pattern='^[a-f0-9]{64}$')


class GrantAccess(AccessTarget):
    action: Literal['grant']
    through: date | None


class RevokeAccess(AccessTarget):
    action: Literal['revoke']


class DomainTarget(BaseModel):
    model_config = ConfigDict(extra='forbid')
    domain: str = Field(max_length=254)

    @field_validator('domain')
    @classmethod
    def normalize(cls, value):
        domain = value.strip().removeprefix('@')
        if '@' in domain or '.' not in domain:
            raise ValueError('Enter an email domain.')
        return normalize_email('x@' + domain).split('@')[1]


class AddDomain(DomainTarget):
    action: Literal['add']


class RemoveDomain(DomainTarget):
    action: Literal['remove']
    revision: UUID


class EmailTarget(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    email: str = Field(max_length=254)

    @field_validator('email')
    @classmethod
    def normalize(cls, value):
        return normalize_email(value)


class AddEmail(EmailTarget):
    action: Literal['add_email']


class RemoveEmail(EmailTarget):
    action: Literal['remove_email']
    revision: UUID


AccessChange = GrantAccess | RevokeAccess | AddDomain | RemoveDomain | AddEmail | RemoveEmail
