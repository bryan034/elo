"""Ephemeral Flash rehearsal. This module has no database, account or custom-report input."""
import asyncio
import json
import logging
import sys

import httpx
from elo_shared.model_errors import ModelResponseError, raise_for_completion_error
from elo_shared.model_sdk import async_model_response

from app.feedback.agent import ProviderError, Reply, RunStopped, investigate
from app.feedback.catalogue import EARLIER, PRESETS
from app.feedback.tools import ReadTools, issues_from
from app.schemas.feedback_review import read_object

ENDPOINT = 'https://api.deepseek.com'
MODEL = 'deepseek-flash'


async def live_investigation(key, *, transport=None):
    area, text = PRESETS[0]
    earlier = [{'_id': f'sample-{i}', 'text': item} for i, (_, item) in enumerate(EARLIER)]
    tools = ReadTools({'_id': 'sample', 'area': area, 'text': text}, lambda *_: earlier, lambda: issues_from([]))
    async with httpx.AsyncClient(transport=transport, trust_env=False, follow_redirects=False) as client:
        async def complete(messages, definitions):
            payload = {'model': MODEL, 'messages': messages, 'tools': definitions, 'max_tokens': 1000,
                       'extra_body': {'thinking': {'type': 'disabled'}}}
            try:
                async with async_model_response(client, ENDPOINT, key, httpx.Timeout(15, connect=5), payload,
                                                telemetry={'service': 'profile', 'stage': 'feedback_demo'}) as response:
                    if response.status_code in (401, 403):
                        raise ProviderError('denied')
                    if response.status_code != 200:
                        raise ProviderError('throttled' if response.status_code == 429 else 'unavailable')
                    body = bytearray()
                    async for part in response.aiter_bytes():
                        if len(body) + len(part) > 64 * 1024:
                            raise ProviderError('oversized')
                        body.extend(part)
                data = read_object(body)
                raise_for_completion_error(data)
                choice = data['choices'][0]
                message = choice['message']
                if (not isinstance(message, dict) or message.get('role') != 'assistant'
                        or choice['finish_reason'] != ('tool_calls' if message.get('tool_calls') else 'stop')):
                    raise ProviderError('incomplete')
                usage = data.get('usage')
                return Reply(message, usage if isinstance(usage, dict) else None)
            except httpx.TimeoutException:
                raise TimeoutError from None
            except (ModelResponseError, httpx.HTTPError, ValueError, KeyError, IndexError, TypeError, RecursionError):
                raise ProviderError('unavailable') from None

        result = await investigate(tools, complete)
        if not tools.calls:
            raise RunStopped('Provider returned no successful tool calls', result['trace'])
        return result


def main():
    logging.disable(logging.CRITICAL)
    try:
        result = asyncio.run(live_investigation(sys.stdin.readline(512).strip()))
    except RunStopped as failure:
        print(json.dumps({'error': failure.reason, 'trace': failure.trace}))
        return 1
    except Exception:
        print('Live smoke failed. Check provider access and connectivity.')
        return 1
    print(json.dumps({'mode': MODEL, 'trace': result['trace'], 'unapproved': result['proposal']}, indent=2))
    return 0


if __name__ == '__main__':
    sys.exit(main())
