"""Provider contract for the background sub-skill pass over goal skills that have none."""
from pydantic import Field
from elo_shared.skill_tree import MAX_SUB_SKILLS
from app.ai.jd_contracts import SUB_SKILLS_DESCRIPTION
from app.schemas.analysis import Contract, ExtractedSubSkill, Text

MAX_FILL_SKILLS = 60


class FilledSkill(Contract):
    ref: Text
    sub_skills: list[ExtractedSubSkill] = Field(default_factory=list, max_length=MAX_SUB_SKILLS, description=SUB_SKILLS_DESCRIPTION)


class SubSkillFill(Contract):
    skills: list[FilledSkill] = Field(max_length=MAX_FILL_SKILLS)
