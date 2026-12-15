from datetime import timezone
from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException
from app.api.v1.privacy import SIGNED_OUT, stores
from app.core.auth import current_owner
from app.core.security import now
from app.domain.legal import acceptance, acceptance_required, is_current
from app.schemas.legal import LegalAcceptanceView, LegalVersions

router = APIRouter(prefix="/api/v1/profile/legal", tags=["Legal acceptance"])
OUTDATED = "These documents changed. Reload to read the latest versions."


@router.post("/acceptance", response_model=LegalAcceptanceView,
             responses={401: {"description": SIGNED_OUT}, 409: {"description": OUTDATED}})
def accept(data: LegalVersions, owner: Annotated[str, Depends(current_owner)], store=Depends(stores)):
    if not is_current(data.terms_version, data.privacy_version):
        raise HTTPException(409, OUTDATED)
    accounts, _ = store
    account = accounts.find_one({"owner": owner})
    if not account:
        raise HTTPException(401, SIGNED_OUT)
    stored = account.get("legal")
    if acceptance_required(account):
        stored = acceptance(data.terms_version, data.privacy_version, now())
        accounts.update_one({"owner": owner}, {"$set": {"legal": stored}})
    return {**stored, "legal_acceptance_required": False,
            "accepted_at": stored["accepted_at"].replace(tzinfo=timezone.utc)}
