"""Best-effort live account facts for Pip, read from their owning services with the owner's bearer."""
import asyncio
import logging
from collections import Counter
from dataclasses import replace
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from starlette.concurrency import run_in_threadpool
from app.confirmation.service import CvConfirmationService
from app.domain.pip_pages import PipFacts

logger = logging.getLogger('uvicorn.error.pip_context')

DEFAULT_TIME_ZONE = 'Asia/Singapore'
READ_TIMEOUT_SECONDS = 4
SUMMARY_LIMIT = 2500
VALUE_LIMIT = 80
LISTED_SKILLS = 12
LISTED_SESSIONS = 5
LISTED_APPLICATIONS = 4
ACTIONABLE_SESSIONS = 40
RESERVED_MISSED_SESSIONS = 15
ACTIONABLE_AHEAD = timedelta(days=13)
ACTIONABLE_APPLICATIONS = 40
CLOSED_APPLICATIONS = frozenset({'rejected', 'withdrawn'})


def time_zone_for(name):
    if name:
        try:
            ZoneInfo(name)
            return name
        except (ZoneInfoNotFoundError, ValueError, OSError):
            pass
    return DEFAULT_TIME_ZONE


def clip(value):
    return ' '.join(str(value).split())[:VALUE_LIMIT]


def yes_no(value):
    return 'yes' if value else 'no'


async def goal_facts(store, owner):
    if store is None:
        raise LookupError('Career storage is not configured.')

    def read():
        return store.current(owner)['goal'], CvConfirmationService(store).view(owner)['confirmed']

    goal, confirmed = await run_in_threadpool(read)
    if goal is None:
        return {'has_goal': False}, ['Career goal: none saved.']
    title = clip(f'{goal.role} at {goal.company}' if goal.company else goal.role)
    lines = [f'Career goal: {title}. Confirmed for the CV review: {yes_no(confirmed)}.']
    if goal.skills:
        lines.append('Goal skills: ' + ', '.join(clip(skill.name) for skill in goal.skills[:LISTED_SKILLS]) + '.')
    return {'has_goal': True}, lines


async def cv_facts(client, token):
    has_cv, review_needed = await client.overview(token)
    if not has_cv:
        return {'has_cv': False}, ['CV: none uploaded.']
    if review_needed is None:
        review = 'Selected CV review status: unknown.'
    elif review_needed:
        review = 'Selected CV still needs review: yes.'
    else:
        review = 'Selected CV review is complete for the current version.'
    return {'has_cv': True, 'cv_review_needed': review_needed}, [f'CV: saved. {review}']


def skill_lines(context):
    levels = context.get('skill_levels') or []
    unrated = context.get('unrated_skills')
    lines = [] if unrated is None else [f'Goal skills without a level yet: {int(unrated)}.']
    if levels:
        lines.append('Skill levels (current of target): ' + ', '.join(
            f'{clip(skill["name"])} {"unrated" if skill.get("level") is None else skill["level"]}'
            + ('' if skill.get('target') is None else f' of {skill["target"]}') for skill in levels[:LISTED_SKILLS]) + '.')
    return lines


def session_line(session):
    state = 'done' if session['status'] == 'completed' else 'missed' if session['missed'] else 'to do'
    return f'- {session["start_time"] or "any time"} {clip(session["title"])} ({session["duration_minutes"]} min, {state})'


def actionable_sessions(sessions, today):
    first, last = today.isoformat(), (today + ACTIONABLE_AHEAD).isoformat()
    upcoming = sorted((item for item in sessions if first <= item['date'] <= last),
        key=lambda item: (item['date'], item['start_time'] or '~'))
    missed = sorted((item for item in sessions if item['date'] < first and item['missed'] and item['status'] != 'completed'),
        key=lambda item: item['date'])
    upcoming = upcoming[:ACTIONABLE_SESSIONS - min(len(missed), RESERVED_MISSED_SESSIONS)]
    missed = missed[-(ACTIONABLE_SESSIONS - len(upcoming)):]
    return tuple({'id': item['id'], 'task_id': item['task_id'], 'title': clip(item['title']), 'date': item['date'],
        'start_time': item['start_time'], 'duration_minutes': item['duration_minutes'],
        'status': 'completed' if item['status'] == 'completed' else 'missed' if item['missed'] else 'scheduled'}
        for item in (*missed, *upcoming))


