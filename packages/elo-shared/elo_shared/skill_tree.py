"""Sub-skill weights, targets and level roll-ups for a goal skill broken into sub-skills.

A sub-skill's importance decides its share of its skill: essential 3, important 2, supporting 1
points, divided by the points of all the skill's sub-skills. A skill's share of its display
group comes from how central it is to the role the same way: core 3, supporting 2, peripheral 1.
A job skill whose goal snapshot has no points uses its goal priority instead: required 3,
preferred 2, otherwise 1. An unrated sub-skill counts as level 0.
"""
from elo_shared.competence_scale import MIN_LEVEL, MAX_LEVEL

IMPORTANCE = ('essential', 'important', 'supporting')
IMPORTANCE_POINTS = {'essential': 3, 'important': 2, 'supporting': 1}
TIER_POINTS = {'core': 3, 'supporting': 2, 'peripheral': 1}
DEFAULT_TIER = 'supporting'
PRIORITY_POINTS = {'required': 3, 'preferred': 2}
DEFAULT_PRIORITY_POINTS = 1
TARGET_OFFSET = {'essential': 0, 'important': 1, 'supporting': 2}
BASIC_FLOOR = 3
MAX_SUB_SKILLS = 8


def importance_points(importance):
    return IMPORTANCE_POINTS[importance]


def tier_points(tier):
    return TIER_POINTS[tier or DEFAULT_TIER]


def priority_points(priority):
    return PRIORITY_POINTS.get(priority, DEFAULT_PRIORITY_POINTS)


def weights(importances):
    """Each importance's share of the total, in order, rounded to four places."""
    points = [importance_points(importance) for importance in importances]
    total = sum(points)
    return [round(point / total, 4) for point in points] if total else []


def sub_skill_target(skill_target, importance):
    """A whole-number target for a sub-skill, below its skill's target by its importance offset but never below basic understanding (3) or the skill's own target if lower."""
    floor = min(skill_target, BASIC_FLOOR)
    return int(max(MIN_LEVEL, min(MAX_LEVEL, max(floor, skill_target - TARGET_OFFSET[importance]))))


def _weighted(sub_skills, value):
    total = sum(importance_points(sub['importance']) for sub in sub_skills)
    if not total:
        return None
    return sum(importance_points(sub['importance']) * value(sub) for sub in sub_skills) / total


def rolled_level(sub_skills):
    """The importance-weighted level of the sub-skills, unrated ones counting 0; None when none is rated."""
    if not any(sub.get('level') is not None for sub in sub_skills):
        return None
    return round(_weighted(sub_skills, lambda sub: sub.get('level') or 0), 2)


def rolled_target(sub_skills):
    """The importance-weighted target of the sub-skills; None without sub-skills or targets."""
    if not sub_skills or any(sub.get('target') is None for sub in sub_skills):
        return None
    return round(_weighted(sub_skills, lambda sub: sub['target']), 2)


def gap_priority(sub_skill, weight):
    """How much closing this sub-skill's gap moves its skill: weight times the missing levels."""
    target = sub_skill.get('target')
    if target is None:
        return 0.0
    return round(weight * max(0.0, target - (sub_skill.get('level') or 0)), 4)
