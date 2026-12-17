from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from elo_shared.plans import AccountType
from app.domain.billing import SubscriptionState

MAX_WEEK_QUANTITY = 24


class WeekPrice(BaseModel):
    unit_amount: int
    currency: str


class SubscriptionSummary(BaseModel):
    unit_amount: int
    currency: str
    interval: Literal['day', 'week', 'month', 'year']
    period_end: datetime
    cancel_at_period_end: bool


class BillingView(BaseModel):
    enabled: bool
    account_type: AccountType
    subscription_state: SubscriptionState
    can_manage: bool
    week_tokens: int
    premium_acc_access: date | None
    week_price: WeekPrice | None
    subscription: SubscriptionSummary | None


class BillingRedirect(BaseModel):
    url: str


class WeekPurchase(BaseModel):
    model_config = ConfigDict(extra='forbid')
    quantity: Annotated[int, Field(ge=1, le=MAX_WEEK_QUANTITY, strict=True)]


class PurchaseInterest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    kind: Literal['week_tokens', 'premium_waitlist', 'premium_request']
    quantity: Annotated[int, Field(ge=1, le=MAX_WEEK_QUANTITY, strict=True)] | None = None


class WeekTokenSpend(BaseModel):
    model_config = ConfigDict(extra='forbid')
    key: Annotated[str, Field(min_length=1, max_length=120, pattern=r'^[A-Za-z0-9:_-]+$')]
    starts_on: date | None = Field(default=None, description=(
        'First Singapore date of the window the token pays for. Access then runs seven days from the latest of '
        'this date, today and the current access end. At most 31 days ahead.'))


class WeekTokenReceipt(BaseModel):
    spent: Literal[True]
    week_tokens: int
    premium_acc_access: date
