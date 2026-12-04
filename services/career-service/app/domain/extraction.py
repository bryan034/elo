"""Checks on model-extracted JD skills and requirements before they are used."""
from app.ai.errors import AIError

MIN_IMPORTANT_SKILLS = 3


def validate_skills(skills, message='', existing=(), *, extraction=False):
    if len({(' '.join(s.name.casefold().split()),' '.join(s.category.casefold().split())) for s in skills}) != len(skills):
        raise AIError('invalid_output', True, reason='duplicate_skill', fields=('name',))
    for skill in skills:
        if skill.origin == 'employer' and skill.priority == 'suggested':
            raise AIError('invalid_output', True, reason='unexpected_origin', fields=('origin', 'priority'))
        if skill.origin == 'user_declaration' and (extraction or (
                skill not in existing and (not skill.evidence or skill.evidence not in message))):
            raise AIError('invalid_output', True, reason='source_quote', fields=('evidence',))
        allowed = ('suggested', 'required') if extraction else ('suggested',)
        if skill.origin == 'generated_guidance' and (skill.priority not in allowed or skill.evidence is not None):
            raise AIError('invalid_output', True, reason='unexpected_origin', fields=('origin',))


def validate_extraction(output, source_url):
    validate_skills(output.skills, extraction=True)
    output.job_url = source_url
    for skill in output.skills:
        judged = not skill.priority_evidence and (skill.priority_origin == 'generated_guidance' or skill.origin == 'generated_guidance' and skill.priority == 'required')
        skill.priority_origin = 'generated_guidance' if judged and skill.priority in ('required', 'preferred') else None
        if skill.priority_origin:
            skill.priority, skill.priority_evidence = 'required', None
    for item in [*output.skills,*output.non_skill_requirements]:
        if item.origin=='employer' and item.priority in ('required','preferred','conflicting') and item.priority_origin is None:
            item.priority_evidence=item.priority_evidence or item.evidence
            if not item.priority_evidence:item.priority='unspecified'
    missing = MIN_IMPORTANT_SKILLS - sum(skill.priority in ('required', 'preferred') for skill in output.skills)
    for skill in [skill for skill in output.skills if skill.priority in ('unspecified', 'suggested')][:max(missing, 0)]:
        skill.priority, skill.priority_evidence, skill.priority_origin = 'required', None, 'generated_guidance'
