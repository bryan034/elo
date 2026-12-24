import json
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.product_feedback import Action, Area


def read_object(raw):
    def unique(pairs):
        data = dict(pairs)
        if len(data) != len(pairs):
            raise ValueError('Duplicate JSON field')
        return data

    value = json.loads(raw, object_pairs_hook=unique)
    if not isinstance(value, dict):
        raise ValueError('Expected a JSON object')
    return value


class Unlock(BaseModel):
    model_config = ConfigDict(extra='forbid')
    code: str = Field(min_length=16, max_length=80)


class StartRun(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    revision: int = Field(ge=1)


class Screening(BaseModel):
    """Only the trusted demo launcher supplies a screening, never a browser request."""
    model_config = ConfigDict(extra='forbid', strict=True, frozen=True, allow_inf_nan=False)
    case: Literal['notification', 'swipe', 'linkedin', 'cv', 'calendar']
    model: Literal['gpt-6-luna']
    troubleshooting_only: float = Field(ge=0.95, le=1)
    requires_restriction: float = Field(ge=0, le=0.05)
    input_tokens: int | None = Field(default=None, ge=0, le=10**7)
    output_tokens: int | None = Field(default=None, ge=0, le=10**7)


Term = Literal['swipe', 'right', 'delete', 'return', 'linkedin', 'wait', 'review', 'repeat', 'study', 'missing']


class Arguments(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)


class Search(Arguments):
    area: Area
    terms: list[Term] = Field(min_length=1, max_length=5)


class Similar(Search):
    days: int = Field(ge=1, le=90)


class Detail(Arguments):
    issue_id: str = Field(pattern=r'^(DEMO-[0-9]{1,5}|LOCAL-[0-9a-f]{32})$')


class Lookup(Arguments):
    area: Area
    topic: Literal['swipe', 'restore', 'linkedin', 'review', 'block']


class Function(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    name: str = Field(pattern=r'^[a-z_]{1,48}$')
    arguments: str = Field(max_length=512)


class Call(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    id: str = Field(pattern=r'^[A-Za-z0-9_-]{1,128}$')
    type: Literal['function']
    function: Function


class Recommendation(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    area: Area
    category: Literal['swipe', 'restore', 'linkedin', 'review', 'block', 'incident', 'unclear', 'restricted']
    severity: Literal['low', 'medium', 'high']
    evidence_ids: list[str] = Field(min_length=1, max_length=10)
    uncertainty: Literal['snapshot_only', 'unverified', 'insufficient', 'manual_review']
    missing_information: Literal['build_browser_steps', 'review_step', 'reproduction', 'none']
    action: Action
    target: str | None
    target_revision: int | None = Field(ge=1)


class Proposal(Recommendation):
    summary: str = Field(max_length=140)
    observed_facts: list[str]
    draft: str = Field(max_length=400)
