from typing import Literal
from pydantic import BaseModel, ConfigDict, Field

MAX_TEXT = 20_000
MAX_JD_TEXT = 8_000
MAX_FILE_MIB = 2
MAX_FILE = MAX_FILE_MIB * 1024 * 1024
MAX_BODY = MAX_FILE + 64 * 1024
URL_NETWORK_TIMEOUT = 5
URL_IMPORT_TIMEOUT = 25
URL_WORKER_TIMEOUT = 30
DOCUMENT_WORKER_TIMEOUT = 20


class UrlInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    url: str = Field(min_length=1, max_length=2048)


class ImportErrorView(BaseModel):
    detail: str


class MonthlyGoalLimitView(ImportErrorView):
    code: Literal['career_monthly_allowance']


MONTHLY_GOAL_RESPONSE = {429: {'model': MonthlyGoalLimitView, 'description': 'The free calendar-month career goal allowance has been used.'}}


class Preview(BaseModel):
    kind: Literal['url', 'document']
    text: str = Field(min_length=1, max_length=MAX_TEXT)
    source_name: str
    source_url: str | None = None
    notices: list[str] = Field(default_factory=list)


class JDPreview(Preview):
    text: str = Field(min_length=1, max_length=MAX_JD_TEXT)
