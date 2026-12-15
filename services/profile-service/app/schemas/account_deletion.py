from typing import Literal
from pydantic import BaseModel, ConfigDict, Field
from app.schemas.accounts import Secret


class AccountDeletion(BaseModel):
    model_config = ConfigDict(extra='forbid')
    confirmation: Literal['DELETE']


class DeletionReceipt(BaseModel):
    feedback_token: str = Field(description='Single-use token that attaches optional feedback within 24 hours.')


class DeletionFeedback(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    feedback_token: Secret
    feedback: str = Field(min_length=1, max_length=2000)
