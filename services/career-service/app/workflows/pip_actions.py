"""Carry out the actions Pip's model asked for through the Roadmap and Jobs APIs with the owner's bearer."""
import logging
from datetime import date
from http import HTTPStatus
from uuid import NAMESPACE_URL, uuid5
import httpx
from app.clients.owner_api import UpstreamRejected
from app.schemas.pip import MAX_SUMMARY_CHARS, PipActionResult
from app.workflows.pip_context import clip

logger = logging.getLogger('uvicorn.error.pip_actions')

DEFAULT_DURATION_MINUTES = 45
MIN_FREE_TIME_MINUTES = 5
UPSTREAM_ERRORS = (httpx.HTTPError, httpx.InvalidURL, httpx.StreamError, TimeoutError, ValueError, KeyError, TypeError)
REJECTED = 'elo couldn’t accept that change.'
UNCONFIRMED = {'roadmap': 'I couldn’t confirm the change. Check your Roadmap before trying again.',
    'jobs': 'I couldn’t confirm the change. Check your saved jobs before trying again.'}


class ActionFailed(Exception):
    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


def parsed_day(text):
    if text is None:
        raise ActionFailed('I need a date for it.')
    try:
        return date.fromisoformat(text)
    except ValueError:
        raise ActionFailed('that isn’t a valid date.') from None


def spoken(day):
    return f'{day:%a} {day.day} {day:%b}'


def when(day, start_time):
    return f'{spoken(day)} at {start_time}' if start_time else f'{spoken(day)}, any time'


