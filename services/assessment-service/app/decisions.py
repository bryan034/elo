"""Content safety for the Skills Helper."""
import asyncio
import json
import logging
import os
from http import HTTPStatus
from urllib.parse import urlsplit

import httpx
from elo_shared.content_safety import (
    SafetyVerdict, fallback_safety_check, is_openai_v1_url, log_safety_block,
    parse_safety_answers, safety_payload,
)
from elo_shared.model_errors import ModelResponseError, raise_for_completion_error
from elo_shared.model_telemetry import Measurement
from elo_shared.pii import mask_model_payload

logger = logging.getLogger('uvicorn.error.assessment_decisions')

OPENAI_BASE_URL = 'https://api.openai.com/v1'
DEFAULT_DECISIONS_MODEL = 'gpt-6-luna'
DECISIONS_CACHE_KEY = 'assessment-safety-v1'
MAX_RESPONSE_BYTES = 256 * 1024
CONNECT_TIMEOUT_SECONDS = 5
READ_GRACE_SECONDS = 2
ERROR_CHUNK_BYTES = 16 * 1024


def resolve_decisions_api_key(decisions_base_url: str = OPENAI_BASE_URL) -> str:
    key = os.getenv('ASSESSMENT_DECISIONS_API_KEY', '').strip()
    if key:
        return key
    if is_openai_v1_url(decisions_base_url) and is_openai_v1_url(os.getenv('ASSESSMENT_LLM_BASE_URL', '')):
        return os.getenv('ASSESSMENT_LLM_API_KEY', '').strip()
    return ''


class DecisionsClient:
    def __init__(self, client: httpx.AsyncClient):
        self.client = client
        self.model = os.getenv('ASSESSMENT_DECISIONS_MODEL', '').strip() or DEFAULT_DECISIONS_MODEL
        base_url = os.getenv('ASSESSMENT_DECISIONS_BASE_URL', '').strip() or OPENAI_BASE_URL
        url_error = 'ASSESSMENT_DECISIONS_BASE_URL must be an HTTPS provider URL without credentials, query or fragment.'
        try:
            parsed = urlsplit(base_url)
            _ = parsed.port
        except ValueError:
            raise RuntimeError(url_error) from None
        if (parsed.scheme != 'https' or not parsed.hostname or parsed.username is not None
                or parsed.password is not None or parsed.query or parsed.fragment):
            raise RuntimeError(url_error)
        self.base_url = base_url.rstrip('/')
        timeout_error = 'ASSESSMENT_DECISIONS_TIMEOUT_SECONDS must be an integer between 1 and 15.'
        try:
            self.timeout_seconds = int(os.getenv('ASSESSMENT_DECISIONS_TIMEOUT_SECONDS', '').strip() or 5)
        except ValueError:
            raise RuntimeError(timeout_error) from None
        if not 1 <= self.timeout_seconds <= 15:
            raise RuntimeError(timeout_error)
        self.api_key = resolve_decisions_api_key(base_url)

    @property
    def configured(self):
        return bool(self.api_key)

    async def check_safety(self, text: str, *, surface: str = 'skill_chat', context: dict | None = None) -> SafetyVerdict:
        if self.configured:
            payload = safety_payload(self.model, text, cache_key=DECISIONS_CACHE_KEY, context=context)
            try:
                envelope = await self._post(payload)
                verdict = parse_safety_answers(envelope.get('answers'))
            except (ValueError, RuntimeError, ArithmeticError, TimeoutError, httpx.HTTPError,
                    httpx.InvalidURL, ModelResponseError) as error:
                logger.warning('assessment_decisions_unavailable reason=%s', type(error).__name__)
                verdict = fallback_safety_check(text)
        else:
            verdict = fallback_safety_check(text)
        if verdict.blocked:
            log_safety_block(logger, service='assessment', surface=surface, verdict=verdict)
        return verdict

    async def _post(self, payload):
        measurement = Measurement(payload, {'service': 'assessment', 'stage': 'skill_chat_safety',
            'prompt_version': 'assessment-safety-1', 'schema_version': '1',
            'provider': urlsplit(self.base_url).hostname})
        failure = None
        try:
            async with asyncio.timeout(self.timeout_seconds + READ_GRACE_SECONDS):
                async with self.client.stream(
                    'POST', f'{self.base_url}/decisions', json=mask_model_payload(payload), follow_redirects=False,
                    headers={'Authorization': f'Bearer {self.api_key}', 'Content-Type': 'application/json'},
                    timeout=httpx.Timeout(self.timeout_seconds, connect=min(CONNECT_TIMEOUT_SECONDS, self.timeout_seconds)),
                ) as response:
                    measurement.status = response.status_code
                    wrapped = measurement.wrap_async(response)
                    if response.status_code != HTTPStatus.OK:
                        await anext(wrapped.aiter_bytes(chunk_size=ERROR_CHUNK_BYTES), None)
                        failure = 'interrupted'
                        raise ValueError('Decisions request failed.')
                    data = bytearray()
                    async for chunk in wrapped.aiter_bytes():
                        if len(data) + len(chunk) > MAX_RESPONSE_BYTES:
                            failure = 'interrupted'
                            raise ValueError('Decisions response exceeded size limit.')
                        data.extend(chunk)
        except (httpx.TimeoutException, TimeoutError):
            failure = 'timeout'
            raise
        except (httpx.HTTPError, httpx.InvalidURL, httpx.StreamError):
            failure = 'interrupted'
            raise
        finally:
            measurement.finish(failure)
        envelope = json.loads(data)
        if not isinstance(envelope, dict):
            raise ValueError('Invalid Decisions response envelope.')
        raise_for_completion_error(envelope)
        return envelope
