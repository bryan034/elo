"""Read-time status of the saved evaluation."""
from app.competence import RUBRIC_VERSION
from app.inputs import legacy_input_hash

GOAL_TARGET=('goal_id','goal_target_revision')
LEGACY_GOAL=('goal_id','goal_version','goal_selection_version')
REQUIREMENT_PINS=('goal_skill_versions','goal_condition_hashes')


def pins_goal_target(inputs):
    """Results saved before goal targets were pinned treat every goal edit as a new target."""
    return inputs.get('goal_target_revision') is not None


def goal_changes(result,before,now,requirements):
    """Goal requirements added, edited or removed since the saved evaluation, within the same goal target."""
    names={r['ref']:r['name'] for r in requirements}
    saved={o['ref']:o['name'] for section in ('job_skill_gaps','constraints') for o in result.get(section) or []}
    changes=[]
    for field in REQUIREMENT_PINS:
        old=before.get(field) or {};new=now.get(field) or {}
        for ref in sorted(old.keys()|new.keys()):
            if old.get(ref)==new.get(ref):continue
            change='added' if ref not in old else 'removed' if ref not in new else 'edited'
            changes.append({'ref':ref,'name':names.get(ref) or saved.get(ref) or ref,'change':change})
    return changes


def evaluation_status(row, snapshot=None, unavailable=False):
    result=row.get('result')
    profile=(result or {}).get('skill_profile')
    operation=row.get('pending') or row.get('last_operation') or {}
    processing='evaluating' if row.get('pending') else 'failed' if operation.get('status')=='failed' else 'idle'
    reasons=[];changes=[]
    if unavailable:
        freshness='unavailable'
    elif not result:
        freshness='missing'
    else:
        before=result.get('inputs') or {};now=(snapshot or {}).get('inputs') or {}
        targeted=pins_goal_target(before)
        if not (snapshot or {}).get('ready'):
            reasons.append('inputs_not_ready')
        for reason,fields in (
            ('cv_changed',('cv_id','cv_version','extraction_version','effective_version','cv_selection_version')),
            ('evidence_changed',('evidence_hash','declarations_version','profile_version','as_of_date')),
            ('goal_changed',GOAL_TARGET if targeted else LEGACY_GOAL),
            ('research_changed',('research_id','research_version','research_coverage')),
            ('registry_changed',('registry_version',))):
            if any(before.get(field)!=now.get(field) for field in fields):reasons.append(reason)
        if not profile or profile.get('rubric_version')!=RUBRIC_VERSION or profile.get('status')=='failed':
            reasons.append('evaluation_update_required')
        saved_hash=result.get('planning_hash')
        drifted=saved_hash!=(snapshot or {}).get('planning_hash') if saved_hash else result.get('input_hash') not in ((snapshot or {}).get('input_hash'),legacy_input_hash(now))
        if drifted and not reasons:reasons.append('evaluation_update_required')
        freshness='outdated' if reasons else 'current'
        if freshness=='current' and targeted:changes=goal_changes(result,before,now,snapshot.get('requirements') or [])
    complete=bool(result and result.get('analysis_status')=='succeeded' and profile and profile.get('status') in ('evaluated','empty'))
    return {'freshness':freshness,'processing':processing,'completeness':('complete' if complete else 'partial') if result else None,
        'evaluated_at':(result or {}).get('created_at'),'reasons':reasons,'goal_changes':changes}