class ActionRun:
    def __init__(self, request, owner, facts, message_id):
        self.roadmap, self.jobs = request.app.state.roadmap, request.app.state.jobs
        self.token = request.headers.get('authorization', '')
        self.seed = f'{owner}:pip:{message_id}'
        self.version = facts.roadmap_version
        self.sessions = {item['id']: item for item in facts.sessions}
        self.applications = {item['id']: dict(item) for item in facts.applications}
        self.kinds = {
            'add_task': (self.add_task, 'add', 'roadmap'),
            'plan_task': (self.plan_task, 'plan', 'roadmap'),
            'move_task': (self.move_task, 'move', 'roadmap'),
            'remove_task': (self.remove_task, 'remove', 'roadmap'),
            'complete_task': (self.complete_task, 'finish', 'roadmap'),
            'skip_task': (self.skip_task, 'skip', 'roadmap'),
            'application_status': (self.application_status, 'update', 'jobs'),
        }

    async def carry_out(self, index, action):
        handler, verb, service = self.kinds[action.kind]
        subject = self.subject(action)
        verbatim = False
        try:
            summary, status = await handler(action, str(uuid5(NAMESPACE_URL, f'{self.seed}:{index}'))), 'done'
        except ActionFailed as error:
            reason, status = error.reason, 'failed'
        except UpstreamRejected as error:
            logger.warning('pip_action_rejected kind=%s status=%s', action.kind, error.status)
            reason, status = error.detail or REJECTED, 'failed'
            verbatim = action.kind == 'plan_task' and error.status == HTTPStatus.PAYMENT_REQUIRED and bool(error.detail)
        except UPSTREAM_ERRORS as error:
            logger.warning('pip_action_failed kind=%s error_type=%s', action.kind, type(error).__name__)
            reason, status = UNCONFIRMED[service], 'failed'
        if status == 'failed':
            summary = reason if verbatim else f'Couldn’t {verb} {subject}: {reason}'
        return PipActionResult(kind=action.kind, status=status, summary=summary[:MAX_SUMMARY_CHARS], service=service)

    def subject(self, action):
        if action.kind == 'application_status':
            found = self.applications.get(action.application_id)
            return f'your application for “{found["title"]}” at {found["company"]}' if found else 'that application'
        if action.kind == 'add_task':
            return f'“{clip(action.title)}”' if action.title else 'a task'
        if action.kind == 'plan_task':
            return 'that'
        found = self.sessions.get(action.session_id)
        return f'“{found["title"]}”' if found else 'that task'

    def require_roadmap(self):
        if self.version is None:
            raise ActionFailed('I couldn’t read your roadmap just now.')

    def session(self, action):
        self.require_roadmap()
        found = self.sessions.get(action.session_id)
        if found is None:
            raise ActionFailed('it isn’t among your upcoming or missed sessions.')
        return found

    async def free_start(self, day, minutes, session_id=None):
        try:
            times = await self.roadmap.free_times(self.token, max(minutes, MIN_FREE_TIME_MINUTES), session_id)
            return next((item['starts'][0] for item in times['days'] if item['date'] == day.isoformat() and item['starts']),
                None)
        except UPSTREAM_ERRORS as error:
            logger.warning('pip_free_times_failed error_type=%s', type(error).__name__)
            raise ActionFailed('I couldn’t check your free times just now.') from None

    async def change(self, operation, mutation_id, body):
        workspace = await self.roadmap.change(self.token, operation,
            {'expected_version': self.version, 'mutation_id': mutation_id, **body})
        self.version = workspace['version']
        return workspace

    async def add_task(self, action, mutation_id):
        self.require_roadmap()
        if not action.title:
            raise ActionFailed('I need a title for it.')
        day = parsed_day(action.date)
        minutes = action.duration_minutes or DEFAULT_DURATION_MINUTES
        start = action.start_time or await self.free_start(day, minutes)
        await self.change('sessions/add', mutation_id, {'session': {'title': action.title,
            'completion_criterion': action.completion_criterion or '', 'skills': action.skills,
            'date': day.isoformat(), 'start_time': start, 'duration_minutes': minutes}})
        return f'Added “{clip(action.title)}” on {when(day, start)}.'

    async def plan_task(self, action, mutation_id):
        self.require_roadmap()
        if not action.request:
            raise ActionFailed('I need to know what to plan.')
        days = sorted({parsed_day(text) for text in action.dates})
        planned = await self.change('tasks/curate', mutation_id,
            {'request': action.request, 'dates': [day.isoformat() for day in days]})
        message = ' '.join(str(planned.get('message') or '').split())
        if not planned['curated']:
            raise ActionFailed(message or 'no task was planned.')
        return message or 'Planned ' + ', '.join(
            f'“{clip(task["title"])}” on {when(parsed_day(task["date"]), task["start_time"])}'
            for task in planned['curated']) + '.'

    async def move_task(self, action, mutation_id):
        session = self.session(action)
        day = parsed_day(action.date)
        start = action.start_time or await self.free_start(day, session['duration_minutes'], session['id'])
        if start is None:
            raise ActionFailed(f'I found no free time on {spoken(day)}. Tell me a start time.')
        await self.change('sessions/move', mutation_id,
            {'moves': [{'session_id': session['id'], 'date': day.isoformat(), 'start_time': start}]})
        return f'Moved “{session["title"]}” to {when(day, start)}.'

    async def remove_task(self, action, mutation_id):
        session = self.session(action)
        await self.change('tasks/remove', mutation_id, {'task_id': session['task_id']})
        return f'Removed “{session["title"]}” from your roadmap.'

    async def complete_task(self, action, mutation_id):
        session = self.session(action)
        await self.change('tasks/status', mutation_id,
            {'task_id': session['task_id'], 'status': 'completed', 'session_id': session['id']})
        return f'Marked “{session["title"]}” as done.'

    async def skip_task(self, action, mutation_id):
        session = self.session(action)
        await self.change('sessions/skip', mutation_id, {'session_id': session['id']})
        return f'Skipped the missed session “{session["title"]}”.'

    async def application_status(self, action, _mutation_id):
        application = self.applications.get(action.application_id)
        if application is None:
            raise ActionFailed('it isn’t among your open applications.')
        if action.status is None:
            raise ActionFailed('I need the new status.')
        saved = await self.jobs.set_status(self.token, application['id'], application['version'], action.status)
        application['version'] = saved['version']
        return f'Updated your application for “{application["title"]}” at {application["company"]} to {action.status}.'


async def run(request, owner, actions, facts, message_id):
    """Run the actions in order; a failed one does not stop the rest."""
    turn = ActionRun(request, owner, facts, message_id)
    return [await turn.carry_out(index, action) for index, action in enumerate(actions)]
