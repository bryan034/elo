"""OpenAI SDK transport with bounded bodies and caller-owned retry policy.

Closing the SDK wrapper does not close the application-owned HTTP client.
"""
from contextlib import asynccontextmanager, contextmanager
from elo_shared.model_telemetry import Measurement
from elo_shared.pii import mask_model_payload
import json
import os
from urllib.parse import urlsplit

import httpx
from openai import OpenAI, AsyncOpenAI, APIConnectionError, APIStatusError, APITimeoutError


def resolve_model_api_key(base_url, service_key):
    """Use the shared OpenRouter key only for its exact HTTPS origin; an explicit service key takes precedence."""
    key = (service_key or '').strip()
    if key:
        return key
    try:
        parsed = urlsplit(base_url)
        is_openrouter = (parsed.scheme == 'https' and parsed.hostname == 'openrouter.ai'
                         and parsed.port in (None, 443) and not parsed.username
                         and not parsed.password and not parsed.query and not parsed.fragment)
    except ValueError:
        is_openrouter = False
    return os.getenv('OPENROUTER_API_KEY', '').strip() if is_openrouter else ''


def masked_request(request):
    """Return the request with personal identifiers masked in its JSON content fields."""
    if request.method != 'POST' or 'json' not in request.headers.get('content-type', ''):
        return request
    try:
        payload = json.loads(request.read())
    except (httpx.RequestNotRead, httpx.StreamError, ValueError):
        return request
    masked = mask_model_payload(payload)
    if masked == payload:
        return request
    headers = [(key, value) for key, value in request.headers.multi_items() if key.lower() != 'content-length']
    return httpx.Request(request.method, request.url, headers=headers,
                         content=json.dumps(masked).encode(), extensions=request.extensions)


class ProviderHTTPClient(httpx.AsyncClient):
    def __init__(self, upstream):
        super().__init__(trust_env=False, follow_redirects=False)
        self.upstream = upstream

    async def send(self, request, **kwargs):
        kwargs.update(stream=True, follow_redirects=False)
        response = await self.upstream.send(masked_request(request), **kwargs)
        if response.status_code == 200:
            return response
        data = bytearray()
        try:
            async for chunk in response.aiter_bytes():
                data.extend(chunk)
                if len(data) > 16 * 1024:
                    data.clear()
                    break
        finally:
            await response.aclose()
        headers={key:value for key,value in response.headers.items()
                 if key.lower() not in ('content-encoding','content-length','transfer-encoding')}
        return httpx.Response(response.status_code, headers=headers,
                              content=bytes(data), request=request)


REASONING_EFFORTS = frozenset({'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'})


MODEL_TIMEOUT = httpx.Timeout(None, connect=15)


def reasoning_effort(*names):
    """Return the first nonblank reasoning effort among the named env vars, or None to omit the parameter."""
    for name in names:
        value = os.getenv(name, '').strip().lower()
        if value:
            if value not in REASONING_EFFORTS:
                raise ValueError(name + ' must be one of ' + ', '.join(sorted(REASONING_EFFORTS)) + '.')
            return value
    return None


def effort_parameter(effort):
    return {'reasoning_effort': effort} if effort else {}


def model_client(settings, http_client):
    return AsyncOpenAI(
        base_url=settings.base_url,
        api_key=settings.api_key.get_secret_value() or 'not-configured',
        http_client=ProviderHTTPClient(http_client),
        max_retries=0,
        timeout=MODEL_TIMEOUT,
    )


@asynccontextmanager
async def _completion_response(client, payload, api='chat'):
    parameters = dict(payload)
    create = (client.responses if api == 'responses' else client.chat.completions).with_streaming_response.create
    rejection=None
    try:
        async with create(**parameters) as response:
            yield response.http_response
    except APIStatusError as error:
        rejection=error.response
    except APITimeoutError:
        raise httpx.ReadTimeout('Model request timed out.') from None
    except APIConnectionError:
        raise httpx.ConnectError('Model connection failed.') from None
    if rejection is not None:
        yield rejection


class SyncProviderHTTPClient(httpx.Client):
    def __init__(self, upstream):
        super().__init__(trust_env=False, follow_redirects=False)
        self.upstream = upstream

    def send(self, request, **kwargs):
        kwargs.update(stream=True, follow_redirects=False)
        response = self.upstream.send(masked_request(request), **kwargs)
        if response.status_code == 200:
            return response
        data = bytearray()
        try:
            for chunk in response.iter_bytes():
                data.extend(chunk)
                if len(data) > 16 * 1024:
                    data.clear()
                    break
        finally:
            response.close()
        headers = {key: value for key, value in response.headers.items()
                   if key.lower() not in ('content-encoding', 'content-length', 'transfer-encoding')}
        return httpx.Response(response.status_code, headers=headers,
                              content=bytes(data), request=request)


@contextmanager
def _sync_model_response(http_client, base_url, api_key, timeout, payload):
    parameters = dict(payload)
    rejection = None
    try:
        with OpenAI(base_url=base_url, api_key=api_key,
                    http_client=SyncProviderHTTPClient(http_client),
                    max_retries=0, timeout=timeout) as client:
            with client.chat.completions.with_streaming_response.create(**parameters) as response:
                yield response.http_response
    except APIStatusError as error:
        rejection = error.response
    except APITimeoutError:
        raise httpx.ReadTimeout('Model request timed out.') from None
    except APIConnectionError:
        raise httpx.ConnectError('Model connection failed.') from None
    if rejection is not None:
        yield rejection


@asynccontextmanager
async def completion_response(client, payload, *, telemetry=None, api='chat'):
    """Stream one Chat Completions request, or one Responses API request when api='responses'."""
    labels = dict(telemetry or {})
    labels.setdefault('provider', client.base_url.host)
    measurement = Measurement(payload, labels)
    failure = None
    try:
        async with _completion_response(client, payload, api) as response:
            measurement.status = response.status_code
            yield measurement.wrap_async(response)
    except BaseException as exc:
        failure = 'timeout' if isinstance(exc, httpx.TimeoutException) else 'interrupted'
        raise
    finally:
        measurement.finish(failure)


@contextmanager
def sync_model_response(http_client, base_url, api_key, timeout, payload, *, telemetry=None):
    labels = dict(telemetry or {})
    labels.setdefault('provider', urlsplit(base_url).hostname)
    measurement = Measurement(payload, labels)
    failure = None
    try:
        with _sync_model_response(http_client, base_url, api_key, timeout, payload) as response:
            measurement.status = response.status_code
            yield measurement.wrap_sync(response)
    except BaseException as exc:
        failure = 'timeout' if isinstance(exc, httpx.TimeoutException) else 'interrupted'
        raise
    finally:
        measurement.finish(failure)


@asynccontextmanager
async def async_model_response(http_client, base_url, api_key, timeout, payload, *, telemetry=None):
    async with AsyncOpenAI(base_url=base_url, api_key=api_key,
                          http_client=ProviderHTTPClient(http_client),
                          max_retries=0, timeout=timeout) as client:
        async with completion_response(client, payload, telemetry=telemetry) as response:
            yield response
