"""The single goal's change rules: what counts as a new target, per-skill versions and the change log.

Every write to an account's goal passes through `revise`, which compares the stored goal with the
new content, bumps `version` (and `target_revision` for a new target), gives each skill its own
version and appends one change-log entry.
"""
import json
from pydantic import ValidationError
from app.schemas.analysis import SkillExpectation

TARGET_FIELDS = ('role', 'company', 'field', 'seniority_level', 'employment_type', 'target_type')
NEW_TARGET_SOURCES = ('jd', 'direction')
SKILL_DERIVED = {'version', 'competence_target', 'importance_points', 'expectation', 'item_id', 'skill_registry_version', 'skill_id', 'correction'}
GOAL_UNTRACKED = {'id', 'user_id', 'version', 'target_revision', 'changes', 'created_at', 'updated_at', 'skills',
                  'schema_version', 'skill_mapping_version', 'generation', 'generation_version', 'readiness',
                  'source_review_id', 'source_review_version', 'exploration_draft_version'}
AGENT_SKILL_FIELDS = {'version', 'expectation', 'sub_skills'}
CHANGE_LOG_LIMIT = 200
CHANGE_LOG_BYTES = 192 * 1024
SKILLS_PER_CHANGE = 60


def _key(value):
    return ' '.join(str(value or '').casefold().split())


def _skill_body(skill):
    body = skill.model_dump(mode='json', exclude=SKILL_DERIVED)
    body['sub_skills'] = [{k: v for k, v in sub.items() if k not in ('competence_target', 'weight')} for sub in body['sub_skills']]
    return body


def _continued_sub_skills(skill, old):
    """The skill's sub-skills with the ids of stored sub-skills of the same name; new ones get ids no stored one used."""
    stored = {_key(sub.name): sub.item_id for sub in old.sub_skills}
    used = {stored[_key(sub.name)] for sub in skill.sub_skills if _key(sub.name) in stored}
    reserved = used | set(stored.values())
    number, result = 0, []
    for sub in skill.sub_skills:
        item_id = stored.get(_key(sub.name))
        if item_id is None:
            number += 1
            while f'sub-{number}' in reserved:
                number += 1
            item_id = f'sub-{number}'
            reserved.add(item_id)
        result.append(sub.model_copy(update={'item_id': item_id}))
    return result


def _match(skill, previous):
    """The stored skill this one continues: same item id, else same canonical skill, else same name."""
    for test in (lambda old: skill.item_id and old.item_id == skill.item_id,
                 lambda old: skill.canonical_skill_id and old.canonical_skill_id == skill.canonical_skill_id,
                 lambda old: _key(old.name) == _key(skill.name)):
        found = next((old for old in previous if test(old)), None)
        if found:
            return found
    return None


def is_new_target(previous, goal, source):
    if previous is None or source in NEW_TARGET_SOURCES:
        return True
    if any(_key(getattr(previous, f)) != _key(getattr(goal, f)) for f in TARGET_FIELDS):
        return True
    before, after = previous.discovery, goal.discovery
    return bool(after and before and _key(after.selected_area) != _key(before.selected_area))


def skill_changes(previous, skills, *, keep_expectations=True):
    """Each skill with its version, and the skills added, edited or removed against `previous`.

    Expectations are written only by research: a continued skill keeps its stored one when
    `keep_expectations`, and every other skill has none.
    """
    remaining = list(previous)
    versioned, changes = [], []
    for skill in skills:
        old = _match(skill, remaining)
        if old is None:
            versioned.append(skill.model_copy(update={'version': 1, 'expectation': None}))
            changes.append({'item_id': skill.item_id, 'name': skill.name, 'change': 'added', 'to_version': 1})
            continue
        remaining.remove(old)
        if keep_expectations and old.item_id:
            skill = skill.model_copy(update={'item_id': old.item_id})
        if _key(old.name) == _key(skill.name):
            skill = skill.model_copy(update={'sub_skills': _continued_sub_skills(skill, old)})
        expectation = old.expectation if keep_expectations and _key(old.name) == _key(skill.name) else None
        before, after = _skill_body(old), _skill_body(skill)
        fields = sorted(k for k in after if before.get(k) != after[k])
        if not fields:
            versioned.append(skill.model_copy(update={'version': old.version, 'expectation': expectation}))
            continue
        versioned.append(skill.model_copy(update={'version': old.version + 1, 'expectation': expectation}))
        changes.append({'item_id': skill.item_id, 'name': skill.name, 'change': 'edited', 'fields': fields[:30],
                        'from_version': old.version, 'to_version': old.version + 1})
    changes += [{'item_id': old.item_id, 'name': old.name, 'change': 'removed', 'from_version': old.version} for old in remaining]
    return versioned, changes


