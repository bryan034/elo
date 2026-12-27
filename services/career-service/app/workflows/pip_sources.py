"""Bind saved CV and Discovery chats to the lifetime of their source."""
from starlette.concurrency import run_in_threadpool

from app.repositories.goals import GoalError
from app.repositories.pip_chats import PipChatNotFound, forget_source


def current_discovery(state, owner):
    row = state.discovery.current(owner) if state.discovery else None
    if not row:
        return None
    account = state.goal_store.state.find_one({'_id': owner}, {'discovery_cleanup': 1}) or {}
    cleanup = account.get('discovery_cleanup')
    if cleanup and row['_id'] != cleanup['keep'] and row['created_at'] <= cleanup['at']:
        return None
    return row


async def subject_for(request, owner, body):
    if body.kind != 'discovery' or body.subject:
        return body.subject
    # Older browsers omitted the session ID. Only bind a copy of the current conversation.
    current = await run_in_threadpool(current_discovery, request.app.state, owner)
    if not current or not body.messages:
        raise PipChatNotFound()
    turns = {('user' if item['role'] == 'user' else 'pip', item['content'][:4000].strip())
             for item in current['messages']}
    if any((message.role, message.content) not in turns for message in body.messages):
        raise PipChatNotFound()
    return current['_id']


async def check_source(request, owner, kind, subject, *, refresh=False):
    state = request.app.state
    if kind == 'cv_review' and subject:
        if refresh or not hasattr(request.state, 'pip_cv_ids'):
            request.state.pip_cv_ids = None
            cvs = await state.cv.list(request.headers.get('authorization', ''))
            request.state.pip_cv_ids = {cv.id for cv in cvs}
        if request.state.pip_cv_ids is None:
            raise PipChatNotFound()
        if subject in request.state.pip_cv_ids:
            return
    elif kind == 'discovery':
        if not subject:
            raise PipChatNotFound()
        current = await run_in_threadpool(current_discovery, state, owner)
        if current and current['_id'] == subject:
            return
    else:
        return
    await run_in_threadpool(forget_source, state.pip_chats, owner, kind, subject)
    raise PipChatNotFound()


async def live_chat(request, owner, chat_id):
    row = await run_in_threadpool(request.app.state.pip_chats.get, owner, chat_id)
    await check_source(request, owner, row.get('kind'), row.get('subject'))
    return row


async def visible(request, owner, row):
    try:
        await check_source(request, owner, row.get('kind'), row.get('subject'))
    except GoalError:
        return False
    return True
