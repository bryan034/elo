from app.workflows.operations import Pending


async def settled(jobs, accepted):
    identifier = accepted if isinstance(accepted, str) else accepted['operation_id']
    task = jobs.tasks.get(identifier)
    if task is not None: await task
    return Pending.from_record(jobs.store.rows[identifier])
