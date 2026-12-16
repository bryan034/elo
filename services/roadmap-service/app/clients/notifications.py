"""Best-effort in-app notifications through the Notification service's private create route."""
import asyncio
import logging
import os
from collections import OrderedDict

import httpx

logger = logging.getLogger('uvicorn.error.roadmap_notifications')

PATH = '/internal/v1/notifications'
TIMEOUT_SECONDS = 2
REMEMBERED_KEYS = 4096


class Notifications:
    """Sends once per (account, dedupe key) per process; failures are logged and dropped. A blank token sends nothing."""

    def __init__(self, client, url=None, token=None):
        self.client = client
        base = url if url is not None else os.getenv('NOTIFICATION_SERVICE_URL', 'http://notification-service:8000')
        self.url = base.rstrip('/') + PATH
        self.token = (token if token is not None else os.getenv('NOTIFICATION_INTERNAL_TOKEN', '')).strip()
        self.sent = OrderedDict()
        self.running = set()

    async def send(self, notice):
        if not self.token or notice is None:
            return
        key = (notice['account_id'], notice['dedupe_key'])
        if key in self.sent:
            return
        try:
            response = await self.client.post(self.url, json=notice, headers={'X-Notification-Token': self.token},
                                              timeout=TIMEOUT_SECONDS, follow_redirects=False)
        except httpx.HTTPError as error:
            logger.warning('notification_failed error_type=%s', type(error).__name__)
            return
        if response.status_code not in (200, 201, 204):
            logger.warning('notification_rejected status=%s', response.status_code)
            return
        self.sent[key] = None
        if len(self.sent) > REMEMBERED_KEYS:
            self.sent.popitem(last=False)

    def later(self, notice):
        """Send without waiting, off the request path."""
        if not self.token or notice is None:
            return
        task = asyncio.create_task(self.send(notice))
        self.running.add(task)
        task.add_done_callback(self.running.discard)

    async def drain(self):
        await asyncio.gather(*self.running, return_exceptions=True)
