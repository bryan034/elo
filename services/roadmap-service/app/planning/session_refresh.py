from datetime import timedelta
from uuid import NAMESPACE_URL, uuid5

from fastapi import Depends
from pydantic import Field
from starlette.concurrency import run_in_threadpool as thread
from elo_shared.runtime import Problem, authenticated, stamp
from app.planning.capacity import Capacity, Placer
from app.planning.milestone_membership import mark_membership_review
from app.planning.placement import reservations
from app.planning.goal_alignment import assessment_matches, goal_alignment, require_goal_alignment
from app.planning.state import planner_state, planning_basis_changed
from app.planning.tasks import ensure_tasks, project_assignments
from app.planning.weeks import slot_passed
from app.schemas.base import Contract, Mutation, Text
from app.schemas.planner import Workspace
from app.schemas.roadmap import PlannerConfig
from app.schemas.tasks import TaskTitle


class SessionRewrite(Contract):
    task_id: str
    title: TaskTitle
    instructions: Text
    completion_outcome: Text
    description: Text


class SessionRewrites(Contract):
    sessions: list[SessionRewrite] = Field(min_length=1, max_length=12)


def session_changes(plan, source, now):
    changes = goal_alignment(plan, source)['changes']
    if not changes:
        return {}, [], []
    versions = source['inputs']['goal_skill_versions']
    changed_refs = {change['ref'] for change in changes}
    capacity = Capacity(PlannerConfig.model_validate(plan['config']), now)
    tasks = ensure_tasks(plan)
    linked = {ref for task in tasks for ref in task.get('requirement_refs', [])}
    dependencies = {item for task in tasks if not task.get('removed') for item in task.get('prerequisites', [])}
    rewrite, retired = {}, []
    for task in tasks:
        refs = task.get('requirement_refs') or []
        if (len(refs) != 1 or refs[0] not in changed_refs or task.get('status') != 'not_started'
                or task.get('removed') or task.get('origin') != 'generated' or task.get('overrides')
                or any(event.get('event') != 'goal_skill_refreshed' for event in task.get('history', []))
                or task.get('notes') or task.get('self_rating') or task.get('evidence_note') or task.get('routine_rule_id')
                or (task.get('anytime_date') and str(task['anytime_date']) < capacity.today.isoformat())
                or any(slot_passed(slot, capacity) for slot in task.get('schedule', []))):
            continue
        if refs[0] not in versions:
            if task['id'] not in dependencies:
                retired.append(task)
        elif (task.get('goal_skill_version') or 0) < versions[refs[0]]:
            rewrite[task['id']] = task
    added = [change['ref'] for change in changes if change['change'] == 'added' and change['ref'] not in linked]
    return rewrite, added, retired


def count_session_changes(plan, source, now):
    return sum(len(items) for items in session_changes(plan, source, now))


