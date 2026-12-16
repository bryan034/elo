"""In-app notifications Roadmap sends: a newly planned week, a Pip adviser reply and a growing backlog of missed sessions."""
import copy
from datetime import date, timedelta

from app.planning.sessions import calendar, session_views
from app.planning.state import planner_state

PREVIEW_CHARS = 140
BACKLOG_STEPS = (1, 5, 10, 20)


def short_date(value):
    day = date.fromisoformat(str(value)[:10])
    return f'{day.day} {day:%b}'


def counted(number, noun):
    return f'{number} {noun}' if number == 1 else f'{number} {noun}s'


def preview(text):
    text = ' '.join(text.split())
    return text if len(text) <= PREVIEW_CHARS else text[:PREVIEW_CHARS - 1].rstrip() + '…'


def notice(owner, kind, section, title, body, action_label, link, dedupe_key):
    return {'account_id': owner, 'kind': kind, 'section': section, 'title': title, 'body': body,
            'action_label': action_label, 'link': link, 'dedupe_key': dedupe_key}


def week_ready(owner, row, week_start, now):
    """The notice for a week the week agent planned and saved, or None when the week is not in the saved row."""
    state = planner_state(row)
    outline = state.get('outline_active') or {}
    block = next((item for item in state.get('week_blocks') or [] if item['week_start'] == week_start), None)
    if not block or not state.get('active') or not outline.get('id'):
        return None
    starts = sorted(str(item['week_start']) for item in outline.get('weeks') or [])
    start, last = block['start_date'], (date.fromisoformat(block['end_exclusive']) - timedelta(days=1)).isoformat()
    sessions = sum(start <= item['date'] <= last for item in session_views(copy.deepcopy(state['active']), now))
    title = f'Week {starts.index(week_start) + 1} is ready' if week_start in starts else 'Your next week is ready'
    body = f'Pip planned {counted(sessions, "session")} for {short_date(start)} to {short_date(last)}.'
    return notice(owner, 'week_ready', 'roadmap', title, body, 'Open week', f'/roadmap?view=week&date={start}',
                  f'roadmap:week-ready:{outline["id"]}:{week_start}')


def adviser_reply(owner, row, operation_id):
    reply = next((item for item in row['messages'] if item['id'] == operation_id + ':reply'), None)
    if not reply or not reply['content'].strip():
        return None
    return notice(owner, 'pip_reply', 'pip_chats', 'Pip replied', preview(reply['content']), 'Open chat', '/roadmap?chat=1',
                  f'roadmap:adviser-reply:{reply["id"]}')


def backlog(owner, state, plan, sessions, now):
    """Notice once a week when missed sessions first appear and again as they reach each step in BACKLOG_STEPS."""
    missed = [item for item in sessions if item['missed']]
    outline = state.get('outline_active') or {}
    if not missed or not plan or not outline.get('id'):
        return None
    step = max(size for size in BACKLOG_STEPS if size <= len(missed))
    capacity = calendar(plan, now)
    week = capacity.week(capacity.today).isoformat()
    since = min(item['date'] for item in missed)
    return notice(owner, 'missed_sessions', 'roadmap', f'{counted(len(missed), "session")} in your backlog', f'Missed since {short_date(since)}.',
                  'Reschedule', '/roadmap?view=backlog', f'roadmap:backlog:{outline["id"]}:{week}:{step}')


def after_operation(app, owner, pending, row):
    """The notice for a finished background operation: a planned first or next week, or an adviser reply."""
    body = pending.get('body') or {}
    if pending['kind'] == 'week_generate' and not body.get('revision'):
        return week_ready(owner, row, body['week_start'], app.state.clock())
    if pending['kind'] == 'message':
        return adviser_reply(owner, row, pending['id'])
    return None
