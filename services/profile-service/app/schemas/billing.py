from pydantic import BaseModel

from elo_shared.plans import AccountType
from app.domain.billing import SubscriptionState


class BillingView(BaseModel):
    enabled: bool
    account_type: AccountType
    subscription_state: SubscriptionState
    can_manage: bool


class BillingRedirect(BaseModel):
    url: str
