import asyncio


async def shared_generation(pending, key, generate, *args):
    task = pending.get(key)
    if task is None:
        task = asyncio.create_task(generate(*args))
        pending[key] = task

        def finished(completed):
            pending.pop(key)
            if not completed.cancelled():
                completed.exception()

        task.add_done_callback(finished)
    return await asyncio.shield(task)
