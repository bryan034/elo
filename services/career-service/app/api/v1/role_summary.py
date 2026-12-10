"""About the role digest, scoped to the owner's current goal version."""
import asyncio

from fastapi import APIRouter,Depends,Request
from fastapi.encoders import jsonable_encoder
from app.api.v1.dependencies import owner
from app.api.v1.interview_prep import owned_goal
from app.repositories.goals import GoalError
from app.schemas.role_summary import SummaryCommand
from app.workflows import role_summary as digest
from app.core.user_messages import UPDATED_ELSEWHERE

router=APIRouter(prefix='/api/v1/career/goals',tags=['About the role summary'])


async def generate_once(request, account, goal):
    pending = request.app.state.role_summary_tasks
    key = (account, goal.id, goal.version)
    task = pending.get(key)
    if task is None:
        task = asyncio.create_task(digest.generate(request, account, goal))
        pending[key] = task

        def finished(completed):
            pending.pop(key)
            if not completed.cancelled():
                completed.exception()

        task.add_done_callback(finished)
    return await asyncio.shield(task)


@router.get('/{goal_id}/role-summary')
async def read(goal_id:str,request:Request,account=Depends(owner)):
    goal=await owned_goal(request,account,goal_id)
    saved=await digest.read_saved(request,account,goal)
    return jsonable_encoder({'status':'ready' if saved else 'missing','summary':saved})


@router.post('/{goal_id}/role-summary')
async def generate(goal_id:str,body:SummaryCommand,request:Request,account=Depends(owner)):
    goal=await owned_goal(request,account,goal_id)
    if goal.version!=body.expected_version:raise GoalError(UPDATED_ELSEWHERE)
    if not body.refresh:
        saved=await digest.read_saved(request,account,goal)
        if saved:return jsonable_encoder({'status':'ready','summary':saved})
    return jsonable_encoder({'status':'ready','summary':await generate_once(request,account,goal)})
