"""Owned discovery conversation with automatic, resumable market research."""
from fastapi import APIRouter,Depends,Request
from fastapi.encoders import jsonable_encoder
from starlette.concurrency import run_in_threadpool as thread
from app.api.v1.dependencies import career_stage, owner, plan, request_key, identifier, review_view
from app.repositories.goals import GoalError,now
from app.schemas.discovery import Scope,StartDiscovery,DiscoveryMessage,MoreDirections,ConfirmDirection,RestartDiscovery,DiscoveryView
from app.schemas.preview import MONTHLY_GOAL_RESPONSE
from app.workflows.discovery import directions_message_index,location_coverage

from app.domain.discovery_conversation import INTRODUCTION
from app.core.user_messages import NOT_AVAILABLE

router=APIRouter(prefix='/api/v1/career/discoveries',tags=['Career discovery'])

def engine(request):
    value=request.app.state.discovery
    if value is None:raise GoalError(NOT_AVAILABLE,503)
    return value

async def view(service,row):
    available=bool(getattr(service.ai,'context_enabled',False) and getattr(service.ai.settings,'enabled',False) and getattr(service.source,'configured',True))
    if row is None:return {'available':available,'session':None}
    review=await thread(service.app.state.review_store.get,row['review_id'],row['owner']) if row.get('review_id') else None
    aggregate=row.get('aggregate') or {}
    return jsonable_encoder({'available':available,'session':{
        'id':row['_id'],'version':row['version'],'status':row['status'],'stage':row.get('stage'),'research_round':row.get('research_round') or 1,
        'decision':row['decision'],'directions':row.get('directions') or [],'selected_direction':row.get('selected_direction'),
        'directions_message_index':directions_message_index(row),
        'scope':Scope.model_validate(row['scope']).model_dump(mode='json') if row.get('scope') else None,'related_roles':(row.get('plan') or {}).get('related_roles',[]),
        'messages':row.get('messages',[]),'summary':row.get('summary'),
        'sources':row.get('sources') or [],'stats':aggregate.get('stats',[]),'warnings':aggregate.get('warnings',[]),
        'listings_analysed':len(aggregate.get('listings',[])),'employers_analysed':aggregate.get('employers',0),'coverage':aggregate.get('coverage'),
        'location_coverage':location_coverage(row),
        'error_code':row.get('error_code'),'limit_scope':row.get('limit_scope'),'provider':row.get('provider'),
        'retry_after':max(0,int((row['next_attempt_at']-now()).total_seconds())) if row['status']=='waiting' else None,
        'review':review_view(review) if review else None}},by_alias=True)

async def introduced(service,row):
    result=await view(service,row)
    if not result['session']['messages']:result['introduction']=INTRODUCTION
    return result

@router.get('/current',response_model=DiscoveryView,response_model_exclude_unset=True)
async def current(request:Request,account=Depends(owner)):
    """Restore the owner's one saved chat; empty chats include display-only copy.

    No model or research calls are made by this read.
    """
    service=engine(request)
    row=await thread(service.current,account)
    result=await view(service,row)
    if row is None or not row.get('messages'):result['introduction']=INTRODUCTION
    return result

@router.post('',response_model=DiscoveryView,response_model_exclude_unset=True)
async def start(body:StartDiscovery,request:Request,account=Depends(owner),key=Depends(request_key)):
    """Return the owner's one chat, creating an empty chat only when none exists."""
    service=engine(request)
    return await introduced(service,await thread(service.start,account,key))

@router.post('/restart',response_model=DiscoveryView,response_model_exclude_unset=True)
async def restart(body:RestartDiscovery,request:Request,account=Depends(owner),key=Depends(request_key)):
    """Start over: delete the chat and the current goal (goal CAS, 409 on a mismatch), then open an empty chat."""
    service=engine(request)
    row=await thread(service.restart,account,key,body)
    await service.stop_removed()
    return await introduced(service,row)

@router.get('/{session_id}',response_model=DiscoveryView,response_model_exclude_unset=True)
async def get(session_id:str,request:Request,account=Depends(owner)):
    service=engine(request);row=await thread(service.get,identifier(session_id),account)
    if row['status'] in ('researching','waiting'):service.launch(row['_id'])
    return await introduced(service,row)

@router.post('/{session_id}/messages',response_model=DiscoveryView,response_model_exclude_unset=True,responses=MONTHLY_GOAL_RESPONSE)
async def message(session_id:str,body:DiscoveryMessage,request:Request,account=Depends(owner),key=Depends(request_key),account_type=Depends(plan),stage=Depends(career_stage)):
    """Converse; once every topic is covered, suggest three directions. Only choosing a direction starts research."""
    service=engine(request);row=await service.converse(identifier(session_id),account,key,body,account_type,stage)
    if row['status'] in ('researching','waiting'):service.launch(row['_id'])
    return await view(service,row)

@router.post('/{session_id}/directions/more',response_model=DiscoveryView,response_model_exclude_unset=True)
async def more_directions(session_id:str,body:MoreDirections,request:Request,account=Depends(owner),key=Depends(request_key)):
    """Suggest three new directions that exclude every direction already suggested in this chat."""
    service=engine(request)
    return await view(service,await service.more_directions(identifier(session_id),account,key,body))

@router.post('/{session_id}/directions/confirm',status_code=202,response_model=DiscoveryView,response_model_exclude_unset=True,responses=MONTHLY_GOAL_RESPONSE)
async def confirm_direction(session_id:str,body:ConfirmDirection,request:Request,account=Depends(owner),key=Depends(request_key),account_type=Depends(plan),stage=Depends(career_stage)):
    """Research the chosen direction; the goal saves automatically when research finishes."""
    service=engine(request);row=await thread(service.confirm,identifier(session_id),account,key,body,account_type,stage)
    service.launch(row['_id'])
    return await view(service,row)
