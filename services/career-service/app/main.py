"""Authenticated previews, LangGraph research and one autosaved career workspace."""
import os
from contextlib import asynccontextmanager
from pathlib import PurePosixPath
from uuid import UUID
import httpx
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from elo_shared.admin_records import register_records
from elo_shared.dev_reset import dev_reset_enabled
from elo_shared.owner_data import delete_owner_data
from app.api.v1.dependencies import owner, plan
from app.core.auth import session_account_id
from app.repositories.account_deletion import delete_account_data
from app.dev_sample import save_sample_goal
from app.ai.adapter import AIAdapter
from app.ai.config import AISettings
from app.ai.routing import ModelRouter,opportunity_models
from app.ai.errors import AIError
from app.ai.jd_scope import CareerScopeError
from app.clients.cvs import CvClient
from app.clients.assessment import AssessmentClient, TIMEOUT_SECONDS as ASSESSMENT_TIMEOUT
from app.clients.decisions import DecisionsClient
from app.clients.jobs import JobsClient
from app.clients.roadmap import RoadmapClient
from app.assessment.inputs import AssessmentInputChanges
from app.repositories.research_budget import ResearchLimit
from app.repositories.goals import GoalStore, GoalError, MonthlyGoalLimit
from app.repositories.operations import MongoOperationStore
from app.repositories.pip_chats import MemoryPipChatStore, MongoPipChatStore, PipChatNotFound, forget_source
from app.api.v1.assessment_input import router as assessment_input_router
from app.api.v1.goals import router as goals_router
from app.api.v1.cv_confirmation import router as cv_confirmation_router
from app.repositories.research import ResearchStore
from app.clients.search_sources import SourceAPIs
from app.repositories.workspace import WorkspaceStore
from app.workflows.career import CareerWorkflow
from app.workflows.opportunity.engine import OpportunityEngine
from app.workflows.sub_skill_fill import SubSkillFiller
from app.ai.opportunity_config import OpportunitySettings
from app.api.v1.opportunity import router as opportunity_router
from app.api.v1.interview_prep import router as interview_prep_router
from app.api.v1.role_summary import router as role_summary_router
from app.api.v1.research_brief import router as research_brief_router
from app.workflows.operations import Operations,OperationConflict
from app.api.v1.workspace import router as workspace_router
from app.repositories.reviews import ReviewStore
from app.workflows.discovery import DiscoveryEngine
from app.api.v1.discovery import router as discovery_router
from app.api.v1.pip import router as pip_router
from pymongo import MongoClient
from pymongo.errors import PyMongoError
from app.domain.preview import run_preview
from app.schemas.preview import MAX_BODY, MAX_FILE, MAX_FILE_MIB, MAX_JD_TEXT, Preview, JDPreview, UrlInput, ImportErrorView, MONTHLY_GOAL_RESPONSE
from app.clients.public_url import URL_IMPORT_FAILED
from app.core.user_messages import AI_BUSY, AI_FAILED, AI_TIMEOUT, AI_TOO_LONG, FORM_INVALID, NOT_AVAILABLE, STORAGE_UNAVAILABLE


AI_ERROR_MESSAGES={
    'timeout':AI_TIMEOUT,
    'rate_limited':AI_BUSY,
    **dict.fromkeys(('input_limit','context_limit','output_limit'),AI_TOO_LONG),
    **dict.fromkeys(('not_configured','unsupported_structured_output','provider_auth','provider_configuration','provider_schema',
        'provider_parameter','provider_access','model_unavailable'),NOT_AVAILABLE)}


def body_too_large(path):
    return f'This file is too big. Choose one under {MAX_FILE_MIB} MB.' if path.endswith('/document') else AI_TOO_LONG


class BodyLimit:
    def __init__(self, app): self.app = app

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)
        path = scope['path']
        if path.endswith('/document'):
            maximum = MAX_BODY
        elif path == '/api/v1/career/pip/records':
            maximum = 1024 * 1024
        elif '/career/workspace/' in path:
            maximum = 256 * 1024
        elif '/explorations/' in path:
            maximum = 96 * 1024
        else:
            maximum = 16 * 1024
        headers = dict(scope.get('headers', []))
        try: declared = int(headers.get(b'content-length', b'0'))
        except ValueError: declared = maximum + 1
        if declared < 0 or declared > maximum:
            return await JSONResponse({'detail':body_too_large(scope['path'])},413,
                headers={'Cache-Control':'no-store'})(scope, receive, send)
        size = 0
        async def limited_receive():
            nonlocal size
            message = await receive()
            size += len(message.get('body', b''))
            if size > maximum:
                raise HTTPException(413, body_too_large(scope['path']))
            return message
        await self.app(scope, limited_receive, send)


