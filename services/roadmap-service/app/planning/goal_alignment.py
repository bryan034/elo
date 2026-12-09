from elo_shared.runtime import Problem


def goal_alignment(plan, source):
    if not plan or source.get('availability') == 'unavailable':
        return {'status': 'unknown', 'changes': []}
    assessment = plan.get('assessment') or {}
    saved = assessment.get('inputs') or source.get('legacy_assessment_inputs') or {}
    live = source.get('inputs') or {}
    goal = source.get('goal') or {}
    saved_id = saved.get('goal_id')
    live_id = live.get('goal_id') or goal.get('_id')
    if not saved_id or (not live_id and 'goal' not in source):
        return {'status': 'unknown', 'changes': []}
    if saved_id != live_id or (saved.get('goal_target_revision') or 1) != (live.get('goal_target_revision') or goal.get('target_revision') or 1):
        return {'status': 'misaligned', 'changes': []}
    before = saved.get('goal_skill_versions')
    after = live.get('goal_skill_versions')
    if before is None or after is None:
        return {'status': 'aligned', 'changes': []}
    names = {'job:' + str(skill.get('item_id') or index): skill['name'] for index, skill in enumerate(goal.get('skills') or [])}
    old_names = {item['ref']: item['name'] for item in assessment.get('job_skill_gaps') or []}
    changes = [
        {'ref': ref, 'name': names.get(ref) or old_names.get(ref) or ref,
         'change': 'added' if ref not in before else 'removed' if ref not in after else 'edited'}
        for ref in sorted(before.keys() | after.keys()) if before.get(ref) != after.get(ref)
    ]
    return {'status': 'refined' if changes else 'aligned', 'changes': changes}


def require_goal_alignment(plan, source):
    if goal_alignment(plan, source)['status'] == 'misaligned':
        raise Problem('This roadmap is not aligned with your new goal. Generate a new roadmap.', 409, 'roadmap_goal_changed')


def saved_inputs(plan, source):
    assessment = (plan or {}).get('assessment') or {}
    return assessment.get('inputs') or (source or {}).get('legacy_assessment_inputs') or {}


def live_cv_id(source):
    live = source.get('inputs') or {}
    if 'cv_id' in live:
        return live['cv_id'], True
    if source.get('ready') and 'cv' in source:
        return (source['cv'] or {}).get('id'), True
    return None, False


def cv_changed(plan, source):
    saved = saved_inputs(plan, source)
    live_id, known = live_cv_id(source)
    return known and 'cv_id' in saved and saved['cv_id'] != live_id


def basis_changed(plan, source):
    """Whether the roadmap's career goal or CV differs from the live ones; None when they cannot be compared."""
    status = goal_alignment(plan, source)['status']
    if status == 'misaligned' or cv_changed(plan, source):
        return True
    return None if status == 'unknown' else False


def skill_ids(evidence):
    """The canonical skill identities among CV skill claims and manual declarations."""
    return sorted({entry['canonical_skill_id'] for entry in (evidence or {}).values()
                   if entry.get('kind') in ('skill', 'user_declaration') and entry.get('canonical_skill_id')})


def skills_added(plan, source):
    saved = ((plan or {}).get('assessment') or {}).get('skill_ids')
    if saved is None or source.get('availability') == 'unavailable' or not source.get('ready') or 'evidence' not in source:
        return False
    return bool(set(skill_ids(source['evidence'])) - set(saved))


def outdated_reason(plan, source):
    if goal_alignment(plan, source)['status'] == 'misaligned':
        return 'goal'
    if cv_changed(plan, source):
        return 'cv'
    return 'skills' if skills_added(plan, source) else None


def source_basis(source):
    live = source.get('inputs') or {}
    goal = source.get('goal') or {}
    return {'goal_id': live.get('goal_id') or goal.get('_id'),
            'goal_target_revision': live.get('goal_target_revision') or goal.get('target_revision') or 1,
            'cv_id': live_cv_id(source)[0]}


def assessment_matches(plan, source):
    changed = basis_changed(plan, source)
    if changed is not None:
        return not changed
    saved_hash = (plan.get('assessment') or {}).get('planning_hash')
    if saved_hash and source.get('planning_hash'):
        return saved_hash == source['planning_hash']
    return plan.get('assessment_hash') in {source.get('input_hash'), source.get('legacy_input_hash')}