def goal_fields(previous, goal):
    if previous is None:
        return []
    before = previous.model_dump(mode='json', by_alias=False, exclude=GOAL_UNTRACKED)
    after = goal.model_dump(mode='json', by_alias=False, exclude=GOAL_UNTRACKED)
    return sorted(k for k in after if before.get(k) != after[k])[:40]


def trimmed(changes):
    """The newest change-log entries that fit the goal document."""
    changes = changes[-CHANGE_LOG_LIMIT:]
    while len(changes) > 1 and len(json.dumps(changes, default=str).encode()) > CHANGE_LOG_BYTES:
        changes = changes[1:]
    return changes


def revise(previous, goal, source, at, *, kind=None, force=False):
    """`goal` continued from `previous` (None for the account's first goal), or None when nothing changed.

    Returns the goal to store and whether this change sets a new target.
    """
    new_target = kind == 'new_target' if kind else is_new_target(previous, goal, source)
    skills, skill_log = skill_changes(previous.skills if previous else [], goal.skills, keep_expectations=not new_target)
    fields = goal_fields(previous, goal)
    if previous is not None and not new_target and not fields and not skill_log and not force:
        return None, False
    version = previous.version + 1 if previous else goal.version
    revision = (previous.target_revision + (1 if new_target else 0)) if previous else 1
    entry = {'version': version, 'target_revision': revision, 'at': at,
             'kind': kind or ('new_target' if new_target else 'refinement'), 'source': source, 'fields': fields,
             'skills': skill_log[:SKILLS_PER_CHANGE], 'skills_omitted': max(0, len(skill_log) - SKILLS_PER_CHANGE)}
    history = [c.model_dump(mode='python') for c in previous.changes] if previous else []
    values = {'version': version, 'target_revision': revision, 'skills': skills, 'updated_at': at,
              'changes': trimmed([*history, entry])}
    if previous is not None:
        values.update(id=previous.id, created_at=previous.created_at)
    data = {**goal.model_dump(mode='python'), **values}
    data['_id'] = data.pop('id')
    return type(goal).model_validate(data), new_target


def _expectation_body(value):
    return {'depth': value['depth'], 'examples': value['examples']} if value else None


def with_research(goal, expectations, at):
    """`goal` with research-written expectations, matched to its skills by name, or None when none changed.

    Only the skills whose expectation changed get a new version; the goal keeps its version and target.
    """
    by_name = {_key(name): value for name, value in expectations.items()}
    skills, log = [], []
    for skill in goal.skills:
        try:
            value = SkillExpectation.model_validate(by_name[_key(skill.name)])
        except (KeyError, ValidationError):
            skills.append(skill)
            continue
        old = skill.expectation.model_dump(mode='json') if skill.expectation else None
        if _expectation_body(old) == _expectation_body(value.model_dump(mode='json')):
            skills.append(skill)
            continue
        skills.append(skill.model_copy(update={'expectation': value, 'version': skill.version + 1}))
        log.append({'item_id': skill.item_id, 'name': skill.name, 'change': 'edited', 'fields': ['expectation'],
                    'from_version': skill.version, 'to_version': skill.version + 1})
    if not log:
        return None
    entry = {'version': goal.version, 'target_revision': goal.target_revision, 'at': at, 'kind': 'research', 'source': 'research',
             'fields': [], 'skills': log[:SKILLS_PER_CHANGE], 'skills_omitted': max(0, len(log) - SKILLS_PER_CHANGE)}
    data = {**goal.model_dump(mode='python'), 'skills': [s.model_dump(mode='python') for s in skills],
            'changes': trimmed([*(c.model_dump(mode='python') for c in goal.changes), entry])}
    data['_id'] = data.pop('id')
    return type(goal).model_validate(data)


def same_target(goal, version):
    """Whether goal `version` had the same target as the stored goal: only refinements happened since."""
    if goal.version == version:
        return True
    if version > goal.version:
        return False
    later = [c for c in goal.changes if c.version > version]
    covered = {c.version for c in later} >= set(range(version + 1, goal.version + 1))
    return covered and all(c.kind != 'new_target' for c in later)


def confirmable(goal):
    """The goal content a user confirms; fields the agent writes later (expectations, sub-skills) and the change log never change it."""
    return goal.model_dump(mode='json', by_alias=True, exclude={'changes': True, 'skills': {'__all__': AGENT_SKILL_FIELDS}})
