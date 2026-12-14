"""Development-only canned assessment answers, derived from the captured inputs so they pass the usual validation."""
from elo_shared.skill_groups import skill_group
from elo_shared.skills import normalize
from app.competence import usable_records
from app.schemas import PlanBatch, SkillBatch, SkillRelevanceBatch

NOT_PERSONAL = ('team', 'observed', 'denied', 'unknown')


def _same_skill(record, requirement):
    canonical = requirement.get('canonical_skill_id')
    if canonical and record.get('canonical_skill_id') == canonical:
        return True
    return bool(record.get('name')) and normalize(record['name']) == normalize(requirement.get('name') or '')


def _scoped(record):
    return (record.get('kind') in ('skill', 'user_declaration') and record.get('attribution') not in ('team', 'observed', 'denied')
            and not record.get('unscoped_item'))


def _outcome(requirement, evidence):
    refs = [ref for ref, record in evidence.items() if _scoped(record) and _same_skill(record, requirement)][:3]
    personal = any(evidence[ref].get('attribution') not in NOT_PERSONAL and not evidence[ref].get('support_uncertain') for ref in refs)
    job_skill = requirement.get('kind') == 'job_skill'
    target = (requirement.get('competence_target') or {}).get('level') or 5
    if job_skill and refs:
        canonical = requirement.get('canonical_skill_id')
        return {'requirement_ref': requirement['ref'],
                'components': [{'dimension': 'capability', 'status': 'supported' if personal else 'uncertain', 'evidence_refs': refs,
                                'explanation': 'Your CV shows personal use of this skill.' if personal
                                else 'Your CV names this skill, but not how much of the work was yours.'}],
                'mapping_method': 'canonical' if canonical and any(evidence[ref].get('canonical_skill_id') == canonical for ref in refs) else 'semantic',
                'mapping_reason': 'The cited CV skill names the same skill.',
                'recommendation': 'Keep a short example ready that shows how you used it.',
                'demonstrated_level': max(1, target - 2), 'required_level': target,
                'score_explanation': 'Your CV shows some practical use, below what this role expects.'}
    return {'requirement_ref': requirement['ref'],
            'components': [{'dimension': 'capability' if job_skill else 'other', 'status': 'uncertain', 'evidence_refs': [],
                            'explanation': 'Your CV does not show this yet.'}],
            'mapping_method': 'unresolved', 'mapping_reason': 'No CV evidence names this requirement.',
            'recommendation': 'Plan practice that produces evidence for this requirement.' if job_skill else None,
            'demonstrated_level': None, 'required_level': target if job_skill else None, 'score_explanation': None}


def _linked(skill, requirements):
    return [r['ref'] for r in requirements if _same_skill({'name': skill['name'], 'canonical_skill_id': skill.get('canonical_skill_id')}, r)]


def _skill(skill, requirements):
    linked = _linked(skill, requirements)
    usable = [source['ref'] for source in skill['sources']
              if usable_records([source]) and (':claim:' in source['ref'] or source['ref'].startswith('declaration:'))]
    return {'skill_key': skill['key'], 'category': skill_group(skill['name']), 'relevance': 'high' if linked else 'medium',
            'competence_score': 5 if usable else None, 'required_score': 6 if linked else None,
            'explanation': 'Sample judgement from the skill’s CV evidence.' if usable else 'Your CV names this skill without showing how you used it.',
            'next_step': 'Build one more small project that uses it.', 'evidence_refs': usable, 'requirement_refs': linked}


def _task(step, name, title):
    return {'id': step + '-1', 'title': title, 'detail': 'Sample task for ' + name + '.', 'est_minutes': 60}


def _plan(gap):
    name = gap['name']
    job = gap['kind'] == 'job_skill'
    examples = (gap.get('expectation') or {}).get('examples') or [] if job else []
    subs = gap.get('sub_skills') or [] if job else []
    steps = []
    if not job or gap.get('baseline_level') is None:
        steps.append({'id': 'check', 'title': 'Check where you are', 'done_when': 'You have a scored first attempt.', 'diagnostic': True,
                      'tasks': [_task('check', name, 'Timed first attempt at a sample ' + name + ' exercise, scored against its rubric')]})
    if job:
        level = gap.get('final_level') or min(10, int(gap.get('baseline_level') or 0) + 1)
    steps.append({'id': 'build', 'title': 'Build evidence for ' + name, 'done_when': 'The deliverable is finished and written up.',
                  'level_after': level if job else None, 'proves_example': examples[0] if examples else None,
                  'sub_skill': subs[0]['name'] if subs else None,
                  'tasks': [_task('build', name, 'Ship one sample project feature using ' + name + ' with a short write-up')]})
    return {'ref': gap['ref'], 'baseline_summary': 'Sample summary of where you are with ' + name + '.',
            'target_summary': 'Sample summary of what the goal expects for ' + name + '.', 'steps': steps}


def respond(schema, context):
    if issubclass(schema, PlanBatch):
        return {'plans': [_plan(gap) for gap in context['gaps']]}
    if issubclass(schema, SkillBatch):
        requirements = context['goal']['requirements']
        return {'skills': [_skill(skill, requirements) for skill in context['skills']]}
    if issubclass(schema, SkillRelevanceBatch):
        requirements = context['goal']['requirements']
        return {'skills': [{'skill_key': skill['key'], 'relevance': 'high' if _linked(skill, requirements) else 'medium',
                            'requirement_refs': _linked(skill, requirements)} for skill in context['skills']]}
    return {'outcomes': [_outcome(requirement, context['evidence']) for requirement in context['requirements']]}
