from typing import Literal
import unicodedata
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

Area = Literal['notifications', 'sign_in', 'cv', 'calendar', 'roadmap', 'jobs', 'settings',
               'privacy', 'billing', 'other']
Action = Literal['create_issue', 'link_issue', 'explain', 'clarify', 'escalate']


def plain_text(text):
    return ''.join(ch for ch in unicodedata.normalize('NFKC', text)
                   if unicodedata.category(ch) not in ('Cf', 'Cc') or ch.isspace())


class ProductFeedback(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    mutation_id: UUID
    area: Area
    kind: Literal['problem', 'idea', 'question'] | None = None
    text: str = Field(min_length=1, max_length=2000)

    @field_validator('text')
    @classmethod
    def visible_content(cls, value):
        normalized = plain_text(value).strip()
        if not normalized or len(normalized) > 2000:
            raise ValueError('Enter 1 to 2,000 visible characters.')
        return value


class FeedbackReceipt(BaseModel):
    receipt_id: UUID
    status: Literal['received'] = 'received'


class ReviewCommand(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    revision: int = Field(ge=1)
    proposal_id: str = Field(pattern=r'^[0-9a-f]{32}$')
    action: Action
    target: str | None
    target_revision: int | None
