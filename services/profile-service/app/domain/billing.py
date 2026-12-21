from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Literal
from zoneinfo import ZoneInfo

from app.core.security import now
from elo_shared.dev_reset import dev_reset_enabled
from elo_shared.plans import AccountType, account_type, singapore_month

WelcomeVersion = Literal['uat', 'thanks']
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


def trial_active(account: dict, at: datetime) -> bool:
    through = account.get('premium_trial_through')
    return bool(through and date.fromisoformat(through) >= singapore_date(at))


def effective_account_type(account: dict, livemode: bool | None, at: datetime | None = None) -> AccountType:
    override = dev_account_type_override(account)
    if override is not None:
        return override
    if account.get('domain_premium') or trial_active(account, at or now()):
        return 'premium'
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


def monthly_grant_due(account: dict, livemode: bool | None, at: datetime) -> bool:
    month = singapore_month(at)
    created = account.get('created_at')
    tokens = account.get('week_tokens')
    granted = tokens.get('monthly_grant', '') if isinstance(tokens, dict) else ''
    return (granted < month and created is not None and singapore_month(created.replace(tzinfo=timezone.utc)) < month
            and effective_account_type(account, livemode, at) == 'free')


def singapore_date(at: datetime) -> date:
    return at.astimezone(ZoneInfo('Asia/Singapore')).date()


def premium_acc_access(account: dict) -> date | None:
    value = account.get('premium_acc_access')
    return date.fromisoformat(value) if value else None


MAX_WEEK_START_LEAD_DAYS = 31


def extended_access(current: date | None, earliest: date) -> date:
    return max(current or earliest, earliest) + timedelta(days=7)
