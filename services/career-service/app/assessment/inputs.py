"""Collect committed changes to the data `GET /api/v1/career/assessment-input` returns.

Each authenticated request binds one collector holding the owner's bearer exactly as received. Changes
committed while the request runs send one notification after its response; changes committed later by
background work the request started send one notification each. Work started without a request has no
bearer and sends nothing; Assessment refreshes when the owner next reads it.
"""
import asyncio
import threading
from contextlib import suppress
from contextvars import ContextVar
from starlette.datastructures import Headers

collector = ContextVar('assessment_input_changes', default=None)


class Changes:
    def __init__(self, token, notify, loop):
        self.token, self.notify, self.loop = token, notify, loop
        self.lock = threading.Lock()
        self.open, self.changed = True, False

    def mark(self):
        with self.lock:
            if self.open:
                self.changed = True
                return
        with suppress(RuntimeError):
            self.loop.call_soon_threadsafe(self.notify, self.token)

    def close(self):
        with self.lock:
            self.open, changed = False, self.changed
        if changed: self.notify(self.token)


def inputs_changed():
    """Call after a write that changed Assessment's Career inputs has committed."""
    changes = collector.get()
    if changes is not None: changes.mark()


class AssessmentInputChanges:
    def __init__(self, app): self.app = app

    async def __call__(self, scope, receive, send):
        client = getattr(scope['app'].state, 'assessment', None) if scope['type'] == 'http' and 'app' in scope else None
        token = Headers(scope=scope).get('authorization') if client is not None else None
        if not token:
            return await self.app(scope, receive, send)
        changes = Changes(token, client.schedule, asyncio.get_running_loop())
        bound = collector.set(changes)
        try:
            await self.app(scope, receive, send)
        finally:
            collector.reset(bound)
            changes.close()
