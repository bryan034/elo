from datetime import timezone
from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException
from app.api.v1.privacy import SIGNED_OUT, stores
from app.core.auth import current_owner
from app.core.security import now
from app.domain.legal import OUTDATED_DOCUMENTS, acceptance, acceptance_required, is_current
from app.schemas.legal import LegalAcceptanceView, LegalVersions

router = APIRouter(prefix="/api/v1/profile/legal", tags=["Legal acceptance"])


@router.post("/acceptance", response_model=LegalAcceptanceView,
             responses={401: {"description": SIGNED_OUT}, 409: {"description": OUTDATED_DOCUMENTS}})
def accept(data: LegalVersions, owner: Annotated[str, Depends(current_owner)], store=Depends(stores)):
    if not is_current(data.terms_version, data.privacy_version):
        raise HTTPException(409, OUTDATED_DOCUMENTS)
    accounts, _ = store
    accounts.update_one(
        {"owner": owner, "$or": [
            {"legal.terms_version": {"$ne": data.terms_version}},
            {"legal.privacy_version": {"$ne": data.privacy_version}},
        ]},
        {"$set": {"legal": acceptance(data.terms_version, data.privacy_version, now())}},
    )
    account = accounts.find_one({"owner": owner}, {"legal": 1})
    if not account:
        raise HTTPException(401, SIGNED_OUT)
    if acceptance_required(account):
        raise HTTPException(409, OUTDATED_DOCUMENTS)
    stored = account["legal"]
    return {**stored, "legal_acceptance_required": False,
            "accepted_at": stored["accepted_at"].replace(tzinfo=timezone.utc)}
