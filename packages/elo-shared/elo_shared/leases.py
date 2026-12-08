"""Renew a lease while work with no time limit runs, so no other worker takes it over."""
import asyncio
import logging
import threading
from contextlib import asynccontextmanager, contextmanager

log = logging.getLogger('uvicorn.error')
FAILED = 'Lease renewal failed'


@asynccontextmanager
async def leased(renew, seconds):
    async def beat():
        while True:
            await asyncio.sleep(seconds / 4)
            try: await renew()
            except Exception: log.warning(FAILED)
    task = asyncio.create_task(beat())
    try: yield
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


@contextmanager
def leased_thread(renew, seconds):
    stopped = threading.Event()
    def beat():
        while not stopped.wait(seconds / 4):
            try: renew()
            except Exception: log.warning(FAILED)
    worker = threading.Thread(target=beat, daemon=True)
    worker.start()
    try: yield
    finally:
        stopped.set()
        worker.join()
