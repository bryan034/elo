"""Development-only sample data: run a service's real operation with canned model answers instead of a provider call."""
import asyncio
from contextvars import ContextVar
from uuid import uuid4

from elo_shared.runtime import Problem, begin, launch
from starlette.concurrency import run_in_threadpool

SAMPLE = ContextVar('elo_dev_sample', default=False)
PAUSE_SECONDS = 1.5


class SampleModel:
    """Answers with `respond(schema, context)` after a short pause inside a sample run; every other call reaches the wrapped model."""

    def __init__(self, model, respond):
        self.model, self.respond = model, respond

    @property
    def configured(self):
        return True if SAMPLE.get() else self.model.configured

    async def generate(self, schema, instructions, context, *args, **options):
        if SAMPLE.get():
            await asyncio.sleep(PAUSE_SECONDS)
            return schema.model_validate(self.respond(schema, context))
        return await self.model.generate(schema, instructions, context, *args, **options)

    def __getattr__(self, name):
        return getattr(self.model, name)


async def run_sample(app, account, body, kind, worker, respond, *begin_options):
    """Begin `kind` for the owner and start its worker with the model answering from `respond`. Returns without waiting for it."""
    if not isinstance(app.state.model, SampleModel):
        app.state.model = SampleModel(app.state.model, respond)
    if len(app.state.tasks) >= 12:
        raise Problem('The service is busy. Retry the sample data shortly.', 503, 'operation_capacity')
    owner = account['id']
    row = await run_in_threadpool(begin, app.state.store, owner, body, kind, *begin_options)
    marker = SAMPLE.set(True)
    try:
        launch(app, owner, account['token'], worker)
    finally:
        SAMPLE.reset(marker)
    return row


def sample_mutation(row, **fields):
    return {'expected_version': row['version'], 'mutation_id': str(uuid4()), **fields}
