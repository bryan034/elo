"""Small provider contracts, independent of persistence/API document metadata."""
from elo_shared.skill_tree import MAX_SUB_SKILLS
from app.domain.sub_skills import settle
from app.schemas.analysis import EmploymentType, Contract, Text, Evidence, Proficiency, Centrality, Count, Priority, LearningItem, ExtractedSubSkill
from typing import Literal
from pydantic import Field
from app.schemas.jd import ChatText, JDExtraction, ReviewSkill

MAX_EDITED_SKILLS = 60


class ExtractedJobDate(Contract):
    kind: Literal['application_deadline', 'interview', 'job_start'] = Field(
        description='The explicitly stated kind of job-related date.')
    text: str = Field(min_length=1, max_length=120,
        description='The exact date wording from the source; do not normalize or infer missing parts.')
    evidence: str = Field(min_length=1, max_length=600,
        description='An exact source excerpt that contains text verbatim, including its date wording.')


SUB_SKILLS_DESCRIPTION = (
    "Concepts someone can explain or techniques they can demonstrate, covering what a practitioner uses to do "
    "this role's duties with the skill, including widely used ones the source does not name. Give each an "
    "importance of essential, important, or supporting. Give 2 to 8 for a broad skill and none for an atomic "
    "skill. List each concept only once across goal skills and sub-skills, including near-synonyms.")


CENTRALITY_DESCRIPTION = (
    "How central the skill is to the work the role is mainly hired to do, judged from the summary, duties and "
    "learning objectives rather than from where or how often the skill is listed: core if a main duty cannot be "
    "done without it, supporting if it serves a secondary duty or only part of the work, is background knowledge "
    "behind core skills or is a general qualification, peripheral if it is occasional, incidental or suggested "
    "only by the title, field or degree.")


REQUIRED_PROFICIENCY_DESCRIPTION = (
    "The level applicants must already have, set only from explicit level wording in a requirement that applies "
    "to this skill. Null when no requirement states a level; duties and learning objectives never set it.")


class ExtractedSkill(Contract):
    sub_skills: list[ExtractedSubSkill] = Field(default_factory=list,max_length=MAX_SUB_SKILLS,description=SUB_SKILLS_DESCRIPTION)
    learning_items: list[LearningItem] = Field(default_factory=list,max_length=12,description="Concrete things to learn, such as pytest unit tests, formed from this skill's sub-skills with essential ones first. Keep stated items grounded in exact source evidence. Mark inferred preparation as inferred with a reason; never invent employer criteria.")
    name: Text
    category: Text
    priority: Priority
    priority_evidence: Evidence | None = None
    priority_origin: Literal['employer', 'generated_guidance'] | None = Field(default=None,
        description='generated_guidance when you judged this skill important for the role because the source does not state its importance.')
    origin: Literal['employer', 'generated_guidance', 'user_declaration']
    group_id: Text | None = None
    group_operator: Literal['all', 'any'] = 'all'
    required_proficiency: Proficiency | None = Field(default=None, description=REQUIRED_PROFICIENCY_DESCRIPTION)
    required_experience_months: Count | None = None
    centrality: Centrality = Field(default='supporting', description=CENTRALITY_DESCRIPTION)
    context: Evidence | None = None
    evidence: Evidence | None = None


class ExtractedCondition(Contract):
    category: Literal['qualification', 'experience', 'eligibility', 'location', 'work_condition', 'other']
    description: Evidence
    priority: Priority
    priority_evidence: Evidence | None = None
    evidence: Evidence
    group_id: Text | None = None
    group_operator: Literal['all', 'any'] = 'all'
    origin: Literal['employer', 'generated_guidance', 'user_declaration'] = 'employer'
    minimum_months: Count | None = None
    maximum_months: Count | None = None
    completion_status: Literal['completed', 'in_progress', 'unspecified'] = 'unspecified'


class ExtractedJD(Contract):
    job_dates: list[ExtractedJobDate] = Field(default_factory=list, max_length=8)
    role: Text | None
    field: Text | None
    employment_type: EmploymentType = 'unknown'
    company: Text | None
    location: Text | None = None
    seniority_level: Text | None = None
    summary: Evidence | None = None
    responsibilities: list[Evidence] = Field(default_factory=list, max_length=20)
    non_skill_requirements: list[ExtractedCondition] = Field(default_factory=list, max_length=30)
    skills: list[ExtractedSkill] = Field(max_length=60)

    def to_domain(self):
        data = self.model_dump()
        settle(data['skills'])
        data['job_dates'] = [item.model_dump() for item in self.job_dates]
        for index, condition in enumerate(data['non_skill_requirements']):
            condition['requirement_id'] = f'condition-{index + 1}'
        return JDExtraction.model_validate(data)


class SkillEdits(Contract):
    keep: list[Text] = Field(max_length=60)
    add: list[ExtractedSkill] = Field(max_length=60)


def apply_edits(edits: SkillEdits, existing: list[ReviewSkill]):
    if len(edits.keep) + len(edits.add) > MAX_EDITED_SKILLS:
        raise ValueError('Too many proposed skills.')
    lookup = {str(index): skill for index, skill in enumerate(existing)}
    if len(set(edits.keep)) != len(edits.keep) or any(key not in lookup for key in edits.keep):
        raise ValueError('Invalid retained skill reference.')
    if any(skill.priority_origin or skill.origin == 'generated_guidance' and skill.priority != 'suggested' for skill in edits.add):
        raise ValueError('Chat guidance can only suggest skills.')
    if any(skill.origin == 'employer' for skill in edits.add):
        raise ValueError('New chat skills cannot become employer facts.')
    proposed = settle([*(lookup[key].model_dump() for key in edits.keep), *(skill.model_dump() for skill in edits.add)])
    return [ReviewSkill.model_validate(skill) for skill in proposed]


class WorkspaceAnswer(Contract):
    reply: ChatText
    edits: SkillEdits | None = None
