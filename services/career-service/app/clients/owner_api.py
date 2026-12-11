"""Bounded owner-authenticated JSON reads from other elo services."""
import json
from http import HTTPStatus


async def read_json(client, path, token, *, limit, params=None):
    """Raise ValueError for any status other than 200 or a body over the limit."""
    async with client.stream('GET', path, params=params, headers={'Authorization': token}, follow_redirects=False) as response:
        if response.status_code != HTTPStatus.OK:
            raise ValueError(f'Upstream read failed with HTTP {response.status_code}.')
        body = bytearray()
        async for chunk in response.aiter_bytes():
            if len(body) + len(chunk) > limit:
                raise ValueError('Upstream response exceeded its size limit.')
            body.extend(chunk)
    return json.loads(body)
