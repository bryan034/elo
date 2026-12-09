from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request

from app.core.auth import current_account
from app.repositories.billing import WeekTokenRepository
from app.schemas.billing import WeekTokenReceipt, WeekTokenSpend

router = APIRouter(prefix='/internal/v1/profile/week-tokens', tags=['Internal week tokens'])


@router.post('/spend', response_model=WeekTokenReceipt, responses={
    401: {'description': 'A verified account session is required.'},
    409: {'description': 'There are no more weeks to add to this roadmap.'},
    503: {'description': 'Account storage is unavailable.'},
})
def spend_week_token(request: Request, spend: WeekTokenSpend, account: Annotated[dict, Depends(current_account)]):
    balance = WeekTokenRepository(request.app.state.accounts.accounts).spend(account['id'], spend.key)
    if balance is None:
        raise HTTPException(409, 'There are no more weeks to add to this roadmap.')
    return WeekTokenReceipt(spent=True, week_tokens=balance)
