"""Pip's workspace helper: suggest where to continue from one message without touching any allowance, and keep the chat."""
from fastapi import APIRouter, Depends, Request
from app.api.v1.dependencies import owner
from app.schemas.pip import PipChat, PipChatList, PipChatRecord, PipChatSummary, PipRouteCommand, PipRoutedView
from app.schemas.preview import ImportErrorView
from app.workflows import pip_chat

router = APIRouter(prefix='/api/v1/career/pip', tags=['Pip helper'])
MISSING_CHAT = {404: {'model': ImportErrorView, 'description': 'The chat is missing, expired or belongs to another account.'}}


@router.post('/route', response_model=PipRoutedView, responses=MISSING_CHAT)
async def route(body: PipRouteCommand, request: Request, account=Depends(owner)):
    return await pip_chat.send(request, account, body.message, body.chat_id)


@router.get('/chats', response_model=PipChatList)
async def chats(request: Request, account=Depends(owner)):
    return await pip_chat.recent(request, account)


@router.put('/records', response_model=PipChatSummary)
async def record(body: PipChatRecord, request: Request, account=Depends(owner)):
    return await pip_chat.record(request, account, body)


@router.get('/chats/{chat_id}', response_model=PipChat, responses=MISSING_CHAT)
async def chat(chat_id: str, request: Request, account=Depends(owner)):
    return await pip_chat.transcript(request, account, chat_id)
