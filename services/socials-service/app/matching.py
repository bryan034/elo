import re

from app.schemas import CAREER_ROLE_LIMIT, SKILLS, ExpertMatch, Recommendation, Suggestions

SENIORITY = re.compile(r'^(?:(?:junior|jr\.?|senior|sr\.?|lead|staff|principal|entry[- ]level) )+')


def normalize(value):
    return ' '.join(value.casefold().split()) if isinstance(value, str) else ''


def base_role(value):
    return SENIORITY.sub('', normalize(value))


def goal_text(value):
    if isinstance(value, str) and 0 < len(value.strip()) <= CAREER_ROLE_LIMIT:
        return value.strip()
    return None


def match_experts(experts, counts, goal):
    role = goal_text(goal.get('role')) if goal else None
    company = goal_text(goal.get('company')) if goal else None
    if not role:
        return Suggestions(goal_role=None, goal_company=company, goal_available=goal is not None,
                           recommendations=[], recommendation=None)

    field = normalize(goal.get('field'))
    target = base_role(role)
    skills = goal.get('skills')
    wanted = set()
    if isinstance(skills, list):
        for item in skills:
            skill_id = item.get('canonical_skill_id') if isinstance(item, dict) else None
            if isinstance(skill_id, str) and skill_id in SKILLS:
                wanted.add(skill_id)

    matches = []
    for expert in experts:
        role_match = target in {base_role(value) for value in (expert['role'], *expert.get('aliases', []))}
        field_match = bool(field) and field == normalize(expert['field'])
        shared = sorted(wanted.intersection(expert.get('skill_ids', [])))
        if shared or role_match or field_match:
            matches.append(ExpertMatch(expert_id=expert['_id'], role_match=role_match, field_match=field_match,
                                       matched_skills=[SKILLS[key] for key in shared]))

    def rank(item):
        return (item.role_match, len(item.matched_skills), item.field_match,
                bool(counts.get(item.expert_id)), item.expert_id)

    available = max((item for item in matches if counts.get(item.expert_id)), default=None,
                    key=lambda item: (len(item.matched_skills), item.role_match, item.field_match, item.expert_id))
    recommendation = Recommendation(expert_id=available.expert_id, role=role,
                                    matched_skills=available.matched_skills) if available else None
    return Suggestions(goal_role=role, goal_company=company, goal_available=True, recommendation=recommendation,
                       recommendations=sorted(matches, key=rank, reverse=True)[:3])
