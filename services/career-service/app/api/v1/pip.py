"""Pip's workspace helper: suggest where to continue from one message without touching any allowance."""
from fastapi import APIRouter, Depends, Request
from app.api.v1.dependencies import owner
from app.schemas.pip import PipRouteCommand, PipRouteView
from app.workflows import pip_route

router = APIRouter(prefix='/api/v1/career/pip', tags=['Pip helper'])


@router.post('/route', response_model=PipRouteView)
async def route(body: PipRouteCommand, request: Request, account=Depends(owner)):
    return await pip_route.route(request, account, body.message)
