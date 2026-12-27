"""Pip's workspace helper: answer one message from any page without touching any allowance, and keep the chat."""
from fastapi import APIRouter, Depends, Request
from app.api.v1.dependencies import owner, plan
from app.schemas.pip import PipChat, PipChatList, PipChatRecord, PipChatSummary, PipRouteCommand, PipRoutedView
from app.schemas.preview import ImportErrorView
from app.workflows import pip_chat

router = APIRouter(prefix='/api/v1/career/pip', tags=['Pip helper'])
MISSING_CHAT = {404: {'model': ImportErrorView, 'description': 'The chat is missing, expired or belongs to another account.'}}


@router.post('/route', response_model=PipRoutedView, responses={**MISSING_CHAT,
    409: {'model': ImportErrorView, 'description': 'This turn is pending or was submitted with different details.'}})
async def route(body: PipRouteCommand, request: Request, account=Depends(owner), account_type=Depends(plan)):
    return await pip_chat.send(request, account, account_type, body)


@router.get('/chats', response_model=PipChatList)
async def chats(request: Request, account=Depends(owner)):
    return await pip_chat.recent(request, account)


@router.put('/records', response_model=PipChatSummary, responses={**MISSING_CHAT,
    413: {'model': ImportErrorView, 'description': 'The chat record exceeds the 1 MiB request body limit.'}})
async def record(body: PipChatRecord, request: Request, account=Depends(owner)):
    return await pip_chat.record(request, account, body)


@router.get('/chats/{chat_id}', response_model=PipChat, responses=MISSING_CHAT)
async def chat(chat_id: str, request: Request, account=Depends(owner)):
    return await pip_chat.transcript(request, account, chat_id)


@router.delete('/chats/{chat_id}', status_code=204, responses=MISSING_CHAT)
async def delete_chat(chat_id: str, request: Request, account=Depends(owner)):
    await pip_chat.delete(request, account, chat_id)
