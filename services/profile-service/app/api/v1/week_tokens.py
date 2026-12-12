from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request

from app.core.auth import current_account
from app.core.security import now
from app.domain.billing import MAX_WEEK_START_LEAD_DAYS, premium_acc_access, singapore_date, week_token_balance
from app.repositories.billing import WeekTokenRepository
from app.schemas.billing import WeekTokenReceipt, WeekTokenSpend

router = APIRouter(prefix='/internal/v1/profile/week-tokens', tags=['Internal week tokens'])


@router.post('/spend', response_model=WeekTokenReceipt, responses={
    401: {'description': 'A verified account session is required.'},
    409: {'description': 'There are no more weeks to add to this roadmap.'},
    503: {'description': 'Account storage is unavailable.'},
})
def spend_week_token(request: Request, spend: WeekTokenSpend, account: Annotated[dict, Depends(current_account)]):
    if spend.starts_on and spend.starts_on > singapore_date(now()) + timedelta(days=MAX_WEEK_START_LEAD_DAYS):
        raise HTTPException(422, 'A week token can pay for a window starting at most 31 days ahead.')
    spent = WeekTokenRepository(request.app.state.accounts.accounts).spend(account['id'], spend.key, spend.starts_on)
    if spent is None:
        raise HTTPException(409, 'There are no more weeks to add to this roadmap.')
    return WeekTokenReceipt(spent=True, week_tokens=week_token_balance(spent),
                            premium_acc_access=premium_acc_access(spent) or singapore_date(now()))
