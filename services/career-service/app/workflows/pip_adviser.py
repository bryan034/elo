"""Pass one message to the Roadmap adviser with the owner's bearer and wait, for a bounded time, for its saved answer."""
import asyncio
import logging
from uuid import NAMESPACE_URL, uuid5
from app.clients.owner_api import UpstreamRejected
from app.schemas.pip import MAX_REPLY_CHARS
from app.workflows.pip_actions import UPSTREAM_ERRORS
from app.workflows.pip_context import time_zone_for

logger = logging.getLogger('uvicorn.error.pip_adviser')

WAIT_SECONDS = 90
POLL_SECONDS = 2
UNREACHABLE = 'I couldn’t reach your Roadmap just now, so I didn’t send that. Try again in a moment.'
UNCONFIRMED = 'I couldn’t confirm what the Roadmap planner did. Check your Roadmap before asking again.'
STILL_WORKING = 'The Roadmap planner is still working on that. Your Roadmap will update when it finishes.'
REJECTED = 'The Roadmap planner couldn’t take that on'
FAILED = 'The Roadmap planner couldn’t finish that'


def explained(lead, detail):
    return f'{lead}: {detail}' if detail else f'{lead}. Check your Roadmap before asking again.'


def fitted(text):
    """Shorten to the reply limit, keeping the last paragraph: the adviser ends with its outcome or next question."""
    if len(text) <= MAX_REPLY_CHARS:
        return text
    head, gap, tail = text.rpartition('\n\n')
    room = MAX_REPLY_CHARS - len(tail) - 3
    if gap and room > 0:
        return f'{head[:room].rstrip()}…\n\n{tail}'
    return text[:MAX_REPLY_CHARS - 1].rstrip() + '…'


async def answer_to(roadmap, token, zone, mutation_id):
    while True:
        try:
            operation = (await roadmap.progress(token))['operation'] or {}
            ours = operation.get('id') == mutation_id
            if ours and operation['status'] == 'failed':
                return explained(FAILED, (operation.get('error') or {}).get('detail'))
            if not ours or operation['status'] == 'succeeded':
                messages = (await roadmap.workspace(token, zone))['messages']
                reply = next((item['content'] for item in messages if item['id'] == f'{mutation_id}:reply'), None)
                return reply or UNCONFIRMED
        except UPSTREAM_ERRORS as error:
            logger.warning('pip_adviser_poll_failed error_type=%s', type(error).__name__)
        await asyncio.sleep(POLL_SECONDS)


async def ask(request, owner, message, time_zone, message_id):
    """Return Pip's reply: the adviser's answer, or why there is none. Never reports an unconfirmed change."""
    roadmap = request.app.state.roadmap
    token = request.headers.get('authorization', '')
    mutation_id = str(uuid5(NAMESPACE_URL, f'{owner}:pip:{message_id}:adviser'))
    try:
        version = (await roadmap.progress(token))['version']
    except UPSTREAM_ERRORS as error:
        logger.warning('pip_adviser_unreachable error_type=%s', type(error).__name__)
        return UNREACHABLE
    try:
        await roadmap.message(token, {'expected_version': version, 'mutation_id': mutation_id, 'message': message})
    except UpstreamRejected as error:
        logger.warning('pip_adviser_rejected status=%s', error.status)
        return explained(REJECTED, error.detail)
    except UPSTREAM_ERRORS as error:
        logger.warning('pip_adviser_failed error_type=%s', type(error).__name__)
        return UNCONFIRMED
    try:
        async with asyncio.timeout(WAIT_SECONDS):
            return fitted(await answer_to(roadmap, token, time_zone_for(time_zone), mutation_id))
    except TimeoutError:
        return STILL_WORKING
