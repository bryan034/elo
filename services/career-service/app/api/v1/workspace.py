"""One live career goal/chat per account. Drafts publish automatically."""
from uuid import uuid4
from typing import Literal
from bson import ObjectId
from pydantic import Field
from fastapi import APIRouter,Depends,Request,Response,Header
from fastapi.encoders import jsonable_encoder
from starlette.concurrency import run_in_threadpool as thread
from elo_shared.content_safety import safety_reply
from elo_shared.leases import leased
from app.clients.decisions import check_career_safety
from app.repositories.account_deletion import OPERATION_LIFETIME
from app.repositories.workspace import INPUT_LEASE_SECONDS
from app.api.v1.dependencies import owner, plan, request_key
from app.ai.contracts import Message
from app.workflows.activity import activity
from app.domain.questions import REFUSAL
from app.repositories.research_budget import research_budget
from app.repositories.goals import GoalError,fingerprint,stable_id,now
from app.schemas.analysis import Contract, CareerGoal, Generation
from app.schemas.jd import JDSource, SaveReview, ChatText, JDExtraction
from app.schemas.opportunity import SEARCH_ALLOWANCE_WAIT
from app.schemas.workspace import WorkspaceView,OperationView,OperationError,WorkspaceChatReply,WorkspaceProgress,ProgressTask
from app.schemas.preview import ImportErrorView,MONTHLY_GOAL_RESPONSE
from app.workflows.goal_summary import summarize
from app.workflows.setup_tasks import timed_workspace_tasks
from app.workflows.unretrieved import unretrieved_sections
from app.workflows.operations import extraction_steps,operation_deadline,operation_times,resumed_operation
from app.workflows.chat import focused_chat, edit_goal
from app.domain.goal_edits import apply_changes
from app.domain.competence import calibrated_goal
from elo_shared.skills import MAPPING_VERSION
from app.core.user_messages import SAVE_FAILED, STORAGE_UNAVAILABLE, UPDATED_ELSEWHERE

router=APIRouter(prefix='/api/v1/career/workspace',tags=['Single career workspace / LangGraph'])
WORKSPACE_CONFLICT={409:{'model':ImportErrorView,'description':'The goal changed during the workspace read. Reload the workspace.'}}

def store(request):
    if request.app.state.workspace_store is None:raise GoalError(STORAGE_UNAVAILABLE,503)
    return request.app.state.workspace_store

async def read_unretrieved(request, goal, job):
    filler = request.app.state.sub_skills
    attempts = await thread(filler.store.attempts, goal.id) if filler and goal and any(not skill.sub_skills for skill in goal.skills) else {}
    return unretrieved_sections(goal, job, attempts)

async def state(request,account):
    repo=store(request);row=await thread(repo.row,account);w=row.get('workspace',{})
    if not w and row.get('goal_id'):
        review=await thread(repo.reviews.get,str(row['goal_id']),account)
        await thread(repo.adopt_goal,account,row['goal_id'],review)
        row=await thread(repo.row,account);w=row.get('workspace',{})
    current=await thread(repo.current_for_workspace,account,w)
    record=None
    if current['goal']:
        research_store=request.app.state.research_store
        record=await thread(research_store.read,account,current['goal'].id,current=True,goal_version=current['goal'].version) if research_store else None
        if request.app.state.sub_skills is not None:request.app.state.sub_skills.ensure(account,current['goal'])
        current['goal']=calibrated_goal(current['goal'],record)
    research_version = None
    if w.get('research_id'):
        research_version = record.version if record and record.id == w['research_id'] else await thread(repo.research_version, w['research_id'])
    activities=[];waiting_job=None;job=None
    opportunities=getattr(request.app.state,'opportunities',None)
    if opportunities and current['goal']:
        job=await thread(opportunities.store.run_job,account,current['goal'].id,w.get('run_id'))
        if job:
            activities=job.get('activities',[])[-12:]
            if not job['finished'] and job.get('next_attempt_at',now())>now() and job.get('error_code')=='source_rate_limited':waiting_job=job
    phase='waiting_quota' if waiting_job else w.get('phase','empty')
    return jsonable_encoder({'session_id':w.get('session_id'),'revision':w.get('revision',0),'kind':w.get('kind'),
        'activities':activities,'phase':phase,'tasks':timed_workspace_tasks(repo,account,w,current['goal'],job,phase),'unretrieved':await read_unretrieved(request,current['goal'],job),
        'current':current,'research_id':w['research_id'] if research_version is not None else None,'research_version':research_version,'coverage':w.get('coverage',[]),
        'error':SEARCH_ALLOWANCE_WAIT if waiting_job and waiting_job.get('limit_scope')=='user' else w.get('error'),
        'error_code':waiting_job['error_code'] if waiting_job else w.get('error_code'),
        'edit_question':(w.get('edit_draft') or {}).get('question'),'limit_scope':waiting_job.get('limit_scope') if waiting_job else w.get('limit_scope'),'provider':waiting_job.get('provider') if waiting_job else w.get('provider'),'retry_after':max(1,int((waiting_job['next_attempt_at']-now()).total_seconds())) if waiting_job else w.get('retry_after'),'exploration_id':w.get('exploration_id')},by_alias=True)

