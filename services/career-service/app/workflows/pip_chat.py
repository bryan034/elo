import asyncio
from urllib.parse import urlencode
from elo_shared.content_safety import SAFE_CHAT_TITLE, safety_reply
from starlette.concurrency import run_in_threadpool
from app.ai.pip_route import PipTaskQuestion
from app.clients.decisions import check_career_safety
from app.domain.pip_pages import page_for
from app.domain.pip_title import chat_title
from app.repositories.goals import now
from app.repositories.pip_chats import chat_message
from app.repositories.pip_turns import receipt
from app.schemas.pip import DESTINATIONS, PipChat, PipChatList, PipChatMessage, PipChatSummary, PipRoutedView
from app.workflows import pip_actions, pip_adviser, pip_context, pip_route
from app.workflows.pip_sources import check_source, live_chat, subject_for, visible


HISTORY_TURNS = 6
PAGES = {'skill': ('/cv', 'rate'), 'roadmap': ('/roadmap', None), 'goal': ('/career-goal/chat', None),
    'goal_refine': ('/career-goal/chat?refine=1', None), 'discovery': ('/career-goal/discovery', None),
    'cv_review': ('/cv', 'review')}


def page(kind, subject):
    if kind not in PAGES:
        return None
    path, parameter = PAGES[kind]
    return f'{path}?{urlencode({parameter: subject})}' if parameter and subject else path


def summary(row):
    kind = row.get('kind', 'helper')
    return PipChatSummary(id=row['_id'], kind=kind, href=page(kind, row.get('subject')), title=row['title'],
        created_at=row['created_at'], updated_at=row['updated_at'])


def refused(asked, verdict):
    reply = safety_reply(verdict.category)
    messages = [asked, chat_message('pip', reply, now())]
    for turn in messages:
        turn['_exclude_from_model'] = True
    return {'view': {'reply': reply, 'destination': None}, 'title': SAFE_CHAT_TITLE, 'messages': messages}


async def send(request, owner, account_type, command):
    store = request.app.state.pip_chats
    chat_id = command.chat_id
    saved = await live_chat(request, owner, chat_id) if chat_id is not None else None
    asked = chat_message('user', command.message, now())
    turn = receipt(owner, command, asked['id'])
    result = await run_in_threadpool(store.turns.claim, turn)
    if result and 'chat' in result:
        return PipRoutedView.model_validate(result)
    if result is None:
        try:
            result = await prepare(request, owner, account_type, command, saved, asked)
        finally:
            if result is None and not asked.get('dispatching'):
                await run_in_threadpool(store.turns.release, turn)
        await run_in_threadpool(store.turns.save, turn, result)
    if chat_id is None:
        row = await run_in_threadpool(store.create, owner, result['title'], result['messages'])
    else:
        row = await run_in_threadpool(store.append, owner, chat_id, result['messages'])
    answer = PipRoutedView(**result['view'], chat=summary(row))
    if command.turn_id is None:
        await run_in_threadpool(store.turns.release, turn)
    else:
        await run_in_threadpool(store.turns.save, turn, answer.model_dump(mode='json'))
    return answer


async def prepare(request, owner, account_type, command, saved, asked):
    message = command.message
    mutation_id = str(command.turn_id) if command.turn_id else asked['id']
    history = [m for m in saved['messages'] if not m.get('_exclude_from_model')][-HISTORY_TURNS:] if saved else []
    if saved and saved.get('kind') == 'task':
        safety = await check_career_safety(request.app, message, surface='pip_task')
        if safety.blocked:
            return refused(asked, safety)
        answer = await pip_adviser.continue_task(request, saved.get('subject'), command.time_zone, history, message)
        return {'view': {'reply': answer, 'destination': None}, 'title': saved['title'],
                'messages': [asked, chat_message('pip', answer, now())]}
    page = page_for(command.path)
    (facts, live), verdict = await asyncio.gather(
        pip_context.gather_facts(request, owner, account_type, command.time_zone),
        pip_route.classify(request, message, page))
    if verdict and verdict.safety.blocked:
        return refused(asked, verdict.safety)
    view, suggested_title, requested, handoff = await pip_route.route(request, owner, message, page=page,
        verdict=verdict, facts=facts, live=live, history=history)
    session = None
    if isinstance(handoff, PipTaskQuestion):
        session = next((item for item in facts.sessions if item['id'] == handoff.session_id), None)
        related = [turn for turn in history if 'task_session' in turn and turn['task_session'] in (None, handoff.session_id)]
        answer = await pip_adviser.task_answer(request, session, related, message)
        view = view.model_copy(update={'reply': answer})
    elif handoff == 'adviser':
        asked['dispatching'] = True
        answer = await pip_adviser.ask(request, owner, message, command.time_zone, mutation_id)
        view = view.model_copy(update={'reply': answer})
    if requested:
        asked['dispatching'] = True
    outcomes = await pip_actions.run(request, owner, requested, facts, mutation_id) if requested else []
    view = view.model_copy(update={'actions': outcomes})
    reply = view.reply
    if outcomes:
        reply = '\n\n'.join((reply, '\n'.join(outcome.summary for outcome in outcomes)))
    messages = [asked, chat_message('pip', reply, now(), view.destination.target.value if view.destination else None)]
    if isinstance(handoff, PipTaskQuestion):
        for turn in messages:
            turn['task_session'] = session['id'] if session else None
    if view.offer:
        messages.append(chat_message('pip', view.offer.text, now(), view.offer.action.destination.target.value))
    result = {'view': view.model_dump(mode='json'), 'title': chat_title(suggested_title, message), 'messages': messages}
    asked.pop('dispatching', None)
    return result


async def record(request, owner, body):
    subject = await subject_for(request, owner, body)
    await check_source(request, owner, body.kind, subject)
    at = now()
    messages = [chat_message(turn.role, turn.content, at) for turn in body.messages]
    row = await run_in_threadpool(request.app.state.pip_chats.record, owner, body.kind, subject, body.title, messages)
    await check_source(request, owner, body.kind, subject, refresh=True)
    return summary(row)


async def recent(request, owner):
    rows = await run_in_threadpool(request.app.state.pip_chats.recent, owner)
    return PipChatList(chats=[summary(row) for row in rows if await visible(request, owner, row)])


async def transcript(request, owner, chat_id):
    row = await live_chat(request, owner, chat_id)
    return PipChat(**summary(row).model_dump(), messages=[
        PipChatMessage(id=item['id'], role=item['role'], content=item['content'],
            destination=DESTINATIONS.get(item['target']), created_at=item['created_at'])
        for item in row['messages']])


async def delete(request, owner, chat_id):
    await run_in_threadpool(request.app.state.pip_chats.delete, owner, chat_id)