def actionable(facts):
    """The only sessions and applications Pip may act on, as the model sees them."""
    return {'sessions': [{key: value for key, value in item.items() if key != 'task_id'} for item in facts.sessions],
        'applications': list(facts.applications)}


async def roadmap_facts(client, token, zone, today):
    workspace = await client.workspace(token, zone)
    planner = workspace['planner']
    context = workspace.get('context') or {}
    facts = {'unrated_skills': context.get('unrated_skills'), 'roadmap_version': workspace['version']}
    if planner['active'] is None:
        return {**facts, 'has_roadmap': False}, ['Roadmap: none created yet.', *skill_lines(context)]
    sessions = planner['active_sessions']
    todays = sorted((item for item in sessions if item['date'] == today.isoformat()), key=lambda item: item['start_time'] or '~')
    still_open = [item for item in todays if item['status'] != 'completed']
    missed = sum(1 for item in sessions if item['missed'] and item['status'] != 'completed')
    target = planner['config'].get('target_date') or planner['runway']['resolved'].get('target_date')
    lines = [f'Roadmap: active. Target date: {clip(target) if target else "not set"}. Missed sessions: {missed}.',
        'Today’s study sessions:' if todays else 'Today’s study sessions: none.',
        *(session_line(item) for item in todays[:LISTED_SESSIONS]), *skill_lines(context)]
    return {**facts, 'has_roadmap': True, 'sessions': actionable_sessions(sessions, today),
        'open_sessions_today': len(still_open), 'missed_sessions': missed,
        'next_session_today': clip(still_open[0]['title']) if still_open else None}, lines


def application_line(item):
    snapshot = item['snapshot']
    dates = ''.join(f', {label} {item[key]}' for key, label in (('deadline', 'deadline'), ('follow_up_at', 'follow up'))
        if item.get(key))
    return f'- {clip(snapshot["title"])} at {clip(snapshot["company"])} ({item["status"]}{dates})'


async def application_facts(client, token):
    items = await client.applications(token)
    still_open = [item for item in items if item['status'] not in CLOSED_APPLICATIONS]
    if not items:
        return {'open_applications': 0}, ['Job applications: none tracked.']
    counts = ', '.join(f'{count} {status}' for status, count in Counter(item['status'] for item in items).items())
    listed = tuple({'id': item['id'], 'title': clip(item['snapshot']['title']), 'company': clip(item['snapshot']['company']),
        'status': item['status'], 'version': item['version']} for item in still_open[:ACTIONABLE_APPLICATIONS])
    return {'open_applications': len(still_open), 'applications': listed}, [f'Job applications tracked: {counts}.',
        *(application_line(item) for item in still_open[:LISTED_APPLICATIONS])]


async def gather_facts(request, owner, account_type, time_zone):
    """Return the facts and a plain-text summary; a failed read leaves its facts unknown."""
    state = request.app.state
    token = request.headers.get('authorization', '')
    zone = time_zone_for(time_zone)
    today = datetime.now(ZoneInfo(zone)).date()
    reads = {'Career goal': goal_facts(state.goal_store, owner), 'CV': cv_facts(state.cv, token),
        'Roadmap': roadmap_facts(state.roadmap, token, zone, today), 'Job applications': application_facts(state.jobs, token)}
    results = await asyncio.gather(*(asyncio.wait_for(read, READ_TIMEOUT_SECONDS) for read in reads.values()),
        return_exceptions=True)
    facts = PipFacts(today=today, is_premium=account_type == 'premium')
    lines = [f'Today: {today:%A} {today.isoformat()} ({zone}).', f'Plan: {"Premium" if facts.is_premium else "Free"}.']
    for section, result in zip(reads, results):
        if isinstance(result, BaseException):
            logger.warning('pip_context_unavailable section=%s error_type=%s', section.replace(' ', '_'), type(result).__name__)
            lines.append(f'{section}: unknown, it could not be read just now.')
            continue
        values, added = result
        facts = replace(facts, **values)
        lines.extend(added)
    return facts, '\n'.join(lines)[:SUMMARY_LIMIT]
