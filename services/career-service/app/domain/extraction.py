"""Checks on model-extracted JD skills and requirements before they are used."""
from app.ai.errors import AIError

MAX_INFERRED_SKILLS = 8
STATED_PRIORITIES = ('required', 'preferred', 'conflicting')


def _skill_origin_error(skill, message, existing, extraction):
    if skill.origin == 'employer' and skill.priority == 'suggested':
        return AIError('invalid_output', True, reason='unexpected_origin', fields=('origin', 'priority'))
    if skill.origin == 'user_declaration' and (extraction or (
            skill not in existing and (not skill.evidence or skill.evidence not in message))):
        return AIError('invalid_output', True, reason='source_quote', fields=('evidence',))
    if skill.origin == 'generated_guidance' and (skill.evidence is not None or (
            not extraction and skill.priority != 'suggested')):
        return AIError('invalid_output', True, reason='unexpected_origin', fields=('origin',))
    return None


def validate_skills(skills, message='', existing=(), *, extraction=False, salvage=False):
    salvage = extraction and salvage
    keys = [(' '.join(skill.name.casefold().split()), ' '.join(skill.category.casefold().split())) for skill in skills]
    kept, seen, first_error = [], set(), None
    if len(set(keys)) != len(skills):
        first_error = AIError('invalid_output', True, reason='duplicate_skill', fields=('name',))
        if not salvage:
            raise first_error
    for skill, key in zip(skills, keys):
        if key in seen:
            continue
        error = _skill_origin_error(skill, message, existing, extraction)
        if error:
            if not salvage:
                raise error
            first_error = first_error or error
        elif not salvage or skill.origin != 'generated_guidance' or skill.context:
            kept.append(skill)
            seen.add(key)
    if first_error and not kept:
        raise first_error
    return kept


def validate_extraction(output, source_url):
    validate_skills(output.skills, extraction=True)
    output.job_url = source_url
    skills = []
    inferred_count = 0
    for skill in output.skills:
        if skill.origin == 'generated_guidance':
            if not skill.context or inferred_count >= MAX_INFERRED_SKILLS:
                continue
            inferred_count += 1
            skill.priority, skill.priority_evidence = 'suggested', None
        elif (skill.priority_origin == 'generated_guidance' and not skill.priority_evidence
              and skill.priority in ('required', 'preferred')):
            skill.priority = 'unspecified'
        skill.priority_origin = None
        skills.append(skill)
    for item in [*skills, *output.non_skill_requirements]:
        if item.origin == 'employer' and item.priority in STATED_PRIORITIES and item.priority_origin is None:
            item.priority_evidence = item.priority_evidence or item.evidence
            if not item.priority_evidence:
                item.priority = 'unspecified'
    if not any(skill.origin == 'employer' and skill.priority in STATED_PRIORITIES for skill in skills):
        for skill in skills:
            if skill.origin == 'employer' and skill.centrality == 'core' and skill.priority == 'unspecified':
                skill.priority, skill.priority_evidence, skill.priority_origin = 'required', None, 'generated_guidance'
    output.skills = skills
