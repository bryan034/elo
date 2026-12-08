"""About the role digest: short cited bullets per card, condensed from the goal's requirements and duties."""
import re
from datetime import datetime
from typing import Annotated
from pydantic import BaseModel,ConfigDict,Field,StringConstraints
from app.schemas.opportunity import MAX_BOLD_SPANS


class Model(BaseModel):
    model_config=ConfigDict(extra='forbid')


BulletText=Annotated[str,StringConstraints(strip_whitespace=True,min_length=2,max_length=110)]
FORMAT=3
MAX_BULLETS=5
MAX_REFS=100
BOLD=re.compile(r'\*\*(?=\S)([^*\n]{1,40}?)(?<=\S)\*\*')


def markup_issue(text):
    """Bullets may bold one to three short key terms with **…**; any other asterisk or markdown is rejected."""
    spans=BOLD.findall(text)
    rest=BOLD.sub('',text)
    if '*' in rest or re.search(r'[`#<>]|\]\(',rest):return 'unsupported_markup'
    if len(spans)>MAX_BOLD_SPANS:return 'too_much_bold'
    if spans and len(rest.strip())<len(''.join(spans)):return 'bold_dominates'
    return None


class Bullet(Model):
    text:BulletText
    # Card item refs: req:<requirement_id> or resp:<index>.
    refs:list[str]=Field(min_length=1,max_length=MAX_REFS)


class CardDigest(Model):
    card_id:str=Field(max_length=60)
    bullets:list[Bullet]=Field(min_length=1,max_length=MAX_BULLETS)


class RoleSummary(Model):
    goal_id:str
    goal_version:int
    format:int=FORMAT
    generated_at:datetime
    cards:list[CardDigest]=Field(default_factory=list,max_length=2)


class SummaryCommand(Model):
    expected_version:int=Field(strict=True,ge=1)
    refresh:bool=False
