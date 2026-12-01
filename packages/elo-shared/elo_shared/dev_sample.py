"""Development-only sample data: run a service's real operation with canned model answers instead of a provider call."""
import asyncio
from contextvars import ContextVar
from uuid import uuid4

from elo_shared.runtime import Problem, begin, launch
from starlette.concurrency import run_in_threadpool

SAMPLE = ContextVar('elo_dev_sample', default=False)


class SampleModel:
    """Answers with `respond(schema, context)` inside a sample run; every other call reaches the wrapped model."""

    def __init__(self, model, respond):
        self.model, self.respond = model, respond

    @property
    def configured(self):
        return True if SAMPLE.get() else self.model.configured

    async def generate(self, schema, instructions, context, *args, **options):
        if SAMPLE.get():
            return schema.model_validate(self.respond(schema, context))
        return await self.model.generate(schema, instructions, context, *args, **options)

    def __getattr__(self, name):
        return getattr(self.model, name)


async def run_sample(app, account, body, kind, worker, respond, *begin_options):
    """Begin `kind` for the owner and wait for its worker while the model answers from `respond`."""
    if not isinstance(app.state.model, SampleModel):
        app.state.model = SampleModel(app.state.model, respond)
    owner = account['id']
    row = await run_in_threadpool(begin, app.state.store, owner, body, kind, *begin_options)
    if not row.get('pending'):
        return await run_in_threadpool(app.state.store.load, owner)
    identifier = row['pending']['id']
    marker = SAMPLE.set(True)
    try:
        launch(app, owner, account['token'], worker)
    finally:
        SAMPLE.reset(marker)
    task = app.state.tasks.get(owner)
    if task is None:
        raise Problem('Another operation is running. Retry the sample data shortly.', 409, 'operation_pending')
    await asyncio.shield(task)
    row = await run_in_threadpool(app.state.store.load, owner)
    operation = row.get('last_operation') or {}
    if operation.get('id') != identifier or operation.get('status') != 'succeeded':
        error = operation.get('error') or {}
        raise Problem(error.get('detail') or 'The sample operation did not finish.', 502, error.get('code') or 'sample_failed')
    return row


def sample_mutation(row, **fields):
    return {'expected_version': row['version'], 'mutation_id': str(uuid4()), **fields}
