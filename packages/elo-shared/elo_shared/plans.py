from collections.abc import Mapping
from datetime import datetime, timezone
from typing import Literal
from zoneinfo import ZoneInfo

AccountType = Literal['free', 'premium']
PREMIUM_REQUIRED = 'premium_required'
FREE_ROADMAP_DETAIL_WEEKS = 2


def account_type(account: Mapping[str, object]) -> AccountType:
    return 'premium' if account.get('account_type') == 'premium' else 'free'


def singapore_month(at: datetime) -> str:
    return at.astimezone(ZoneInfo('Asia/Singapore')).strftime('%Y-%m')


def singapore_month_start(month: str) -> datetime:
    local = datetime.strptime(month, '%Y-%m').replace(tzinfo=ZoneInfo('Asia/Singapore'))
    return local.astimezone(timezone.utc)