@router.get('/progress',response_model=WorkspaceProgress,responses=WORKSPACE_CONFLICT)
async def progress(request:Request,account=Depends(owner)):
    repo=store(request);row=await thread(repo.row,account);w=row.get('workspace',{})
    opportunities=getattr(request.app.state,'opportunities',None)
    job=await thread(opportunities.store.run_job,account,str(row.get('goal_id')),w.get('run_id')) if opportunities else None
    workflow=getattr(request.app.state,'workflow',None)
    if workflow and w.get('phase') in ('research_pending','researching','waiting_quota'):workflow.launch(account)
    cooling=bool(job and not job['finished'] and job.get('error_code') in ('source_rate_limited','rate_limited') and job['next_attempt_at']>now())
    phase='waiting_quota' if cooling else w.get('phase','empty')
    goal=await thread(repo.progress_goal,account,row)
    return jsonable_encoder({'session_id':w.get('session_id'),'phase':phase,'tasks':timed_workspace_tasks(repo,account,w,goal,job,phase),'unretrieved':await read_unretrieved(request,goal,job),
        'revision':goal.version if goal else 0,'goal_id':goal.id if goal else None,'selection_version':row.get('version',0),
        'activities':(job or {}).get('activities',[])[-12:],
        'categories':{key:{'status':value.get('status'),'error_code':value.get('error_code')} for key,value in (job or {}).get('categories',{}).items()},'research_id':w.get('research_id'),'result_version':(job or {}).get('updated_at'),
        'error':SEARCH_ALLOWANCE_WAIT if cooling and job.get('limit_scope')=='user' else w.get('error'),
        'error_code':job['error_code'] if cooling else w.get('error_code'),'edit_question':(w.get('edit_draft') or {}).get('question'),
        'retry_after':max(1,int((job['next_attempt_at']-now()).total_seconds())) if cooling else w.get('retry_after'),
        'provider':job.get('provider') if cooling else w.get('provider'),'limit_scope':job.get('limit_scope') if cooling else w.get('limit_scope')})

@router.get('',response_model=WorkspaceView,responses=WORKSPACE_CONFLICT)
async def read(request:Request,account=Depends(owner)):
    value=await state(request,account)
    if value['phase'] in ('research_pending','researching','waiting_quota'):request.app.state.workflow.launch(account)
    return value

@router.post('/jd',status_code=202,response_model=WorkspaceView|OperationView,responses=MONTHLY_GOAL_RESPONSE)
async def ingest(body:JDSource,request:Request,account=Depends(owner),key=Depends(request_key),
                 account_type=Depends(plan),prefer:str|None=Header(default=None,alias='Prefer')):
    digest=fingerprint(body.model_dump(mode='json'))
    if prefer == 'respond-async':
        if account_type=='free':await thread(store(request).check_input,account,key,digest,account_type)
        return await submit_operation(request,account,key,digest,'jd',body,account_type)
    return await ingest_jd(body,request,account,key,digest,account_type)

