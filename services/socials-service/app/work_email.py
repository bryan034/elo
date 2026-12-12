import json
import os

import httpx
from elo_shared.runtime import Problem

from app.schemas import EmailChallenge

ERRORS = {
    400: ('That code didn’t match. Check your latest work email and try again.', 'wrong_code'),
    401: ('Sign in again to continue.', 'session'),
    403: ('Sign in and complete your profile before continuing.', 'session'),
    409: ('That code is no longer valid. Request a new work email code.', 'code_expired'),
    422: ('Enter a valid company email address. Personal email addresses cannot be used.', 'work_email'),
    429: ('Too many attempts. Wait before requesting another work email code.', 'code_limit'),
}


class WorkEmailClient:
    def __init__(self, http):
        self.http = http
        self.base = os.getenv('PROFILE_SERVICE_URL', 'http://profile-service:8000') + '/internal/v1/profile/expert-email'

    async def request(self, token, body):
        verify = 'code' in body
        url = self.base + ('/verify' if verify else '/code')
        try:
            async with self.http.stream('POST', url, headers={'Authorization': token}, json=body,
                                        timeout=15, follow_redirects=False) as response:
                if response.status_code in ERRORS:
                    message, code = ERRORS[response.status_code]
                    raise Problem(message, response.status_code, code)
                if response.status_code != 200:
                    raise ValueError
                data = bytearray()
                async for chunk in response.aiter_bytes():
                    data.extend(chunk)
                    if len(data) > 4096:
                        raise ValueError
                if verify:
                    result = json.loads(data)
                    if not isinstance(result, dict) or result.get('verified') is not True:
                        raise ValueError
                    return None
                return EmailChallenge.model_validate_json(data).model_dump()
        except (httpx.HTTPError, ValueError):
            raise Problem('Work email verification is unavailable. Please try again.', 503, 'verification_unavailable') from None
