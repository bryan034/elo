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


def assessment_matches(plan, source):
    saved_hash = (plan.get('assessment') or {}).get('planning_hash')
    if saved_hash and source.get('planning_hash'):
        return saved_hash == source['planning_hash']
    return plan.get('assessment_hash') in {source.get('input_hash'), source.get('legacy_input_hash')}
