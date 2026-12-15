from pydantic import BaseModel, ConfigDict, StrictBool


class PrivacySettingsWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    analytics_enabled: StrictBool


class PrivacySettings(BaseModel):
    analytics_enabled: bool
    analytics_chosen: bool
