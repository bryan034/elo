"""Bounded owner-authenticated JSON reads and writes against other elo services."""
import asyncio
import json
from http import HTTPStatus

WRITE_TIMEOUT_SECONDS = 15
MAX_ERROR_BYTES = 16 * 1024
DETAIL_LIMIT = 300


class UpstreamRejected(Exception):
    """A non-2xx answer to a write; `detail` is the service's own explanation, if it gave one."""
    def __init__(self, status, detail):
        super().__init__(f'Upstream write failed with HTTP {status}.')
        self.status, self.detail = status, detail


async def bounded_body(response, limit):
    body = bytearray()
    async for chunk in response.aiter_bytes():
        if len(body) + len(chunk) > limit:
            raise ValueError('Upstream response exceeded its size limit.')
        body.extend(chunk)
    return body


async def error_detail(response):
    try:
        detail = json.loads(await bounded_body(response, MAX_ERROR_BYTES)).get('detail')
    except (ValueError, AttributeError):
        return None
    return ' '.join(detail.split())[:DETAIL_LIMIT] if isinstance(detail, str) else None


async def read_json(client, path, token, *, limit, params=None):
    """Raise ValueError for any status other than 200 or a body over the limit."""
    async with client.stream('GET', path, params=params, headers={'Authorization': token}, follow_redirects=False) as response:
        if response.status_code != HTTPStatus.OK:
            raise ValueError(f'Upstream read failed with HTTP {response.status_code}.')
        body = await bounded_body(response, limit)
    return json.loads(body)


async def send_json(client, method, path, token, payload, *, limit, timeout=WRITE_TIMEOUT_SECONDS):
    """Raise UpstreamRejected for a non-2xx status and ValueError for a body over the limit."""
    async with asyncio.timeout(timeout):
        async with client.stream(method, path, json=payload, headers={'Authorization': token}, follow_redirects=False,
                timeout=timeout) as response:
            if not response.is_success:
                raise UpstreamRejected(response.status_code, await error_detail(response))
            body = await bounded_body(response, limit)
    return json.loads(body)
