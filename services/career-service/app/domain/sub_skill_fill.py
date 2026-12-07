"""Sub-skill fill: which goal skills still need sub-skills, what the model sees, and how its answer joins the goal."""
import hashlib
import json
from datetime import timedelta
from app.ai.errors import AIError
from app.domain.competence import sub_skill_targets, target_for
from app.domain.goal_changes import SKILLS_PER_CHANGE, trimmed
from app.domain.sub_skills import distinct_additions, numbered, taken_keys
from app.schemas.analysis import SubSkill

MAX_FAILURES = 3
BACKOFF = (timedelta(minutes=1), timedelta(minutes=5))
EVIDENCE_CHARS = 300


def skill_key(skill):
    return skill.item_id or ' '.join(skill.name.casefold().split())


def attempt_key(skill):
    return hashlib.sha256(f'{skill_key(skill)}:{skill.version}'.encode()).hexdigest()[:24]


def retry_at(failures, at):
    return at + BACKOFF[min(failures, len(BACKOFF)) - 1]


def eligible(skill, attempts, at):
    """Whether the skill has no sub-skills and no settled or still backing-off attempt for its current version."""
    if skill.sub_skills:
        return False
    attempt = attempts.get(attempt_key(skill))
    if not attempt:
        return True
    return attempt['state'] == 'failed' and attempt['failures'] < MAX_FAILURES and attempt['retry_at'] <= at


def pending(goal, attempts, at):
    return [skill for skill in goal.skills if eligible(skill, attempts, at)]


def refs_of(goal):
    """Each goal skill's reference for the model: its position in the goal."""
    return {id(skill): str(index) for index, skill in enumerate(goal.skills)}


def _clipped(text):
    return (text or '')[:EVIDENCE_CHARS] or None


def model_context(goal, targets):
    """The model input as JSON, with each skill referred to by its reference and the role's duties for judging sub-skills."""
    refs = refs_of(goal)
    return json.dumps({
        'role': goal.role, 'company': goal.company, 'field': goal.field, 'location': goal.location,
        'seniority_level': goal.seniority_level, 'employment_type': goal.employment_type,
        'summary': _clipped(goal.summary),
        'responsibilities': [_clipped(duty) for duty in goal.responsibilities],
        'skills': [{'ref': refs[id(skill)], 'name': skill.name,
                    'sub_skills': [{'name': sub.name, 'importance': sub.importance} for sub in skill.sub_skills]} for skill in goal.skills],
        'fill': [{'ref': refs[id(skill)], 'name': skill.name, 'category': skill.category, 'priority': skill.priority,
                  'centrality': skill.centrality, 'evidence': _clipped(skill.evidence), 'context': _clipped(skill.context)}
                 for skill in targets]},
        separators=(',', ':'), ensure_ascii=False)


def target_refs(goal, targets):
    refs = refs_of(goal)
    return {refs[id(skill)] for skill in targets}


def validator(refs):
    def validate(output):
        given = [item.ref for item in output.skills]
        if len(given) != len(set(given)) or set(given) != refs:
            raise AIError('invalid_output', True, reason='provenance', fields=('skills', 'ref'))
    return validate


def proposals_by_attempt(goal, targets, output):
    """The model's sub-skills for each target, keyed by the target's attempt key."""
    refs = refs_of(goal)
    proposed = {item.ref: [sub.model_dump() for sub in item.sub_skills] for item in output.skills}
    return {attempt_key(skill): (skill_key(skill), skill.version, proposed.get(refs[id(skill)], [])) for skill in targets}


def with_sub_skills(goal, proposals, at):
    """`goal` with sub-skills written into the skills that still have none at the proposed version, or None when none was written.

    Each written skill gets a new version and its targets; the goal keeps its version and target, and sub-skills
    that repeat a name already used anywhere in the goal are dropped.
    """
    taken = taken_keys(goal.skills)
    skills, log = [], []
    for skill in goal.skills:
        proposal = next((p for p in proposals.values() if p[0] == skill_key(skill) and p[1] == skill.version), None)
        added = distinct_additions(proposal[2], taken) if proposal and not skill.sub_skills else []
        if not added:
            skills.append(skill)
            continue
        subs = [SubSkill(item_id=sub['item_id'], name=sub['name'], importance=sub['importance'])
                for sub in numbered([{'name': item['name'], 'importance': item['importance']} for item in added])]
        base = skill.model_copy(update={'sub_skills': subs})
        target = skill.competence_target or target_for(skill, None, goal)
        skills.append(base.model_copy(update={'sub_skills': sub_skill_targets(base, target), 'version': skill.version + 1}))
        log.append({'item_id': skill.item_id, 'name': skill.name, 'change': 'edited', 'fields': ['sub_skills'],
                    'from_version': skill.version, 'to_version': skill.version + 1})
    if not log:
        return None
    entry = {'version': goal.version, 'target_revision': goal.target_revision, 'at': at, 'kind': 'research', 'source': 'research',
             'fields': [], 'skills': log[:SKILLS_PER_CHANGE], 'skills_omitted': max(0, len(log) - SKILLS_PER_CHANGE)}
    data = {**goal.model_dump(mode='python'), 'skills': [skill.model_dump(mode='python') for skill in skills],
            'changes': trimmed([*(change.model_dump(mode='python') for change in goal.changes), entry])}
    data['_id'] = data.pop('id')
    return type(goal).model_validate(data)
