import asyncio
import time

from elo_shared.leases import leased, leased_thread


def test_a_lease_is_renewed_while_work_runs_and_stops_afterwards():
    renewals = []

    async def renew():
        renewals.append(1)
        if len(renewals) == 1: raise RuntimeError('synthetic')

    async def run():
        async with leased(renew, 0.04):
            await asyncio.sleep(0.08)
        count = len(renewals)
        await asyncio.sleep(0.05)
        return count

    count = asyncio.run(run())
    assert count >= 2 and len(renewals) == count


def test_a_threaded_lease_is_renewed_while_work_blocks():
    renewals = []
    with leased_thread(lambda: renewals.append(1), 0.04):
        time.sleep(0.08)
    count = len(renewals)
    time.sleep(0.05)
    assert count >= 2 and len(renewals) == count
