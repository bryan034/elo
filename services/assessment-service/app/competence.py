import math
from elo_shared.competence_scale import (MAX_LEVEL,MENTION_CEILING,MODERATE_LEVEL,PRACTICAL_USE_LEVEL,UNEXPLAINED_CEILING,clamp_level,next_step)

RUBRIC_VERSION='evidence-role-v6'
NOT_PERSONAL=frozenset({'team','observed','denied'})
_SELF_REPORTED={'self_rating','replication_confidence'}


def role_level(requirement):
    target=requirement.get('competence_target') or {}
    if isinstance(target.get('level'),int) and 1<=target['level']<=10:
        return target['level']
    return 7 if requirement.get('required_proficiency')=='advanced' else MODERATE_LEVEL


def cv_level(records):
    """The level the CV review already gave this skill on the same scale, across its personal sources."""
    levels=[r['cv_level'] for r in records if isinstance(r.get('cv_level'),(int,float)) and r.get('attribution') not in NOT_PERSONAL]
    return max(levels) if levels else None


def source_ceiling(record):
    if record.get('attribution') in NOT_PERSONAL or record.get('unscoped_item'): return None
    used=record.get('source_kind') in {'project','experience'}
    facts=record.get('review_facts',[])
    if any(f['status']=='conflicting' and f['field'] in {'personal_contribution','skill_use','outcome'} for f in facts):
        return MENTION_CEILING if used else None
    if record.get('kind')=='user_declaration' or any(f['status']=='supported' and f['field'] not in _SELF_REPORTED for f in facts):
        return MAX_LEVEL
    return UNEXPLAINED_CEILING if used else MENTION_CEILING


def usable_records(records):
    return [record for record in records if source_ceiling(record) is not None]


def evidence_level(records,proposed=None):
    usable=usable_records(records)
    if not usable: return None
    reviewed=cv_level([r for r in usable if r.get('reviewed') is True])
    if reviewed is not None and (proposed is None or not any(r.get('kind')=='user_declaration' for r in usable)):
        return reviewed
    return clamp_level(PRACTICAL_USE_LEVEL if proposed is None else proposed,max(source_ceiling(r) for r in usable))


def level_kept(level,proposed):
    return proposed is not None and level==clamp_level(proposed)


def level_change(level,proposed,records):
    if level==cv_level([r for r in usable_records(records) if r.get('reviewed') is True]):
        return f'Your CV review rated this skill {level:g}/10, so Pip kept that level.'
    if proposed is None:
        return f'Pip set level {level:g}/10 from how you used this skill.'
    return f'Pip set level {level:g}/10, the most this evidence supports.'


def next_message(level,message,proposed):
    if proposed is None: message=None
    return (next_step(level,message,proposed) or {}).get('message')


def goal_score(have,need):
    return min(10,math.floor(round(100*have/need,6))/10)