def create_app(profile_client=None, processor=run_preview, database=None, ai=None, cv_client=None, review_store=None, research_client=None, context_ai=None, assessment_client=None, decisions_client=None, roadmap_client=None, jobs_client=None):
    @asynccontextmanager
    async def lifespan(app):
        app.state.role_summary_tasks = {}
        app.state.brief_tasks = {}
        mongo = None
        db = database
        if db is None and os.getenv('MONGODB_URI'):
            mongo = MongoClient(os.environ['MONGODB_URI'], tz_aware=True, serverSelectionTimeoutMS=5000)
            db = mongo[os.getenv('MONGODB_DATABASE','elo_career')]
        app.state.operations = Operations(MongoOperationStore(db) if db is not None else None)
        app.state.pip_chats = MongoPipChatStore(db) if db is not None else MemoryPipChatStore()
        app.state.goal_store = GoalStore(db, app.state.pip_chats) if db is not None else None
        app.state.review_store = review_store if review_store is not None else ReviewStore(db) if db is not None else None
        app.state.research_store = ResearchStore(db) if db is not None else None
        if app.state.research_store is not None:
            await run_in_threadpool(app.state.research_store.ensure_indexes)
        if app.state.goal_store is not None:
            try:
                await run_in_threadpool(app.state.goal_store.ensure_indexes)
                await run_in_threadpool(app.state.operations.store.ensure_indexes)
                await run_in_threadpool(app.state.pip_chats.ensure_indexes)
            except PyMongoError:
                if mongo is not None: mongo.close()
                raise RuntimeError('Career storage could not connect. Check database setup.') from None
        model_settings=AISettings.from_env() if ai is None else None
        async with httpx.AsyncClient(trust_env=True, follow_redirects=False) as ai_client:
            primary=ai or AIAdapter(model_settings,ai_client)
            context=primary if ai is None else context_ai
            app.state.ai=ModelRouter(primary,context) if context is not None else primary
            app.state.research_client = research_client or SourceAPIs.from_environment(ai_client)
            app.state.decisions = decisions_client or DecisionsClient(ai_client)
            if app.state.research_store is not None:
                app.state.research_store.policy=getattr(app.state.research_client,'cache_policy',app.state.research_store.policy)
            app.state.workspace_store = WorkspaceStore(app.state.goal_store,app.state.review_store,app.state.research_store) if db is not None else None
            app.state.workflow = await run_in_threadpool(CareerWorkflow,app,db) if db is not None else None
            opportunity_settings=OpportunitySettings.from_env()
            opportunity_ai=opportunity_models(primary,context,model_settings,opportunity_settings,ai_client)
            app.state.opportunities=OpportunityEngine(app,db,opportunity_settings,opportunity_ai) if db is not None else None
            app.state.discovery=DiscoveryEngine(app,db,opportunity_ai,app.state.opportunities.source) if db is not None else None
            app.state.chat_ai=opportunity_ai if getattr(opportunity_ai,'context_enabled',False) else app.state.ai
            app.state.sub_skills=SubSkillFiller(app,db) if db is not None else None
            if app.state.sub_skills is not None:app.state.goal_store.after_save=app.state.sub_skills.notify_threadsafe
            async with httpx.AsyncClient(base_url=os.getenv('CV_SERVICE_URL','http://cv-service:8000'),
                    timeout=5, trust_env=False, follow_redirects=False) as cv_http:
                app.state.cv = cv_client or CvClient(cv_http)
                try:
                    async with profile_lifespan(app), assessment_lifespan(app), pip_lifespan(app): yield
                finally:
                    if app.state.sub_skills is not None:
                        app.state.goal_store.after_save=None
                        await app.state.sub_skills.close()
                    if app.state.discovery is not None:await app.state.discovery.close()
                    if app.state.opportunities is not None:await app.state.opportunities.close()
                    await app.state.operations.close()
                    if app.state.workflow is not None: await app.state.workflow.close()
                    if research_client is None: await app.state.research_client.aclose()
                    if mongo is not None: mongo.close()

    @asynccontextmanager
    async def profile_lifespan(app):
        if profile_client is not None:
            app.state.profile_client = profile_client
            yield
        else:
            async with httpx.AsyncClient(base_url=os.getenv('PROFILE_SERVICE_URL', 'http://profile-service:8000'),
                                         timeout=5, follow_redirects=False, trust_env=False) as client:
                app.state.profile_client = client
                yield

    @asynccontextmanager
    async def assessment_lifespan(app):
        if assessment_client is not None:
            app.state.assessment = assessment_client
            try: yield
            finally: await assessment_client.close()
            return
        async with httpx.AsyncClient(base_url=os.getenv('ASSESSMENT_SERVICE_URL', 'http://assessment-service:8000'),
                                     timeout=ASSESSMENT_TIMEOUT, follow_redirects=False, trust_env=False) as client:
            app.state.assessment = AssessmentClient(client)
            try: yield
            finally: await app.state.assessment.close()

    @asynccontextmanager
    async def pip_lifespan(app):
        async with httpx.AsyncClient(base_url=os.getenv('ROADMAP_SERVICE_URL', 'http://roadmap-service:8000'),
                    timeout=5, follow_redirects=False, trust_env=False) as roadmap_http, \
                httpx.AsyncClient(base_url=os.getenv('JOBS_SERVICE_URL', 'http://jobs-service:8000'),
                    timeout=5, follow_redirects=False, trust_env=False) as jobs_http:
            app.state.roadmap = roadmap_client or RoadmapClient(roadmap_http)
            app.state.jobs = jobs_client or JobsClient(jobs_http)
            yield

    app = FastAPI(title='elo Career API', version='0.2.0', lifespan=lifespan,
        description='One automatically saved career workspace per account. Public research starts after the goal is saved, with observed progress and scoped chat. Exploration follows a separate graph.')
    app.add_middleware(BodyLimit)
    register_records(app, 'career', lambda state: state.goal_store.goals,
                     ['role', 'company', 'field', 'employment_type',
                      'location', 'skills.name', 'version', 'created_at', 'updated_at'],
                     filters={'record_type': 'goal'}, presence=True)
    app.add_middleware(AssessmentInputChanges)
    app.include_router(assessment_input_router)
    app.include_router(discovery_router)
    app.include_router(opportunity_router)
    app.include_router(interview_prep_router)
    app.include_router(role_summary_router)
    app.include_router(research_brief_router)
    app.include_router(workspace_router)
    app.include_router(cv_confirmation_router)
    app.include_router(goals_router)
    app.include_router(pip_router)

    @app.exception_handler(ValidationError)
    async def model_error(request, error):
        return JSONResponse({'detail':AI_FAILED},503)

    @app.exception_handler(GoalError)
    async def goal_error(request, error):
        return JSONResponse({'detail':error.message,**getattr(request.state,'operation_failure',{}),**({'code':error.code} if isinstance(error,(OperationConflict,CareerScopeError,MonthlyGoalLimit,ResearchLimit,PipChatNotFound)) else {})},error.status)

    @app.exception_handler(PyMongoError)
    async def storage_error(request, error):
        return JSONResponse({'detail':STORAGE_UNAVAILABLE},503)

    @app.exception_handler(AIError)
    async def ai_error(request, error):
        status=429 if error.code == 'rate_limited' else 422 if error.code=='input_limit' else 409 if error.code=='stale_input' else 503
        payload={'detail':AI_ERROR_MESSAGES.get(error.code,AI_FAILED),'code':error.code,**getattr(request.state,'operation_failure',{})}
        if error.provider_error:payload['provider_error']=error.provider_error
        if error.code == 'rate_limited':
            payload['limit_scope'] = error.limit_scope
            if error.retry_after is not None:payload['retry_after'] = error.retry_after
        if error.reason:
            payload['detail']=AI_FAILED
            payload['diagnostic']={'reason':error.reason,'fields':list(error.fields)}
            if error.violations:payload['diagnostic']['violations']=list(error.violations)
        operation_id=request.path_params.get('operation_id')
        if operation_id:payload['operation_id']=operation_id
        headers = {'Retry-After': str(error.retry_after)} if error.retry_after is not None else None
        return JSONResponse(payload,status,headers=headers)


    @app.middleware('http')
    async def no_storage(request, call_next):
        response = await call_next(request)
        response.headers['Cache-Control'] = 'no-store'
        response.headers['Pragma'] = 'no-cache'
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid(request, exc):
        return JSONResponse({'detail':URL_IMPORT_FAILED if request.url.path.endswith('/url') else FORM_INVALID},422)

    async def new_goal_preview(request: Request, account=Depends(owner), account_type=Depends(plan)):
        store = request.app.state.goal_store
        if store is not None:
            await run_in_threadpool(store.check_replacement, account, account_type)

    @app.get('/health', include_in_schema=False)
    async def health(): return {'status':'ok'}

    @app.delete('/internal/v1/career/pip/cv/{cv_id}', status_code=204, include_in_schema=False)
    async def delete_cv_chat(cv_id: UUID, request: Request, account: str = Depends(session_account_id)):
        await run_in_threadpool(forget_source, request.app.state.pip_chats, account, 'cv_review', str(cv_id))

    @app.delete('/internal/v1/career/account', status_code=204, include_in_schema=False)
    async def delete_account(request: Request, account: str = Depends(session_account_id)):
        store = request.app.state.goal_store
        if store is None: raise HTTPException(503, NOT_AVAILABLE)
        for tasks in (request.app.state.brief_tasks, request.app.state.role_summary_tasks):
            for task in [task for key, task in tasks.items() if key[0] == account]:
                task.cancel()
        await run_in_threadpool(delete_account_data, store.db, account)
        request.app.state.operations.cancel_owner(account)

    if dev_reset_enabled():
        @app.post('/api/v1/career/dev/reset', include_in_schema=False)
        async def dev_reset(request: Request, account: str = Depends(owner)):
            store = request.app.state.goal_store
            if store is None: raise HTTPException(503, NOT_AVAILABLE)
            return {'deleted': await run_in_threadpool(delete_owner_data, store.db, account)}

        @app.post('/api/v1/career/dev/sample', include_in_schema=False)
        async def dev_sample(request: Request, account: str = Depends(owner)):
            store = request.app.state.goal_store
            if store is None: raise HTTPException(503, NOT_AVAILABLE)
            current = await run_in_threadpool(save_sample_goal, store, account)
            return {'goal_id': current['goal'].id, 'selection_version': current['selection_version']}

    errors = {**{status: {'model': ImportErrorView} for status in (400,401,403,413,415,422,429,503)}, **MONTHLY_GOAL_RESPONSE}

    @app.post('/api/v1/career/imports/url', response_model=JDPreview, responses=errors,
        dependencies=[Depends(new_goal_preview)], tags=['J06 URL preview'])
    async def url(data: UrlInput):
        result = await run_in_threadpool(processor, 'url', data.url.encode('utf-8'), '')
        if len(result['text']) > MAX_JD_TEXT:
            raise HTTPException(422, URL_IMPORT_FAILED)
        return result

    @app.post('/api/v1/career/explorations/cv/document', response_model=Preview, responses=MONTHLY_GOAL_RESPONSE,
        dependencies=[Depends(new_goal_preview)], tags=['J08 temporary CV context'])
    @app.post('/api/v1/career/imports/document', response_model=JDPreview, responses=errors, tags=['J07 document preview'],
        dependencies=[Depends(new_goal_preview)],
        openapi_extra={'requestBody': {'required': True, 'content': {'multipart/form-data': {'schema': {
            'type': 'object', 'required': ['file'], 'properties': {'file': {'type': 'string', 'format': 'binary', 'description': f'Maximum file size is {MAX_FILE_MIB} MiB.'}},
            'additionalProperties': False}}}}})
    async def document(request: Request):
        if not request.headers.get('content-type','').lower().startswith('multipart/form-data;'):
            raise HTTPException(415, 'Upload one PDF, Word or text file.')
        async with request.form(max_files=1, max_fields=0) as form:
            file = form.get('file')
            if len(form.multi_items()) != 1 or not isinstance(file, UploadFile):
                raise HTTPException(422, 'Choose one file to upload.')
            name = PurePosixPath((file.filename or 'document').replace('\\','/')).name[:160]
            extension = PurePosixPath(name).suffix.lower()
            types = {'.pdf':{'application/pdf'}, '.docx':{'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}, '.txt':{'text/plain'}}
            if extension not in types or file.content_type not in types[extension] | {'application/octet-stream'}:
                raise HTTPException(422, 'Choose a PDF, Word or text file whose type matches its name.')
            data = await file.read(MAX_FILE + 1)
            if not data or len(data) > MAX_FILE:
                raise HTTPException(413 if data else 422, f'Choose a file that isn’t empty and is under {MAX_FILE_MIB} MB.')
            result = await run_in_threadpool(processor, 'document', data, extension)
            if request.url.path == '/api/v1/career/imports/document' and len(result['text']) > MAX_JD_TEXT:
                raise HTTPException(422, 'The job description exceeds 8,000 characters. Paste a shorter description; nothing was truncated.')
            return {'kind':'document','source_name':name, **result}

    return app


app = create_app()