def register_session_refresh(app, context, mutate):
    @app.post('/api/v1/roadmaps/planner/sessions/refresh-goal-skills', response_model=Workspace)
    async def refresh_goal_skills(body: Mutation, account=Depends(authenticated)):
        row = await thread(app.state.store.load, account['id'])
        plan = planner_state(row)['active']
        operation = 'sessions.refresh_goal_skills'
        if any(receipt['id'] == str(body.mutation_id) for receipt in row['receipts']):
            return await mutate(body, account, lambda current, _: current, operation=operation)
        if row.get('pending') or row['version'] != body.expected_version:
            raise Problem('Your roadmap changed. Reload before refreshing sessions.', 409, 'version_conflict')
        source = await context(account, plan=plan)
        require_goal_alignment(plan, source)
        evaluation = source.get('evaluation') or {}
        if evaluation.get('freshness') != 'current' or evaluation.get('goal_changes'):
            raise Problem('Update the changed skills in your evaluation first.', 409, 'assessment_required')
        if not plan or not assessment_matches(plan, source):
            raise Problem('Review your roadmap against the latest evaluation first.', 409, 'inputs_changed')
        rewrite, added, retired = session_changes(plan, source, app.state.clock())
        if not (rewrite or added or retired):
            raise Problem('There are no sessions eligible for this update.', 409, 'nothing_to_refresh')
        versions = source['inputs']['goal_skill_versions']
        config = PlannerConfig.model_validate(plan['config'])
        minutes = config.preferred_session_minutes
        pending = dict(list({**{key: task['requirement_refs'][0] for key, task in rewrite.items()},
                             **{ref: ref for ref in added}}.items())[:12])
        requirements, updates = {}, {}
        if pending:
            result = await app.state.upstream.read('assessment', '/api/v1/assessments/current', account['token'])
            saved = result.get('result') or {}
            if result.get('stale') is not False or saved.get('input_hash') != source.get('input_hash'):
                raise Problem('Your evaluation changed. Reload before refreshing sessions.', 409, 'inputs_changed')
            requirements = {r['ref']: r for r in saved['job_skill_gaps']}
            def brief(key, ref):
                requirement = requirements[ref]
                task = rewrite.get(key)
                return {'task_id': key, 'title': task['title'] if task else None,
                        'minutes': task['estimated_minutes'] if task else minutes, 'skill': requirement['name'],
                        'required_score': requirement.get('required_score'), 'demonstrated_score': requirement.get('demonstrated_score'),
                        'expectation': requirement.get('expectation')}
            output = await app.state.model.generate(
                SessionRewrites,
                'Write one practice session per supplied item at the evaluated skill depth. Use concrete instructions '
                'and an observable completion outcome. Keep the work within the given minutes. Copy every task_id exactly once.',
                {'sessions': [brief(key, ref) for key, ref in pending.items()]},
            )
            updates = {item.task_id: {'title': item.title, 'instructions': item.instructions,
                       'completion_outcome': item.completion_outcome, 'description': item.description} for item in output.sessions}
            if len(output.sessions) != len(pending) or updates.keys() != pending.keys():
                raise Problem('The session update did not cover the requested tasks. Try again.', 502, 'session_refresh_output')

        def apply(current, fresh):
            state = planner_state(current)
            active = state['active']
            if planning_basis_changed(source, fresh):
                raise Problem('Your inputs changed during the update. Reload and retry.', 409, 'inputs_changed')
            now = app.state.clock()
            current_rewrites, current_added, current_retired = session_changes(active, fresh, now)
            removed = {task['id'] for task in retired}
            if removed != {task['id'] for task in current_retired} or not pending.keys() <= current_rewrites.keys() | set(current_added):
                raise Problem('A session started or changed during the update. Reload and retry.', 409, 'inputs_changed')
            for task in current_retired:
                task.update(removed=True, removal={'at': stamp(), 'reason': 'Skill removed from the career goal.'})
                task.setdefault('history', []).append({'at': stamp(), 'event': 'removed'})
            if removed:
                mark_membership_review(active, [task.get('milestone_key') for task in current_retired])
            tasks = ensure_tasks(active)
            new_refs = pending.keys() & set(current_added)
            if len(tasks) + len(new_refs) > 1000:
                raise Problem('This roadmap reached its task capacity.', 413, 'workspace_capacity')
            availability = Capacity(config, now)
            placer = Placer(config, now, reservations(active), availability.today, availability.target + timedelta(days=1)) if new_refs and availability.target else None
            for key, fields in updates.items():
                ref = pending[key]
                if key in current_rewrites:
                    task = current_rewrites[key]
                    task.setdefault('history', []).append({'at': stamp(), 'event': 'goal_skill_refreshed', 'fields': list(fields),
                        'previous': {field: task.get(field) for field in fields}})
                    task.update(fields, goal_skill_version=versions[ref])
                    continue
                requirement = requirements[ref]
                skill = {'name': requirement['name'], 'canonical_skill_id': requirement.get('canonical_skill_id'), 'gap_id': None}
                tasks.append({**fields, 'id': str(uuid5(NAMESPACE_URL, str(body.mutation_id) + ':' + ref)),
                    'estimated_minutes': minutes, 'schedule': (placer.place(minutes) or []) if placer else [],
                    'origin': 'generated', 'status': 'not_started', 'milestone_key': None, 'prerequisites': [],
                    'requirement_refs': [ref], 'goal_skill_version': versions[ref], 'skills': [skill],
                    'requirement_source_id': active['assessment_id'], 'requirement_source_hash': active['assessment_hash']})
                for snapshot in (active, state.get('outline_active')):
                    if snapshot:
                        outcomes = snapshot['assessment'].setdefault('job_skill_gaps', [])
                        if not any(outcome['ref'] == ref for outcome in outcomes):
                            outcomes.append(requirement)
            if pending or removed:
                state['week_candidate'] = None
            project_assignments(active)
            return current
        return await mutate(body, account, apply, operation=operation)
