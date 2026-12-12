"""Calendar exclusions and reconciliation of an active timed roadmap."""
from datetime import date
from zoneinfo import ZoneInfo

from elo_shared.runtime import digest
from app.planning.capacity import Placer, calendar_busy, calendar_clash, calendar_windows, shortest_session, to_clock, to_minute
from app.planning.placement import reservations
from app.planning.tasks import ensure_tasks, finished_sessions, fix_slot_ids, project_assignments, slot_id
from app.schemas.roadmap import PlannerConfig

__all__ = ['calendar_busy', 'reconcile_calendar']


def slot_start(slot):
    return date.fromisoformat(str(slot['date'])), to_minute(slot['start_time'])


def slot_finish(slot):
    day, start = slot_start(slot)
    return day, start + slot['duration_minutes']


def collisions(tasks, zone, now):
    busy = calendar_windows(zone)
    local = now.astimezone(zone)
    current = local.date(), local.hour*60 + local.minute
    conflicts = {}
    for task in tasks.values():
        if task['status'] == 'in_progress' and not task.get('completed_sessions'):
            continue
        done = finished_sessions(task)
        for index, slot in enumerate(task.get('schedule') or []):
            day, start = slot_start(slot)
            if (day, start) <= current or slot_id(task, index) in done:
                continue
            if calendar_clash(busy, day, start, start + slot['duration_minutes']):
                conflicts.setdefault(task['id'], set()).add(index)
    return conflicts


def dependencies(plan, tasks):
    milestones = {m['key']: m.get('prerequisite_keys', []) for m in plan.get('milestones', [])}
    members = {}
    for task in tasks.values():
        if task['status'] != 'completed':
            members.setdefault(task.get('milestone_key'), set()).add(task['id'])
    needed = {}
    following = {key: set() for key in tasks}
    for key, task in tasks.items():
        previous = set(task.get('prerequisites') or [])
        for milestone in milestones.get(task.get('milestone_key'), []):
            previous.update(members.get(milestone, ()))
        needed[key] = {ident for ident in previous if ident in tasks and tasks[ident]['status'] != 'completed'}
        for ident in needed[key]:
            following[ident].add(key)
    return needed, following


def replacement(placer, slot, after, before, routine):
    minutes = slot['duration_minutes']
    if not shortest_session(placer.config) <= minutes <= placer.config.preferred_session_minutes:
        return None
    original, _ = slot_start(slot)
    placer.after = after
    days = [original] if routine else sorted(placer.capacity.days, key=lambda day: (day < original, day))
    for day in days:
        if before and day > before[0]:
            continue
        start = placer.slot(day, minutes)
        if start is None or (before and (day, start + minutes) > before):
            continue
        placer.take(day, start, minutes)
        return {**slot, 'date': day.isoformat(), 'start_time': to_clock(start)}
    return None


def reconcile_calendar(row, now):
    """Only release future conflicting slots. All other work remains reserved while replacements are placed."""
    state = row.get('planner') or {}
    plan = state.get('active')
    if not plan or not (calendar_busy.get() or state.get('calendar_unplaced')):
        return
    config = PlannerConfig.model_validate(plan['config'])
    editable = ensure_tasks(dict(plan))
    tasks = {task['id']: task for task in editable if not task.get('removed')}
    conflicts = collisions(tasks, ZoneInfo(config.time_zone), now)
    for saved in state.pop('calendar_unplaced', []):
        ident = saved['task']
        task = tasks.get(ident)
        if not task or task['status'] == 'completed' or task.get('anytime_date'):
            continue
        if digest(task['schedule']) != saved['remaining']:
            continue
        for slot in saved['slots']:
            conflicts.setdefault(ident, set()).add(len(task['schedule']))
            task['schedule'].append(slot)
    if not conflicts:
        return

    plan['editable_tasks'] = editable
    needed, following = dependencies(plan, tasks)
    originals = {}
    for ident, indices in conflicts.items():
        task = tasks[ident]
        if len(task['schedule']) > 1:
            fix_slot_ids(task)
        elif task.get('origin') == 'generated':
            source = task.get('source_assignment') or {}
            if not source.get('date'):
                task['source_assignment'] = {**source, 'date': str(task['schedule'][0]['date'])}
        originals[ident] = task['schedule']
        task['schedule'] = [slot for i, slot in enumerate(task['schedule']) if i not in indices]

    placer = Placer(config, now, reservations(plan), date.min, date.max)
    starts = {key: min(slot_start(originals[key][i]) for i in indices) for key, indices in conflicts.items()}
    waiting = dict.fromkeys(sorted(conflicts, key=starts.get))
    unplaced = set()
    while waiting:
        ident = next((key for key in waiting if not needed[key] & waiting.keys()), None)
        if ident is None:
            break
        del waiting[ident]
        if any(key in unplaced or not tasks[key].get('schedule') for key in needed[ident]):
            unplaced.add(ident)
            continue
        task = tasks[ident]
        after = max((slot_finish(s) for key in needed[ident] for s in tasks[key]['schedule']), default=None)
        later = [slot_start(s) for key in following[ident] for s in tasks[key].get('schedule', [])]
        fixed = [slot_start(s) for s in task['schedule']]
        for i, slot in sorted(enumerate(originals[ident]), key=lambda pair: slot_start(pair[1])):
            if i not in conflicts[ident]:
                after = max(after, slot_finish(slot)) if after else slot_finish(slot)
                continue
            before = min([*later, *(start for start in fixed if start > slot_start(slot))], default=None)
            moved = replacement(placer, slot, after, before, task.get('routine_rule_id'))
            if moved is None:
                unplaced.add(ident)
                break
            task['schedule'].append(moved)
            after = slot_finish(moved)
        task['schedule'].sort(key=slot_start)
    for ident, indices in conflicts.items():
        task = tasks[ident]
        placed = {slot_id(task, i) for i in range(len(task['schedule']))}
        missing = [originals[ident][i] for i in sorted(indices)
                   if (originals[ident][i].get('id') or ident) not in placed]
        if missing:
            state.setdefault('calendar_unplaced', []).append({
                'task': ident, 'slots': missing, 'remaining': digest(task['schedule'])})
    project_assignments(plan)
