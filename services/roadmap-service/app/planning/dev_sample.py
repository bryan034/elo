"""Development-only canned roadmap answers and settings, derived from the planning context so they pass the usual validation."""
from datetime import date, timedelta
from elo_shared.skills import normalize
from app.planning.validator import minimum_milestones
from app.schemas.roadmap import OutlineDraft
from app.schemas.weeks import TaskDesignBatch, WeekDraft

SAMPLE_BLOCKS = [{'day': 0, 'start_time': '19:30', 'duration_minutes': 90}, {'day': 2, 'start_time': '19:30', 'duration_minutes': 90},
                 {'day': 5, 'start_time': '10:00', 'duration_minutes': 180}]
SHORTEST = 25


def sample_config(today):
    return {'start_date': today.isoformat(), 'target_date': (today + timedelta(weeks=8)).isoformat(), 'time_zone': 'Asia/Singapore',
            'weekly_minutes': 420, 'blocks': SAMPLE_BLOCKS, 'preferred_session_minutes': 60, 'break_minutes_per_hour': 0, 'learning_focus': ['hands_on_projects', 'portfolio_work']}


def _words(text, count):
    return ' '.join(text.split()[:count])


def _briefs(rows, plans):
    """Items for each week of one milestone: each plan's steps spread over the weeks in order, sharing out the week's minutes."""
    weeks = [row for row in rows if row['usable_minutes']]
    planned, unplaced = {row['week_start']: [] for row in rows}, set()
    for plan in plans:
        for index, step in enumerate(plan['steps']):
            week = weeks[index * len(weeks) // len(plan['steps'])]['week_start'] if weeks else None
            if week is None or len(planned[week]) >= 10:
                unplaced.add(plan['ref'])
                continue
            planned[week].append((plan, step))
    for row in weeks:
        if not planned[row['week_start']] and plans:
            latest = next(((plan, step) for week in reversed(list(planned)) if week < row['week_start'] for plan, step in planned[week][-1:]), None)
            plan, step = latest or (plans[0], plans[0]['steps'][0])
            planned[row['week_start']].append((plan, {**step, 'tasks': []}))
    items = {}
    for row in rows:
        entries = planned[row['week_start']] if row['usable_minutes'] else []
        share = [row['usable_minutes'] // len(entries) + (index < row['usable_minutes'] % len(entries)) for index in range(len(entries))] if entries else []
        items[row['week_start']] = [{'id': f'i{index + 1}', 'title': _words(step['title'], 11), 'plan_ref': plan['ref'], 'step_id': step['id'],
                                     'task_ids': [task['id'] for task in step['tasks']], 'minutes': minutes, 'done_when': step['done_when'], 'deliverable': 'Complete ' + _words(step['title'], 8) + ' with ' + str(max(1, len(step['tasks']))) + ' worked tasks', 'quantity': max(1, len(step['tasks']))}
                                    for index, ((plan, step), minutes) in enumerate(zip(entries, share))]
    return items, unplaced


def _outline(context):
    start = date.fromisoformat(context['planning_start'])
    target = start + timedelta(days=context['runway']['calendar']['days'] - 1)
    rows = context['weekly_capacity']
    gaps = context['gaps'][:20]
    plans = {plan['ref']: plan for plan in context['closing_plans']}
    count = max(minimum_milestones((target - start).days), (len(rows) + 3) // 4)
    groups = [rows[i * len(rows) // count:(i + 1) * len(rows) // count] for i in range(count)]
    milestones, owners, beyond = [], [], set()
    for number, group in enumerate(groups, 1):
        effort = sum(row['usable_minutes'] for row in group)
        if effort:
            owned = [gap for index, gap in enumerate(gaps) if index % len(groups) == number - 1] or gaps[:3]
            focus = ', '.join(_words(gap['name'], 3) for gap in owned[:2]) or 'your strongest skills'
            first = max(start, date.fromisoformat(group[0]['week_start']))
            last = min(target, date.fromisoformat(group[-1]['week_start']) + timedelta(days=6))
            key = f'm{len(milestones) + 1}'
            items, unplaced = _briefs(group, [plans[gap['requirement_ref']] for gap in owned])
            beyond.update(gap['id'] for gap in owned if gap['requirement_ref'] in unplaced)
            milestones.append({'key': key, 'title': f'Stage {len(milestones) + 1}: practise {focus}'[:160], 'gap_ids': [gap['id'] for gap in owned],
                               'prerequisite_keys': [milestones[-1]['key']] if milestones else [], 'estimated_minutes': effort,
                               'projected_start': first.isoformat(), 'projected_end': last.isoformat(),
                               'demonstrable_outcome': f'A small project you can walk through that applies {focus}.',
                               'checkpoints': [{'key': key + '-review', 'title': 'Show the finished project', 'date': last.isoformat()}]})
        owners.append((group, milestones[-1] if effort else None, items if effort else {}))
    weeks = []
    for group, owner, items in owners:
        for row in group:
            week_items = items.get(row['week_start'], [])
            weeks.append({'week_start': row['week_start'], 'objective': 'Make steady progress on ' + (owner or milestones[0])['title'] + '.',
                          'expected_outcome': 'Finished tasks you can show.', 'estimated_minutes': sum(item['minutes'] for item in week_items),
                          'milestone_key': (owner or milestones[0])['key'], 'gap_ids': owner['gap_ids'][:8] if owner else [], 'items': week_items,
                          'planner_notes': 'Work through the listed steps in order and finish each one before its done_when check.' if week_items else None})
    unplaced_gaps = [gap['id'] for gap in gaps if gap['id'] in beyond]
    return {'summary': 'Sample roadmap: practise the open requirements of your goal in short project stages.',
            'milestones': milestones, 'weeks': weeks,
            'beyond_deadline': [{'title': 'Remaining plan steps', 'gap_ids': unplaced_gaps[:20], 'reason': 'They do not fit before the target date.',
                                 'estimated_minutes': 60}] if unplaced_gaps else [],
            'deadline_outcome': {'summary': 'Show a small project for each stage by the target date.',
                                 'achievable_by_target': [m['demonstrable_outcome'] for m in milestones]}}


def _task(number, item, minutes, milestone_key, skills):
    skill = item.get('sub_skill') or skills.get(normalize(item['title'])) or next(iter(skills.values()), None)
    return {'key': f't{number}', 'milestone_key': milestone_key, 'brief_item_id': item['id'], 'category': 'practice',
            'title': f'Practice session {number}: {_words(item["title"], 4)}', 'label': item['title'][:160],
            'instructions': 'Work through one focused exercise on ' + item['title'] + '.',
            'duration_minutes': minutes, 'skill_gains': [{'skill': skill, 'points': 0.2}] if skill else []}


def _week(context):
    scope = [key for key, minutes in context['remaining_scope'].items() if minutes] or list(context['remaining_scope'])
    skills = {normalize(name): name for name in context['skills']}
    items = (context['brief'] or {}).get('items') or []
    if not scope or not items:
        return {'summary': 'Sample week: nothing new is planned this week.', 'tasks': []}
    milestone_key = context['brief']['milestone_key'] if context['brief']['milestone_key'] in context['remaining_scope'] else scope[0]
    total = sum(item['minutes'] for item in items)
    share = min(1, context['new_task_minutes'] / total) if total else 0
    tasks = []
    for item in items:
        minutes = max(5, round(item['minutes'] * share))
        count = max(1, min(-(-minutes // 30), minutes // SHORTEST))
        for index in range(count):
            tasks.append(_task(len(tasks) + 1, item, minutes // count + (index < minutes % count), milestone_key, skills))
    return {'summary': 'Sample week: focused practice sessions for this week\'s brief.', 'tasks': tasks[:40]}


def respond(schema, context):
    if schema is OutlineDraft:
        return _outline(context)
    if schema is WeekDraft:
        return _week(context)
    if schema is TaskDesignBatch:
        items = {item['id']: item for item in context['items']}
        return {'tasks': [{'key': t['key'], 'description': t['instructions'], 'outcome': 'A worked example with a checked result.',
                           'steps': [{'text': t['instructions'], 'minutes': t['duration_minutes']-2},
                                     {'text': 'Check the result against the completion criterion.', 'minutes': 2}],
                           'completion_outcome': items[t['brief_item_id']]['done_when']} for t in context['tasks']]}
    raise ValueError('Sample data has no answer for ' + schema.__name__)
