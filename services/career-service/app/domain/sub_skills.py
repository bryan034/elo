"""Sub-skills of a goal skill: the Career agent names and ranks them, elo gives them identities and drops repeats."""
from elo_shared.skill_tree import MAX_SUB_SKILLS
from app.schemas.analysis import sub_skill_keys


def numbered(sub_skills):
    """The sub-skills with their item ids kept where given and unique, otherwise numbered sub-1, sub-2, and so on."""
    reserved = {sub['item_id'] for sub in sub_skills if sub.get('item_id')}
    used, number, result = set(), 0, []
    for sub in sub_skills:
        item_id = sub.get('item_id')
        if not item_id or item_id in used:
            number += 1
            while f'sub-{number}' in reserved or f'sub-{number}' in used:
                number += 1
            item_id = f'sub-{number}'
        used.add(item_id)
        result.append({**sub, 'item_id': item_id})
    return result


def settle(skills):
    """Give every goal skill dict distinct, numbered sub-skills.

    A sub-skill whose normalised name or canonical skill repeats an earlier sub-skill, or names a goal
    skill itself, is dropped, so the first one stays. Each skill keeps at most MAX_SUB_SKILLS.
    """
    taken = set().union(*(sub_skill_keys(skill['name']) for skill in skills)) if skills else set()
    for skill in skills:
        kept = []
        for sub in skill.get('sub_skills') or []:
            keys = sub_skill_keys(sub['name'])
            if keys & taken:
                continue
            taken |= keys
            kept.append({'item_id': sub.get('item_id'), 'name': sub['name'], 'importance': sub['importance'],
                         'competence_target': sub.get('competence_target')})
        skill['sub_skills'] = numbered(kept[:MAX_SUB_SKILLS])
    return skills


def kept_sub_skills(previous, name):
    """The stored skill's sub-skills while its name is unchanged; a renamed skill gets new ones from the next model pass."""
    return list(previous.get('sub_skills') or []) if previous and previous.get('name') == name else []


def taken_keys(skills):
    """Every identity already used by a goal skill's name or by any of its sub-skills."""
    taken = set()
    for skill in skills:
        taken |= sub_skill_keys(skill.name)
        for sub in skill.sub_skills:
            taken |= sub_skill_keys(sub.name)
    return taken


def distinct_additions(proposed, taken):
    """The proposed sub-skills whose identity is not in `taken`, first of any repeat and at most MAX_SUB_SKILLS; `taken` grows with them."""
    kept = []
    for sub in proposed:
        keys = sub_skill_keys(sub['name'])
        if keys & taken:
            continue
        taken |= keys
        kept.append(sub)
    return kept[:MAX_SUB_SKILLS]
