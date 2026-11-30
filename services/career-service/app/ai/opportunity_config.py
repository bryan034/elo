"""Bounded public research configuration."""
import os
from pydantic import BaseModel,ConfigDict,Field

class OpportunitySettings(BaseModel):
    model_config=ConfigDict(extra='forbid',frozen=True)
    enabled:bool=True
    timeout_seconds:float=Field(default=60,ge=1,le=120)
    retries:int=Field(default=1,ge=0,le=2)
    freshness_hours:int=Field(default=168,ge=1,le=720)
    incomplete_hours:int=Field(default=1,ge=1,le=24)
    run_seconds:int=Field(default=300,ge=60,le=600)
    @classmethod
    def from_env(cls):
        values={key:os.environ['OPPORTUNITY_'+key.upper()] for key in cls.model_fields if 'OPPORTUNITY_'+key.upper() in os.environ}
        try:return cls(**values)
        except ValueError:raise ValueError('Invalid Opportunity Intelligence settings. Check OPPORTUNITY_* server configuration.') from None
