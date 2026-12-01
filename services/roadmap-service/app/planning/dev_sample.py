"""Development-only canned roadmap answers and settings, derived from the planning context so they pass the usual validation."""
from datetime import date, timedelta
from elo_shared.skills import normalize
from app.schemas.roadmap import OutlineDraft
from app.schemas.weeks import WeekDraft

SAMPLE_BLOCKS = [{'day': 0, 'start_time': '19:30', 'duration_minutes': 90}, {'day': 2, 'start_time': '19:30', 'duration_minutes': 90},
                 {'day': 5, 'start_time': '10:00', 'duration_minutes': 180}]
MILESTONES = 3
SHORTEST = 25


def sample_config(today):
    return {'start_date': today.isoformat(), 'target_date': (today + timedelta(weeks=8)).isoformat(), 'time_zone': 'Asia/Singapore',
            'weekly_minutes': 360, 'blocks': SAMPLE_BLOCKS, 'preferred_session_minutes': 60, 'break_minutes_per_hour': 0, 'learning_focus': ['hands_on_projects', 'portfolio_work']}


def _words(text, count):
    return ' '.join(text.split()[:count])


def _gaps(assessment, permitted):
    satisfied = {ref for group in assessment.get('groups', []) if group.get('operator') == 'any' and group.get('match_status') == 'supported'
                 for ref in group.get('requirement_refs', [])}
    open_items = [o for o in assessment.get('job_skill_gaps', [])
                  if o['ref'] in permitted and o['ref'] not in satisfied and o.get('match_status') != 'supported']
    shortfall = lambda o: any(c.get('status') == 'confirmed_shortfall' for c in o.get('components', []))
    open_items.sort(key=lambda o: not shortfall(o))
    return [{'id': f'g{number}', 'name': (o.get('name') or 'Requirement')[:160], 'requirement_ref': o['ref'], 'source': 'stated',
             'status': 'confirmed_gap' if shortfall(o) else 'unknown', 'priority': number, 'plan_impact': 'minor',
             'rationale': 'The role asks for this and your evidence does not show it yet.'}
            for number, o in enumerate(open_items[:20], 1)]


def _outline(context):
    start = date.fromisoformat(context['planning_start'])
    target = start + timedelta(days=context['runway']['calendar']['days'] - 1)
    rows = context['weekly_capacity']
    gaps = _gaps(context['assessment'], set(context['permitted_requirement_refs']))
    size = max(1, -(-len(rows) // MILESTONES))
    groups = [rows[index:index + size] for index in range(0, len(rows), size)]
    milestones, owners = [], []
    for number, group in enumerate(groups, 1):
        effort = sum(row['usable_minutes'] for row in group)
        if effort:
            owned = [gap for index, gap in enumerate(gaps) if index % len(groups) == number - 1]
            focus = ', '.join(_words(gap['name'], 3) for gap in owned[:2]) or 'your strongest skills'
            first = max(start, date.fromisoformat(group[0]['week_start']))
            last = min(target, date.fromisoformat(group[-1]['week_start']) + timedelta(days=6))
            key = f'm{len(milestones) + 1}'
            milestones.append({'key': key, 'title': f'Stage {len(milestones) + 1}: practise {focus}'[:160], 'gap_ids': [gap['id'] for gap in owned],
                               'prerequisite_keys': [milestones[-1]['key']] if milestones else [], 'estimated_minutes': effort,
                               'projected_start': first.isoformat(), 'projected_end': last.isoformat(),
                               'demonstrable_outcome': f'A small project you can walk through that applies {focus}.',
                               'checkpoints': [{'key': key + '-review', 'title': 'Show the finished project', 'date': last.isoformat()}]})
        owners.append((group, milestones[-1] if effort else None))
    weeks = []
    for group, owner in owners:
        for row in group:
            weeks.append({'week_start': row['week_start'], 'objective': 'Make steady progress on ' + (owner or milestones[0])['title'] + '.',
                          'expected_outcome': 'Finished tasks you can show.', 'estimated_minutes': row['usable_minutes'] if owner else 0,
                          'milestone_key': (owner or milestones[0])['key'], 'gap_ids': owner['gap_ids'][:8] if owner else []})
    return {'summary': 'Sample roadmap: practise the open requirements of your goal in short project stages.', 'gaps': gaps,
            'milestones': milestones, 'weeks': weeks,
            'deadline_outcome': {'summary': 'Show a small project for each stage by the target date.',
                                 'achievable_by_target': [m['demonstrable_outcome'] for m in milestones]}}


def _week(context):
    scope = [key for key, minutes in context['remaining_scope'].items() if minutes]
    milestones = {m['key']: m for m in context['milestones']}
    gaps = {gap['id']: gap for gap in context['gaps']}
    skills = {normalize(name): name for name in context['skills']}
    room = context['new_task_minutes'] if scope else 0
    total = room if room >= SHORTEST else 0
    session = min(30, context['session_minutes'])
    count = max(1, min(-(-total // session), total // SHORTEST)) if total else 0
    durations = [total // count + (index < total % count) for index in range(count)]
    tasks = []
    for minutes in durations[:20]:
        milestone = milestones[scope[len(tasks) % len(scope)]]
        owned = [gaps[key] for key in milestone.get('gap_ids', []) if key in gaps]
        gap = owned[len(tasks) % len(owned)] if owned else None
        topic = gap['name'] if gap else milestone['title']
        skill = skills.get(normalize(topic)) or next(iter(skills.values()), None)
        tasks.append({'key': f't{len(tasks) + 1}', 'milestone_key': milestone['key'], 'gap_id': gap['id'] if gap else None,
                      'title': f'Practice session {len(tasks) + 1}: {_words(topic, 4)}', 'label': topic[:160],
                      'description': '1. Pick one small exercise on this topic. 2. Work through it step by step. 3. Check the result and note what to improve.',
                      'instructions': 'Work through one focused exercise on ' + topic + '.', 'completion_outcome': 'A finished exercise you can explain.',
                      'duration_minutes': minutes, 'skill_gains': [{'skill': skill, 'points': 0.2}] if skill else []})
    return {'summary': 'Sample week: focused practice sessions for the current stage.', 'tasks': tasks}


def respond(schema, context):
    if schema is OutlineDraft:
        return _outline(context)
    if schema is WeekDraft:
        return _week(context)
    raise ValueError('Sample data has no answer for ' + schema.__name__)
