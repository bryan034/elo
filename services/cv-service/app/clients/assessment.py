"""Tell Assessment that the owner's CV inputs changed, without ever affecting the user's write."""
import asyncio
from contextvars import ContextVar
import logging

logger = logging.getLogger(__name__)
INPUTS_CHANGED_PATH = '/internal/v1/assessments/inputs-changed'
_current: ContextVar['ChangeBatch | None'] = ContextVar('assessment_change_batch', default=None)


class AssessmentNotifier:
    def __init__(self, client, coalesce_seconds=0.1):
        self.client, self.coalesce_seconds = client, coalesce_seconds
        self.tasks = set()
        self._closed = False

    async def notify(self, authorization):
        try:
            async with asyncio.timeout(2):
                response = await self.client.post(INPUTS_CHANGED_PATH, json={'source': 'cv'},
                                                  headers={'Authorization': authorization})
            if response.status_code != 202:
                logger.warning('Assessment inputs-changed notification rejected status=%s', response.status_code)
        except Exception as exc:
            logger.warning('Assessment inputs-changed notification failed reason=%s', type(exc).__name__)

    def send(self, authorization):
        if self._closed:
            return
        task = asyncio.create_task(self.notify(authorization))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    async def close(self):
        self._closed = True
        tasks = list(self.tasks)
        for task in tasks: task.cancel()
        if tasks: await asyncio.gather(*tasks, return_exceptions=True)


class ChangeBatch:
    """Coalesces committed changes made with one owner's bearer into one notification per burst."""

    def __init__(self, notifier, authorization, loop):
        self.notifier, self.authorization, self.loop = notifier, authorization, loop
        self.handle = None

    def mark(self):
        try: self.loop.call_soon_threadsafe(self._arm)
        except RuntimeError: pass

    def _arm(self):
        if self.handle is None: self.handle = self.loop.call_later(self.notifier.coalesce_seconds, self._fire)

    def _fire(self):
        self.handle = None
        self.notifier.send(self.authorization)


def inputs_changed():
    """Record a committed change to Assessment's CV inputs; a no-op outside an authenticated request."""
    batch = _current.get()
    if batch is not None: batch.mark()


class NotifyOnChange:
    """ASGI middleware that binds the caller's bearer so commits made during (or spawned by) the request notify Assessment."""

    def __init__(self, app): self.app = app

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http': return await self.app(scope, receive, send)
        notifier = getattr(scope['app'].state, 'assessment_notifier', None)
        authorization = dict(scope.get('headers', [])).get(b'authorization')
        if notifier is None or not authorization:
            return await self.app(scope, receive, send)
        token = _current.set(ChangeBatch(notifier, authorization.decode('latin-1'), asyncio.get_running_loop()))
        try: await self.app(scope, receive, send)
        finally: _current.reset(token)


class ChangeRecordingRepository:
    """Wraps the CV repository so every committed visible change marks Assessment's inputs as changed."""

    def __init__(self, repository): self.repository = repository

    def __getattr__(self, name): return getattr(self.repository, name)

    def insert(self, document):
        saved = self.repository.insert(document)
        if saved == document: inputs_changed()
        return saved

    def replace(self, previous, document):
        saved = self.repository.replace(previous, document)
        if document.get('version') != previous.get('version'): inputs_changed()
        return saved

    def select(self, previous, document):
        saved = self.repository.select(previous, document)
        if document.get('selected_cv_id') != previous.get('selected_cv_id') or document.get('version') != previous.get('version'):
            inputs_changed()
        return saved