async def ingest_jd(body,request,account,key,digest,account_type):
    repo=store(request)
    expires_at=operation_deadline.get() or now()+OPERATION_LIFETIME
    safety=await check_career_safety(request.app,body.text,surface='jd_ingest')
    if safety.blocked:raise GoalError(safety_reply(safety.category),422)
    if resumed_operation.get():await thread(repo.release_input,account,key)
    if not await thread(repo.claim_input,account,key,digest,account_type,expires_at=expires_at):return await state(request,account)
    async def renew():await thread(repo.renew_input,account,key)
    created=False
    try:
        steps=extraction_steps.get()
        saved=steps.get('requirements') if steps is not None else None
        if saved is None:
            async with leased(renew,INPUT_LEASE_SECONDS):
                result=await request.app.state.workflow.extract(body,account,key)
            data,generation=result.data,result.generation
            if steps is not None:steps['requirements']={'data':data.model_dump(mode='json'),'generation':generation.model_dump(mode='json')}
        else:
            data,generation=JDExtraction.model_validate(saved['data']),Generation.model_validate(saved['generation'])
        review,created=await thread(repo.reviews.create,account,key,digest,data,generation,'url' if body.source_url else body.source_kind)
        activity('saving_goal')
        times=operation_times.get()
        await thread(repo.activate,account,stable_id(account,key,'workspace'),review,input_key=key,digest=digest,
            replacement_plan=account_type,task_times=times() if times else None)
    except BaseException:
        try:
            if created:await thread(repo.reviews.discard_stale_extraction,account,key,digest,review)
        finally:
            await thread(repo.release_input,account,key)
        raise
    request.app.state.workflow.launch(account,replace=True)
    return await state(request,account)

class WorkspaceEdit(SaveReview):
    session_id:str=Field(pattern=r'^[0-9a-f]{24}$')

def review_text_fields(content: JDExtraction):
    yield from (content.role,content.field,content.company,content.summary,content.location,content.seniority_level)
    yield from content.responsibilities
    for requirement in content.non_skill_requirements:
        yield from (requirement.description,requirement.evidence,requirement.priority_evidence)
    for skill in content.skills:
        yield from (skill.name,skill.category,skill.context,skill.evidence,skill.priority_evidence)
        yield from (part.name for part in skill.sub_skills)
        for item in skill.learning_items:
            yield from (item.name,item.reason,item.evidence)

@router.patch('/review',response_model=WorkspaceView,responses=MONTHLY_GOAL_RESPONSE)
async def edit(body:WorkspaceEdit,request:Request,account=Depends(owner),key=Depends(request_key),account_type=Depends(plan)):
    repo=store(request);row=await thread(repo.row,account);w=row.get('workspace',{})
    if not w.get('review_id'):raise GoalError('Add a job description or explore a role first.',404)
    await thread(repo.check,account,body.session_id)
    if body.content and (not body.content.role or not body.content.field):
        raise GoalError('Keep a role and field in your career goal before saving.',422)
    safety=await check_career_safety(request.app,*review_text_fields(body.content),surface='goal_edit')
    if safety.blocked:raise GoalError(safety_reply(safety.category),422)
    command=SaveReview.model_validate(body.model_dump(exclude={'session_id'}))
    review=await thread(repo.reviews.save,w['review_id'],account,key,command,on_new_target=lambda:repo.goals.check_replacement(account,account_type))
    updated=await thread(repo.activate,account,w['session_id'],review,replacement_plan=account_type)
    request.app.state.workflow.launch(account,replace=updated['workspace']['run_id']!=w['run_id'])
    return await state(request,account)

class Chat(Contract):
    session_id:str=Field(pattern=r'^[0-9a-f]{24}$')
    expected_version:int=Field(strict=True,ge=1)
    message:ChatText=Field(max_length=600)
    mode:Literal['question','refine']='question'
    conversation:list[Message]=Field(default_factory=list,max_length=12)

class SummaryRequest(Contract):
    session_id:str=Field(pattern=r'^[0-9a-f]{24}$')
    expected_version:int=Field(strict=True,ge=1)
    research_id:str=Field(pattern=r'^[0-9a-f]{24}$')

class SummaryReply(Contract):
    reply:str=Field(min_length=1,max_length=30000)

@router.post('/summary',response_model=SummaryReply|OperationView,responses={202:{'model':OperationView}})
async def summary(body:SummaryRequest,request:Request,response:Response,account=Depends(owner),
                  key=Depends(request_key),prefer:str|None=Header(default=None,alias='Prefer')):
    if prefer=='respond-async':
        response.status_code=202
        workspace=await state(request,account)
        tasks=tuple(ProgressTask.model_validate(task) for task in workspace['tasks'])
        return await submit_operation(request,account,key,fingerprint(body.model_dump(mode='json')),'summary',body,setup=tasks)
    return await summarize(request,account,body)

