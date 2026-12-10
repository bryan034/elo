from urllib.parse import urlencode
from starlette.concurrency import run_in_threadpool
from app.domain.pip_title import chat_title
from app.repositories.goals import now
from app.repositories.pip_chats import PipChatNotFound, chat_message
from app.schemas.pip import DESTINATIONS, PipChat, PipChatList, PipChatMessage, PipChatSummary, PipRoutedView
from app.workflows import pip_route


PAGES = {'skill': ('/cv', 'rate'), 'roadmap': ('/roadmap?chat=1', None), 'goal': ('/career-goal/chat', None),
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


async def send(request, owner, message, chat_id):
    store = request.app.state.pip_chats
    if chat_id is not None and (await run_in_threadpool(store.get, owner, chat_id)).get('kind', 'helper') != 'helper':
        raise PipChatNotFound()
    asked_at = now()
    view, suggested_title = await pip_route.route(request, owner, message)
    messages = [chat_message('user', message, asked_at),
        chat_message('pip', view.reply, now(), view.destination.target.value if view.destination else None)]
    if chat_id is None:
        row = await run_in_threadpool(store.create, owner, chat_title(suggested_title, message), messages)
    else:
        row = await run_in_threadpool(store.append, owner, chat_id, messages)
    return PipRoutedView(reply=view.reply, destination=view.destination, chat=summary(row))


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
