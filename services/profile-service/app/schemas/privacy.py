from pydantic import BaseModel, ConfigDict, StrictBool, model_validator
from pydantic.json_schema import SkipJsonSchema


class PrivacySettingsWrite(BaseModel):
    model_config = ConfigDict(extra="forbid", json_schema_extra={"minProperties": 1})
    analytics_enabled: StrictBool | SkipJsonSchema[None] = None
    marketing_emails: StrictBool | SkipJsonSchema[None] = None

    @model_validator(mode="after")
    def chosen_values(self):
        values = [getattr(self, name) for name in self.model_fields_set]
        if not values or None in values:
            raise ValueError("Choose at least one privacy setting.")
        return self


class PrivacySettings(BaseModel):
    analytics_enabled: bool
    analytics_chosen: bool
    marketing_emails: bool
