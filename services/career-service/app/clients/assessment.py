"""Tell Assessment that Career inputs it reads changed; failures never reach the user's request."""
import asyncio
import logging
from http import HTTPStatus
import httpx

logger = logging.getLogger('uvicorn.error.assessment')
INPUTS_CHANGED = '/internal/v1/assessments/inputs-changed'
TIMEOUT_SECONDS = 2


class AssessmentClient:
    def __init__(self, client):
        self.client = client
        self.tasks = set()

    async def inputs_changed(self, token):
        try:
            response = await self.client.post(INPUTS_CHANGED, json={'source': 'career'},
                headers={'Authorization': token}, timeout=TIMEOUT_SECONDS)
            if response.status_code != HTTPStatus.ACCEPTED:
                logger.warning('assessment_inputs_changed_rejected status=%s', response.status_code)
        except httpx.HTTPError as error:
            logger.warning('assessment_inputs_changed_failed error_type=%s', type(error).__name__)

    def schedule(self, token):
        task = asyncio.create_task(self.inputs_changed(token))
        self.tasks.add(task)
        task.add_done_callback(self.finished)

    def finished(self, task):
        self.tasks.discard(task)
        if not task.cancelled() and task.exception() is not None:
            logger.warning('assessment_inputs_changed_failed error_type=%s', type(task.exception()).__name__)

    async def close(self):
        await asyncio.gather(*self.tasks, return_exceptions=True)
