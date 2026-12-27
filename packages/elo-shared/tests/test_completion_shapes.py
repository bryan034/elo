import asyncio

import httpx
import pytest
from pydantic import BaseModel

from elo_shared.runtime import Model, Problem


class Reply(BaseModel):
    reply: str


@pytest.mark.parametrize('envelope, attempts', [
    ([], 2), ({'choices': {}}, 2), ({'choices': []}, 2), ({'choices': [None]}, 2),
    ({'choices': ['missing']}, 2), ({'choices': [{}]}, 1),
    ({'choices': [{'finish_reason': 'stop', 'message': None}]}, 2),
    ({'choices': [{'finish_reason': 'stop', 'message': {'content': []}}]}, 2),
])
def test_invalid_success_envelope_maps_to_model_output(monkeypatch, envelope, attempts):
    requests = []

    def complete(request):
        requests.append(request)
        return httpx.Response(200, json=envelope)

    async def check():
        async with httpx.AsyncClient(transport=httpx.MockTransport(complete), trust_env=False) as http:
            with pytest.raises(Problem) as error:
                await Model(http, 'ASSESSMENT').generate(Reply, 'Return one JSON reply.', {'topic': 'SQL'})
            assert (error.value.status, error.value.code) == (502, 'model_output')
            assert len(requests) == attempts

    monkeypatch.setenv('OPENROUTER_API_KEY', 'offline-synthetic')
    asyncio.run(check())
