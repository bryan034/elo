"""Read-time status of the saved evaluation."""
import time
from app.competence import RUBRIC_VERSION, role_level
from app.inputs import goal_skill_requirements, input_hash, legacy_input_hash, planning_hash
from app.skills import has_unscoped_judgements

GOAL_TARGET=('goal_id','goal_target_revision')
LEGACY_GOAL=('goal_id','goal_version','goal_selection_version')
REQUIREMENT_PINS=('goal_skill_versions','goal_condition_hashes')
PERSONAL_INPUTS=('evidence_hash','declarations_version','profile_version')


def personal_ref(ref):
    return ref.startswith(('declaration:','profile:'))


def compared_inputs(result, snapshot):
    """The live inputs an evaluation is judged against. Evidence the person declares themselves (manual skills, education)
    is folded in one skill at a time by a skill refresh, so when only that changed the saved evaluation's values stand."""
    now=(snapshot or {}).get('inputs') or {}
    saved=result.get('evidence');live=(snapshot or {}).get('evidence')
    if not now or saved is None or live is None:return now
    if any(not personal_ref(ref) and saved.get(ref)!=live.get(ref) for ref in saved.keys()|live.keys()):return now
    before=result.get('inputs') or {}
    return {**now,**{field:before.get(field) for field in PERSONAL_INPUTS}}


def pins_goal_target(inputs):
    """Results saved before goal targets were pinned treat every goal edit as a new target."""
    return inputs.get('goal_target_revision') is not None


def target_levels(requirements):
    return {r['ref']:(role_level(r),{s['ref']:s['target'] for s in r.get('sub_skills') or []})
            for r in requirements if r.get('kind')=='job_skill'}


def goal_changes(result,before,now,requirements):
    """Goal requirements added, edited or removed since the saved evaluation, within the same goal target."""
    names={r['ref']:r['name'] for r in requirements}
    saved={o['ref']:o['name'] for section in ('job_skill_gaps','constraints') for o in result.get(section) or []}
    previous=(result.get('source_snapshot') or {}).get('goal') or {}
    prior=target_levels(goal_skill_requirements(previous)) if previous.get('skills') else {}
    current=target_levels(requirements)
    recalibrated={ref for ref in prior.keys()&current.keys() if prior[ref]!=current[ref]}
    changes=[]
    for field in REQUIREMENT_PINS:
        old=before.get(field) or {};new=now.get(field) or {}
        for ref in sorted(old.keys()|new.keys()):
            if old.get(ref)==new.get(ref) and ref not in recalibrated:continue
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
        before=result.get('inputs') or {};now=compared_inputs(result,snapshot)
        targeted=pins_goal_target(before)
        if not (snapshot or {}).get('ready'):
            reasons.append('inputs_not_ready')
        for reason,fields in (
            ('cv_changed',('cv_id','cv_version','extraction_version','effective_version','cv_selection_version')),
            ('evidence_changed',('evidence_hash','declarations_version','profile_version')),
            ('date_changed',('as_of_date',)),
            ('goal_changed',GOAL_TARGET if targeted else LEGACY_GOAL),
            ('research_changed',('research_id','research_version','research_coverage')),
            ('registry_changed',('registry_version',))):
            if any(before.get(field)!=now.get(field) for field in fields):reasons.append(reason)
        if not profile or profile.get('rubric_version')!=RUBRIC_VERSION or profile.get('status')=='failed' or has_unscoped_judgements(result):
            reasons.append('evaluation_update_required')
        saved_hash=result.get('planning_hash')
        live=bool(now)
        drifted=saved_hash!=(planning_hash(now) if live else None) if saved_hash else result.get('input_hash') not in ((input_hash(now) if live else None),legacy_input_hash(now))
        if drifted and not reasons:reasons.append('evaluation_update_required')
        freshness='outdated' if reasons else 'current'
        if freshness=='current' and targeted:changes=goal_changes(result,before,now,snapshot.get('requirements') or [])
    complete=bool(result and result.get('analysis_status')=='succeeded' and profile and profile.get('status') in ('evaluated','empty'))
    return {'freshness':freshness,'processing':processing,'completeness':('complete' if complete else 'partial') if result else None,
        'evaluated_at':(result or {}).get('created_at'),'reasons':reasons,'goal_changes':changes}


def needs_evaluation(row, snapshot):
    """No saved evaluation, one made for other inputs than the person's own declared evidence, or one whose skill
    profile must be evaluated again."""
    result=row.get('result')
    if not result:return True
    now=compared_inputs(result,snapshot)
    if result.get('input_hash') not in (input_hash(now),legacy_input_hash(now)):return True
    status=evaluation_status(row,snapshot)
    return bool(status['goal_changes']) or 'evaluation_update_required' in status['reasons']


def skill_refreshing(row):
    """An unexpired single-skill refresh claim is on the workspace."""
    return ((row.get('skill_refresh') or {}).get('until') or 0)>time.time()


def evaluation_blocker(row, snapshot, model_available):
    """Report setup and retry status for an evaluation the current inputs need."""
    if row.get('pending') or skill_refreshing(row):return None
    if not snapshot.get('ready'):return 'inputs_missing'
    if not needs_evaluation(row,snapshot):return None
    if snapshot.get('cv_reviewed') is False:return 'cv_review_required'
    if snapshot.get('research_pending'):return 'research_pending'
    if not model_available:return 'model_unavailable'
    last=row.get('last_operation') or {}
    if (last.get('retry_at') or 0)>time.time() and (last.get('error') or {}).get('code')!='model_daily_allowance':return 'model_quota'
    if (row.get('attempted_input_hash')==snapshot['input_hash']
            and (last.get('error') or {}).get('code') not in ('inputs_changed','model_quota')):return 'retry_required'
    return None
