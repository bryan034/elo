from threading import Lock
from elo_shared.competence_scale import MIN_LEVEL, next_step, practised_level
from elo_shared.runtime import MemoryStore, Problem, digest, stamp
from elo_shared.skills import normalize
from pymongo.errors import DuplicateKeyError
from app.competence import cv_level, evidence_level, goal_score, role_level, usable_records
from app.skills import current_goal_scores, profile_skills, weighted_skill_level


def skill_key(skill):
    return skill.get('canonical_skill_id') or normalize(skill['name'])


def practice_digest(skills):
    return digest(sorted(skills, key=skill_key)) if skills else None


class SkillPractice:
    def __init__(self, database):
        self.collection = database['skill_practice'] if database is not None else None

    def _rows(self):
        if self.collection is None:
            raise Problem('Service storage is not configured.', 503, 'storage')
        return self.collection

    def _swap(self, owner, expected, row):
        try:
            done = self._rows().update_one({'_id': owner, 'digest': expected}, {'$set': row}, upsert=expected is None)
        except DuplicateKeyError:
            return False
        return bool(done.matched_count or done.upserted_id)

    def read(self, owner):
        return self._rows().find_one({'_id': owner}) or {'digest': None, 'skills': []}

    def replace(self, owner, expected, skills):
        value = practice_digest(skills)
        if self.read(owner)['digest'] == value:
            return value
        row = {'owner': owner, 'digest': value, 'skills': skills, 'updated_at': stamp()}
        if self._swap(owner, expected, row):
            return value
        if self.read(owner)['digest'] == value:
            return value
        raise Problem('Your practice points changed. Read them again before saving.', 409, 'practice_changed')


class MemoryPractice(SkillPractice):
    def __init__(self):
        super().__init__(None)
        self.rows = {}
        self.lock = Lock()

    def _swap(self, owner, expected, row):
        with self.lock:
            if self.read(owner)['digest'] != expected:
                return False
            self.rows[owner] = row
            return True

    def read(self, owner):
        return self.rows.get(owner, {'digest': None, 'skills': []})


def practice_store(store):
    return MemoryPractice() if isinstance(store, MemoryStore) else SkillPractice(getattr(store, 'database', None))


def earned(practice):
    return {skill_key(skill): skill['points'] for skill in practice['skills']}


def _level(assessed, points, message=None, judged_level=None):
    rated = assessed if assessed is not None and assessed >= MIN_LEVEL else None
    level = practised_level(rated, points) if points else assessed
    step = next_step(level, message, judged_level) if points or rated is not None else None
    return {'level': level, 'assessed_level': assessed, 'practice_points': points, 'next_step': step}


def _skill_level(skill, points):
    assessed = skill.get('competence_score')
    return _level(assessed, points.get(skill_key(skill), 0), skill.get('next_step_message'), assessed)


def _outcome_level(outcome, skills, points):
    key, linked = skill_key(outcome), {skill_key(skill) for skill in outcome.get('profile_skills') or []}
    source = max((skill for skill in skills if skill_key(skill) in linked),
                 key=lambda skill: (skill_key(skill) == key, skill.get('competence_score') or 0), default={})
    if 'direct_skill_score' in outcome:
        rated = [skill for skill in outcome['profile_skills'] if skill['competence_score'] is not None]
        practised = [{**skill, 'competence_score': _skill_level(skill, points)['level']} for skill in rated]
        assessed = outcome['demonstrated_score']
        level = weighted_skill_level(outcome, practised)
        direct_points = points.get(key, 0) if not any(skill_key(skill) == key for skill in rated) else 0
        if direct_points:
            level = practised_level(level, direct_points)
        return {'level': level, 'assessed_level': assessed, 'practice_points': round(level - assessed, 2),
                'next_step': next_step(level, source.get('next_step_message'), source.get('competence_score'))}
    gained = points.get(key) or max((points.get(match, 0) for match in linked), default=0)
    return _level(outcome.get('demonstrated_score'), gained, source.get('next_step_message'), source.get('competence_score'))


def practised_skill(skill, points):
    view = _skill_level(skill, points)
    return {**{k: v for k, v in skill.items() if k != 'next_step_message'}, 'competence_score': view['level'],
            'assessed_score': view['assessed_level'], 'practice_points': view['practice_points'], 'next_step': view['next_step']}


def _practised_outcome(outcome, skills, points):
    view = _outcome_level(outcome, skills, points)
    changes = {}
    if view['practice_points']:
        need = outcome.get('required_score') or role_level(outcome)
        changes = {'demonstrated_score': view['level'], 'required_score': need, 'competence_score': goal_score(view['level'], need), 'score_status': 'estimated'}
    linked = [{**skill, 'competence_score': _skill_level(skill, points)['level']}
              for skill in outcome.get('profile_skills') or []]
    return {**{key: value for key, value in outcome.items() if key != 'direct_skill_score'}, **changes, 'profile_skills': linked, 'assessed_score': view['assessed_level'],
            'practice_points': view['practice_points'], 'next_step': view['next_step']}


def practised_result(result, points, *, historical=False):
    if not result:
        return result
    if not historical:
        result = current_goal_scores(result)
    profile = result.get('skill_profile')
    skills = profile['skills'] if profile else []
    return {**result, 'job_skill_gaps': [_practised_outcome(outcome, skills, points) for outcome in result['job_skill_gaps']],
            **({'skill_profile': {**profile, 'skills': [practised_skill(skill, points) for skill in skills]}} if profile else {})}


def skill_levels(snapshot, result, practice):
    result = current_goal_scores(result)
    points, evidence = earned(practice), snapshot['evidence']
    judged = {skill_key(skill): skill for skill in ((result or {}).get('skill_profile') or {}).get('skills', [])}
    outcomes = {outcome['ref']: outcome for outcome in (result or {}).get('job_skill_gaps', [])}
    goal = [requirement for requirement in snapshot['requirements'] if requirement['kind'] == 'job_skill']
    targets = {}
    for requirement in goal:
        targets[skill_key(requirement)] = max(role_level(requirement), targets.get(skill_key(requirement), 0))
    entries = {}

    def add(skill, view):
        entries[skill_key(skill)] = {'name': skill['name'], 'canonical_skill_id': skill.get('canonical_skill_id'),
                                     'target': targets.get(skill_key(skill)), **view}

    for skill in profile_skills(evidence):
        saved = judged.get(skill_key(skill))
        records = usable_records([evidence[source['ref']] for source in skill['sources']])
        own = cv_level(records)
        add(skill, _skill_level(saved, points) if saved else
            _level(None if own is None else evidence_level(records, own), points.get(skill_key(skill), 0)))
        if saved and saved['requirement_refs']:
            entries[skill_key(skill)]['target'] = targets.get(skill_key(skill)) or saved['required_score']
    for requirement in goal:
        if skill_key(requirement) not in entries:
            outcome = outcomes.get(requirement['ref'])
            add(requirement, _outcome_level(outcome, list(judged.values()), points) if outcome
                else _level(None, points.get(skill_key(requirement), 0)))
    for skill in practice['skills']:
        if skill_key(skill) not in entries:
            add(skill, _level(None, skill['points']))
    return list(entries.values())
