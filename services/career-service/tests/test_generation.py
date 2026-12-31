import asyncio
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from app.ai.errors import AIError
from app.api.v1.generation import shared_generation
from app.workflows.current import goal_revision


@pytest.mark.parametrize('replacement', [None, SimpleNamespace(id='other', version=1), SimpleNamespace(id='goal', version=2)])
def test_goal_revision_rechecks_the_owner_before_retry(replacement):
    goal = SimpleNamespace(id='goal', version=1)
    store = Mock()
    store.current.side_effect = [{'goal': goal}, {'goal': replacement}]
    app = SimpleNamespace(state=SimpleNamespace(goal_store=store))
    revision, current = goal_revision(app, 'owner', goal)
    assert asyncio.run(current()) == revision == 'goal:1'
    with pytest.raises(AIError, match='stale_input') as error:
        asyncio.run(current())
    assert error.value.retryable
    store.current.assert_called_with('owner')


def test_cancelling_a_waiter_keeps_shared_work_until_completion():
    async def scenario():
        pending = {}
        started = asyncio.Event()
        finish = asyncio.Event()
        calls = []

        async def generate(value):
            calls.append(value)
            started.set()
            await finish.wait()
            return value

        key = ('owner', 'goal', 1)
        first = asyncio.create_task(shared_generation(pending, key, generate, 'first'))
        await started.wait()
        first.cancel()
        with pytest.raises(asyncio.CancelledError):
            await first
        finish.set()
        assert await shared_generation(pending, key, generate, 'second') == 'first'
        assert calls == ['first']
        assert not pending
        assert await shared_generation(pending, key, generate, 'third') == 'third'

    asyncio.run(scenario())
