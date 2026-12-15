from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException, Request
from app.core.auth import current_owner
from app.domain.privacy import present_privacy
from app.schemas.privacy import PrivacySettings, PrivacySettingsWrite

router = APIRouter(prefix="/api/v1/profile/privacy", tags=["Privacy settings"])
SIGNED_OUT = "You’ve been signed out. Sign in again to continue."


def stores(request: Request):
    capabilities = getattr(request.app.state, "capabilities", None)
    if capabilities is None or request.app.state.repository is None:
        raise HTTPException(503, "We couldn’t reach your saved work just now. Nothing was lost — try again in a moment.")
    return capabilities.accounts, request.app.state.repository


def settings(owner: str, accounts, profiles):
    account = accounts.find_one({"owner": owner})
    if not account:
        raise HTTPException(401, SIGNED_OUT)
    return present_privacy(account, profiles.current(owner))


@router.get("", response_model=PrivacySettings, responses={401: {"description": SIGNED_OUT}})
def read(owner: Annotated[str, Depends(current_owner)], store=Depends(stores)):
    return settings(owner, *store)


@router.put("", response_model=PrivacySettings, responses={401: {"description": SIGNED_OUT}})
def save(data: PrivacySettingsWrite, owner: Annotated[str, Depends(current_owner)], store=Depends(stores)):
    accounts, profiles = store
    if not accounts.update_one({"owner": owner}, {"$set": {"analytics_enabled": data.analytics_enabled}}).matched_count:
        raise HTTPException(401, SIGNED_OUT)
    return settings(owner, accounts, profiles)
