from datetime import datetime
from pydantic import BaseModel, ConfigDict, StrictBool


class LegalVersions(BaseModel):
    model_config = ConfigDict(extra="forbid")
    terms_version: str
    privacy_version: str


class SignupConsent(LegalVersions):
    marketing_emails: StrictBool


class LegalAcceptanceView(BaseModel):
    legal_acceptance_required: bool
    terms_version: str
    privacy_version: str
    accepted_at: datetime
