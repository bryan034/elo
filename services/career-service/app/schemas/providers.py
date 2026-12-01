"""Public provider names."""
from typing import Annotated, Literal
from pydantic import BeforeValidator


def public_provider(value):
    return value if isinstance(value,str) and value in ('compatible','openrouter') else None


ResearchProvider = Annotated[Literal['compatible','openrouter'] | None, BeforeValidator(public_provider)]
