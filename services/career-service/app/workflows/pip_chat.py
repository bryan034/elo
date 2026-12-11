import asyncio
from urllib.parse import urlencode
from starlette.concurrency import run_in_threadpool
from app.domain.pip_pages import page_for
from app.domain.pip_title import chat_title
from app.repositories.goals import now
from app.repositories.pip_chats import chat_message
from app.schemas.pip import DESTINATIONS, PipChat, PipChatList, PipChatMessage, PipChatSummary, PipRoutedView
from app.workflows import pip_actions, pip_adviser, pip_context, pip_route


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


async def send(request, owner, account_type, command):
    store = request.app.state.pip_chats
    message, chat_id = command.message, command.chat_id
    history = []
    if chat_id is not None:
        saved = await run_in_threadpool(store.get, owner, chat_id)
        history = saved['messages'][-HISTORY_TURNS:]
    asked_at = now()
    page = page_for(command.path)
    (facts, live), page_help = await asyncio.gather(
        pip_context.gather_facts(request, owner, account_type, command.time_zone),
        pip_route.asks_about_page(request, message, page))
    view, suggested_title, requested, for_planner = await pip_route.route(request, owner, message, page=page,
        page_help=page_help, facts=facts, live=live, history=history)
    asked = chat_message('user', message, asked_at)
    if for_planner:
        answer = await pip_adviser.ask(request, owner, message, command.time_zone, asked['id'])
        view = view.model_copy(update={'reply': answer})
    outcomes = await pip_actions.run(request, owner, requested, facts, asked['id'])
    view = view.model_copy(update={'actions': outcomes})
    reply = view.reply
    if outcomes:
        reply = '\n\n'.join((reply, '\n'.join(outcome.summary for outcome in outcomes)))
    messages = [asked, chat_message('pip', reply, now(), view.destination.target.value if view.destination else None)]
    if view.offer:
        messages.append(chat_message('pip', view.offer.text, now(), view.offer.action.destination.target.value))
    if chat_id is None:
        row = await run_in_threadpool(store.create, owner, chat_title(suggested_title, message), messages)
    else:
        row = await run_in_threadpool(store.append, owner, chat_id, messages)
    return PipRoutedView(**dict(view), chat=summary(row))


async def record(request, owner, body):
    at = now()
    messages = [chat_message(turn.role, turn.content, at) for turn in body.messages]
    row = await run_in_threadpool(request.app.state.pip_chats.record, owner, body.kind, body.subject, body.title, messages)
    return summary(row)


async def recent(request, owner):
    rows = await run_in_threadpool(request.app.state.pip_chats.recent, owner)
    return PipChatList(chats=[summary(row) for row in rows])


async def transcript(request, owner, chat_id):
    row = await run_in_threadpool(request.app.state.pip_chats.get, owner, chat_id)
    return PipChat(**summary(row).model_dump(), messages=[
        PipChatMessage(id=item['id'], role=item['role'], content=item['content'],
            destination=DESTINATIONS.get(item['target']), created_at=item['created_at'])
        for item in row['messages']])