@router.post('/messages',response_model=WorkspaceChatReply|OperationView,responses={202:{'model':OperationView},**MONTHLY_GOAL_RESPONSE})
async def message(body:Chat,request:Request,response:Response,account=Depends(owner),account_type=Depends(plan),prefer:str|None=Header(default=None,alias='Prefer'),idempotency_key:str|None=Header(default=None,alias='Idempotency-Key')):
    if prefer == 'respond-async':
        key=request_key(idempotency_key or '')
        response.status_code=202
        return await submit_operation(request,account,key,fingerprint(body.model_dump(mode='json')),'chat',body,account_type)
    return await answer_message(body,request,account,request_key(idempotency_key) if idempotency_key else str(uuid4()),account_type)

@router.get('/operations/{operation_id}',response_model=OperationView,responses={
    **MONTHLY_GOAL_RESPONSE,503:{'model':OperationError,'description':'Failed AI operation with its ID and safe validation diagnostics.'}})
async def operation(operation_id:str,request:Request,account=Depends(owner)):
    def failed(tasks):
        if tasks:request.state.operation_failure={'operation_id':operation_id,'tasks':jsonable_encoder(tasks)}
    def resume(kind,payload):
        body=OPERATION_BODIES[kind].model_validate(payload['body'])
        return operation_work(request,account,kind,body,payload['key'],payload['digest'],payload['account_type'])
    return await request.app.state.operations.read(account,operation_id,failed,resume)

OPERATION_BODIES={'jd':JDSource,'summary':SummaryRequest,'chat':Chat}

def operation_work(request,account,kind,body,key,digest,account_type):
    """The coroutine factory for a background operation, with a result that can be stored."""
    async def execute():
        if kind=='jd':result=await ingest_jd(body,request,account,key,digest,account_type)
        elif kind=='summary':result=await summarize(request,account,body)
        else:result=await answer_message(body,request,account,key,account_type)
        return jsonable_encoder(result)
    return execute

async def submit_operation(request,account,key,digest,kind,body,account_type=None,setup=()):
    work=operation_work(request,account,kind,body,key,digest,account_type)
    return await request.app.state.operations.submit(account,key,digest,kind,work,setup=setup,
        payload={'body':body.model_dump(mode='json'),'key':key,'digest':digest,'account_type':account_type})

async def answer_message(body,request,account,key,account_type=None):
    repo=store(request);digest=fingerprint(body.model_dump(mode='json'))
    if await thread(repo.chat_replay,account,key,digest,body.session_id):
        return {'reply':'Your requested career goal changes have already been saved.','proposed_skills':None,'edit_status':'saved','workspace':await state(request,account)}
    row=await thread(repo.check,account,body.session_id,body.expected_version)
    safety=await check_career_safety(request.app,body.message,surface='workspace_chat')
    if safety.blocked:return {'reply':safety_reply(safety.category),'proposed_skills':None}
    with research_budget(repo.goals.db,account,'chat',f'{body.session_id}:{key}'):
        answer=await focused_chat(request,account,row,body)
    if answer is not None:
        await thread(repo.check,account,body.session_id,body.expected_version)
        await thread(repo.touch,account,body.session_id)
        return answer.model_dump(mode='json')
    decision,review=await edit_goal(request,account,row,body)
    await thread(repo.check,account,body.session_id,body.expected_version)
    if decision.status=='off_topic':
        return {'reply':REFUSAL,'proposed_skills':None}
    if decision.status=='clarify':
        draft={'intent':decision.intent,'changes':[c.model_dump(mode='json') for c in decision.changes],
            'question':decision.reply[:600],'version':body.expected_version}
        await thread(repo.edit_draft,account,body.session_id,body.expected_version,draft)
        await thread(repo.touch,account,body.session_id)
        return {'reply':decision.reply,'proposed_skills':None,'edit_status':'clarifying'}
    if decision.status=='cancel':
        await thread(repo.edit_draft,account,body.session_id,body.expected_version,None)
        return {'reply':decision.reply,'proposed_skills':None,'edit_status':'cancelled'}
    content=apply_changes(review.content,decision.changes,decision.intent)
    updated=await thread(repo.reviews.save,review.id,account,key,SaveReview(expected_version=body.expected_version,
        content=content,acknowledge_context=decision.acknowledge_context),chat_receipt={'key':key,'hash':digest},
        on_new_target=lambda:repo.goals.check_replacement(account,account_type))
    if updated.version!=review.version:
        await thread(repo.activate,account,body.session_id,updated,chat_receipt={'key':key,'hash':digest},replacement_plan=account_type)
        request.app.state.workflow.launch(account,replace=True)
    else:
        await thread(repo.edit_draft,account,body.session_id,body.expected_version,None)
        await thread(repo.record_chat_receipt,account,body.session_id,{'key':key,'hash':digest})
    await thread(repo.touch,account,body.session_id)
    return {'reply':decision.reply,'proposed_skills':None,'edit_status':'saved','workspace':await state(request,account)}

