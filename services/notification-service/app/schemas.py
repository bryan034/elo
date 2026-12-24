from datetime import datetime
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import AfterValidator, BaseModel, ConfigDict, StrictBool, StringConstraints, model_validator
from pydantic.json_schema import SkipJsonSchema

Identifier = Annotated[str, StringConstraints(min_length=1, max_length=128, pattern=r'^[A-Za-z0-9_-]+$')]
Section = Literal['roadmap', 'network', 'pip_chats', 'calendar', 'skills_profile', 'career_goal']
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Body = Annotated[str, StringConstraints(strip_whitespace=True, max_length=400)]
ActionLabel = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
Kind = Literal['week_ready', 'missed_sessions', 'pip_reply', 'chat_requested', 'chat_accepted', 'direct_message']
DedupeKey = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


def in_app_path(link: str) -> str:
    if (not link.startswith('/') or link.startswith('//') or '\\' in link
            or any(character.isspace() or ord(character) < 32 or ord(character) == 127 for character in link)):
        raise ValueError('Use an in-app path that starts with a single /.')
    parts = urlsplit(link)
    if parts.scheme or parts.netloc:
        raise ValueError('Use an in-app path that starts with a single /.')
    return link


Link = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300), AfterValidator(in_app_path)]


class Contract(BaseModel):
    model_config = ConfigDict(extra='forbid')


class Notification(Contract):
    id: str
    section: Section
    title: str
    body: str
    action_label: str | None
    link: str
    created_at: datetime
    read_at: datetime | None


class NotificationPage(Contract):
    items: list[Notification]
    unread_count: int


class UnreadCount(Contract):
    unread_count: int


class NotificationCreate(Contract):
    account_id: Identifier
    section: Section
    title: Title
    body: Body
    action_label: ActionLabel | None = None
    link: Link
    dedupe_key: DedupeKey
    kind: Kind | None = None


class NotificationPreferences(Contract):
    week_ready: bool
    missed_sessions: bool
    pip_replies: bool
    direct_messages: bool
    message_previews: bool
    coffee_chats: bool


class NotificationPreferencesWrite(Contract):
    model_config = ConfigDict(extra='forbid', json_schema_extra={'minProperties': 1})
    week_ready: StrictBool | SkipJsonSchema[None] = None
    missed_sessions: StrictBool | SkipJsonSchema[None] = None
    pip_replies: StrictBool | SkipJsonSchema[None] = None
    direct_messages: StrictBool | SkipJsonSchema[None] = None
    message_previews: StrictBool | SkipJsonSchema[None] = None
    coffee_chats: StrictBool | SkipJsonSchema[None] = None

    @model_validator(mode='after')
    def chosen_values(self):
        values = [getattr(self, name) for name in self.model_fields_set]
        if not values or None in values:
            raise ValueError('Choose at least one notification setting.')
        return self
