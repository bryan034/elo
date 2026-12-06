from dataclasses import dataclass
from typing import Literal

from elo_shared.dev_reset import dev_reset_enabled
from elo_shared.plans import AccountType, account_type

SubscriptionState = Literal['none', 'active', 'incomplete', 'payment_required']


@dataclass(frozen=True)
class CheckoutAttempt:
    key: str
    started_at: int
    price_id: str
    return_url: str
    session_id: str | None = None


def dev_account_type_override(account: dict) -> AccountType | None:
    if dev_reset_enabled():
        override = account.get('dev_account_type_override')
        if override in ('free', 'premium'):
            return override
    return None


def effective_account_type(account: dict, livemode: bool | None) -> AccountType:
    override = dev_account_type_override(account)
    if override is not None:
        return override
    billing = account.get('billing', {})
    if billing.get('subscription_state') == 'active' and (livemode is None or billing.get('livemode') is livemode):
        return 'premium'
    return account_type(account)


MAX_PENDING_WEEK_CHECKOUTS = 20


@dataclass(frozen=True)
class PendingWeekCheckout:
    session_id: str
    price_id: str
    quantity: int


@dataclass(frozen=True)
class WeekCheckout:
    settled: bool
    quantity: int = 0


def week_token_balance(account: dict) -> int:
    tokens = account.get('week_tokens')
    return tokens.get('balance', 0) if isinstance(tokens, dict) else 0