@router.post('/retry',status_code=202,response_model=WorkspaceView)
async def retry(request:Request,account=Depends(owner)):
    repo=store(request);row=await thread(repo.row,account);w=row.get('workspace',{})
    if not w.get('review_id'):raise GoalError('No saved career goal is available.',404)
    restarted=False
    opportunity=getattr(request.app.state,'opportunities',None)
    job=await thread(opportunity.store.run_job,account,str(row['goal_id']),w['run_id'],full=True) if opportunity else None
    if job and job['finished'] and w.get('phase') in ('research_failed','ready'):
        await thread(opportunity.store.retry,job)
        await thread(repo.retry_phase,account,w)
    elif not job and w.get('phase') not in ('research_pending','researching','waiting_quota'):
        restarted=True
        await thread(repo.retry_phase,account,w,rotate=True)
    await thread(repo.touch,account,w['session_id'])
    request.app.state.workflow.launch(account,replace=restarted)
    return await state(request,account)

class Direction(Contract):
    expected_version:int=Field(strict=True,ge=1)
    index:int=Field(strict=True,ge=0,le=4)

@router.post('/direction',status_code=202,response_model=WorkspaceView,responses=MONTHLY_GOAL_RESPONSE)
async def direction(body:Direction,request:Request,account=Depends(owner),key=Depends(request_key),account_type=Depends(plan)):
    repo=store(request);row=await thread(repo.row,account);w=row.get('workspace',{})
    digest=fingerprint(body.model_dump())
    receipt=w.get('direction_receipt') or {}
    if receipt.get('key')==key:
        if receipt['hash']!=digest:raise GoalError(SAVE_FAILED)
        await thread(repo.goals.clear_discoveries,account)
        return await state(request,account)
    await thread(repo.goals.check_replacement,account,account_type)
    if w.get('kind')!='exploration' or not w.get('exploration_id'):raise GoalError('Start career exploration first.')
    draft=await thread(repo.goals.draft,w['exploration_id'],account)
    if draft.version!=body.expected_version or draft.next_question() or body.index>=len(draft.suggestions):raise GoalError(UPDATED_ELSEWHERE)
    suggestion=draft.suggestions[body.index]
    if w.get('review_id'):return await state(request,account)
    stamp=now()
    goal=CareerGoal(_id=stable_id(account,key,'exploration-context'),user_id=account,version=1,skill_mapping_version=MAPPING_VERSION,
        created_at=stamp,updated_at=stamp,target_type='career_exploration',field=suggestion.field,role=suggestion.role,
        interests=draft.interests,preferences=draft.preferences,skills=[],requirements_source='career_exploration',
        generation_version='pending-skills',generation=draft.generation,readiness='pending',exploration_draft_id=draft.id,exploration_draft_version=draft.version,
        source_cv_id=draft.cv.cv_id,source_cv_version=draft.cv.version,source_extraction_version=draft.cv.extraction_version,source_profile_version=draft.cv.profile_version)
    await thread(repo.goals.save_context,goal)
    content=JDExtraction(role=goal.role,field=goal.field,company=None,skills=[])
    review=await thread(repo.reviews.create_guidance,account,key,digest,goal,content,draft.generation)
    await thread(repo.activate,account,w['session_id'],review,replacement_plan=account_type,
        direction_receipt={'key':key,'hash':digest})
    await thread(repo.touch,account,w['session_id'])
    request.app.state.workflow.launch(account,replace=True)
    return await state(request,account)
