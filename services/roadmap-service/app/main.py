"""One saved adviser conversation with proposed and active plans beside it."""
import asyncio
import copy
import logging
from contextlib import asynccontextmanager
from datetime import datetime,timezone
from uuid import uuid5,NAMESPACE_URL
from fastapi import Depends,Request
from starlette.concurrency import run_in_threadpool as thread
from elo_shared.dev_reset import dev_reset_enabled
from elo_shared.dev_sample import run_sample,sample_mutation
from elo_shared.runtime import application,authenticated,Problem,begin,launch,operation_view,stamp,digest
from app.schemas import Message,OperationAccepted,Workspace,Plan,PlannedRoadmap
from app.schemas.roadmap import GeneratePlan,PlannerConfig,SaveConfig
from app.planning.capacity import Capacity,normalized
from app.planning.dev_sample import respond as sample_answers,sample_config
from app.planning.outlines import OUTLINE_SECONDS
from app.planning.chat import chat_turn
from app.planning.goal_alignment import require_goal_alignment
from app.planning.generator import PLANNING_SECONDS
from app.planning.outlines import accept_outline, prepare_outline
from app.planning.retired_settings import remove_retired_settings
from app.planning.practice import practice_digest,practice_totals
from app.planning.routes import register_planner
from app.planning.state import planner_state,retry_body,with_periods
from app.planning.state import plan_review, planning_source_changed
from app.planning.tasks import ensure_tasks,project_assignments,task_readiness
from app.planning.views import planner_view
from app.planning.weeks import prepare_week
from app.schemas.roadmap import DashboardSource

ROADMAP_CONTEXT_BYTES=250000

def create_app(store=None,upstream=None,model=None,clock=None):
    app=application('elo Roadmap Adviser API','ROADMAP',store=store,upstream=upstream,model=model,max_context_bytes=ROADMAP_CONTEXT_BYTES)
    app.state.clock=clock or (lambda:datetime.now(timezone.utc))
    shared_lifespan=app.router.lifespan_context
    @asynccontextmanager
    async def lifespan(instance):
        async with shared_lifespan(instance):
            await thread(remove_retired_settings,instance.state.store)
            yield
    app.router.lifespan_context=lifespan
    async def context(account, tolerate_unavailable=False, *, plan=None):
        try:source=await app.state.upstream.read('assessment','/api/v1/assessments/context',account['token'])
        except Problem as error:
            if not tolerate_unavailable or error.status in (401,403):raise
            source={'ready':False,'issues':[],'goal':None,'cv':None,'input_hash':None,'availability':'unavailable'}
        goal=source.get('goal') or {}
        if (plan and not (plan.get('assessment') or {}).get('inputs') and source.get('availability')!='unavailable'
                and (goal.get('_id') or 'goal' in source and source['goal'] is None)
                and plan['assessment_hash']!=source.get('input_hash')):
            try:
                prior=await app.state.upstream.read('assessment','/api/v1/assessments/'+plan['assessment_id'],account['token'])
            except Problem as error:
                if error.status!=404 and (not tolerate_unavailable or error.status in (401,403)):raise
            else:
                source={**source,'legacy_assessment_inputs':prior.get('inputs')}
        profile=account['profile']
        return {**source,'model_available':app.state.model.configured,'planning_defaults':{
            'application_date':profile.get('application_date'),'weekly_hours':profile.get('weekly_hours'),
            'availability_periods':profile.get('availability_periods',[])}}
    async def assessment(account):
        token=account['token']
        current=await app.state.upstream.read('assessment','/api/v1/assessments/current',token)
        def usable(value):
            profile=(value.get('result') or {}).get('skill_profile')
            return (value.get('stale') is False and profile and profile.get('status') in ('evaluated','partial','empty')
                and value.get('evaluation',{}).get('freshness')=='current')
        if usable(current):return current['result']
        if not current.get('ready'):raise Problem('Complete your selected CV and Career goal first.',409,'inputs_missing')
        if not current.get('operation') or current['operation']['status'] not in ('pending','running'):
            raise Problem('Evaluate your latest skills against your Career goal before generating a roadmap.',409,'assessment_required')
        for _ in range(60):
            await asyncio.sleep(2)
            state=await app.state.upstream.read('assessment','/api/v1/assessments/operation',token)
            operation=state.get('operation') or {}
            if operation.get('status')=='failed':
                error=operation.get('error') or {};raise Problem(error.get('detail','Assessment failed. Retry your saved planning message.'),409,error.get('code','assessment_failed'),operation.get('retry_after'))
            if state.get('result') and operation.get('status')=='succeeded':
                current=await app.state.upstream.read('assessment','/api/v1/assessments/current',token)
                if not usable(current):raise Problem('Your evaluation needs updating before planning. Update your evaluation and retry.',409,'assessment_required')
                return current['result']
        raise Problem('Assessment is still processing. Retry this saved planning message to reconnect.',503,'assessment_processing')
    async def worker(row,account):
        kind=row['pending']['kind']
        if kind=='outline_generate':
            if not row['pending']['body'].get('auto_accept',False):
                await prepare_outline(app,row,account,assessment,context)
                try:await prepare_week(app,row,account,context,initial=True)
                except Problem as error:
                    planner_state(row)['outline_candidate']['first_week_error']=error.detail
                return row
            state={**planner_state(row)}
            await prepare_outline(app,row,account,assessment,context,into=state)
            week_prepared=await prepare_week(app,row,account,context,initial=True,into=state)
            state=copy.deepcopy(state)
            latest=await app.state.upstream.account(account['token'])
            if latest['id']!=account['id']:raise Problem('Your account changed during creation.',401,'session')
            source=await context(latest,plan=state['active'])
            accept_outline(state,source,state['outline_candidate']['id'],app.state.clock(),
                require_first_week=week_prepared or state['active'] is None)
            latest=await app.state.upstream.account(account['token'])
            if latest['id']!=account['id']:raise Problem('Your account changed during creation.',401,'session')
            fresh=await context(latest)
            if planning_source_changed(source,fresh):
                raise Problem('Your inputs changed during creation. Retry creating your roadmap.',409,'inputs_changed')
            active=state['active']
            active['id']=str(uuid5(NAMESPACE_URL,account['id']+':roadmap:'+row['pending']['id']+':'+row['pending']['token']))
            active.update(pace_baseline_id=active['id'],updated_at=stamp(),request_hash=row['pending']['hash'])
            state['active']=await thread(app.state.store.save_result,account['id'],active)
            row['planner']=state
        elif kind=='week_generate':
            await prepare_week(app,row,account,context)
        elif kind=='message':await chat_turn(app,row,account,assessment,context)
        else:raise Problem('This kind of request is no longer supported. Start it again from the roadmap page.',409,'operation_retired')
        return row

    async def sync_saved_practice(account,row,assessment_before_workspace):
        if assessment_before_workspace.get('ready') is not True or assessment_before_workspace.get('availability')=='unavailable' or 'practice_digest' not in assessment_before_workspace:return assessment_before_workspace
        skills=practice_totals(planner_state(row)['active'])
        expected_digest=assessment_before_workspace['practice_digest']
        if practice_digest(skills)==expected_digest:return assessment_before_workspace
        try:
            await app.state.upstream.write('assessment','/internal/v1/assessments/skill-practice',account['token'],{'expected_digest':expected_digest,'skills':skills})
        except Problem as error:
            if error.status in (401,403):raise
            logging.getLogger('uvicorn.error').warning('Could not confirm skill practice update: %s',error.code)
            return assessment_before_workspace
        refreshed=await context(account,tolerate_unavailable=True,plan=planner_state(row)['active'])
        return assessment_before_workspace if refreshed.get('availability')=='unavailable' else refreshed

    def visible(row,source,account,time_zone=None):
        return {'version':row['version'],'messages':row['messages'],'draft':row.get('draft'),'active':row.get('active'),
            'assessment':row.get('assessment'),'operation':operation_view(row),'context':{k:v for k,v in source.items() if k not in ('evidence','legacy_assessment_inputs')},
            'stale':bool(row.get('active') and source.get('input_hash') and row['active']['assessment_hash']!=source['input_hash']),
            'retry_request':retry_body(row,'message'),'planner':planner_view(row,source,app.state.clock(),time_zone,free=account.get('account_type')!='premium')}

    @app.get('/api/v1/roadmaps/workspace',response_model=Workspace)
    async def workspace(request:Request,time_zone:str|None=None,account=Depends(authenticated)):
        row=await thread(app.state.store.load,account['id'])
        source=await context(account,tolerate_unavailable=True,plan=planner_state(row)['active'])
        if row.get('pending'):launch(app,account['id'],account['token'],worker)
        return visible(row,await sync_saved_practice(account,row,source),account,time_zone)
    @app.get('/api/v1/roadmaps/progress',response_model=OperationAccepted)
    async def progress(request:Request,account=Depends(authenticated)):
        row=await thread(app.state.store.progress,account['id'])
        if row.get('pending'):launch(app,account['id'],account['token'],worker)
        return {'version':row['version'],'operation':operation_view(row)}

    @app.get('/api/v1/roadmaps/dashboard-source',response_model=DashboardSource)
    async def dashboard_source(request:Request,account=Depends(authenticated)):
        row=await thread(app.state.store.load,account['id'])
        active=copy.deepcopy(planner_state(row)['active'])
        if not active:return {'version':row['version'],'active':None,'active_review':None,'task_readiness':{}}
        tasks=ensure_tasks(active)
        project_assignments(active)
        readiness={task['id']:task_readiness(task,tasks,active) for task in tasks if not task.get('removed')}
        return {'version':row['version'],'active':active,'active_review':plan_review(active,app.state.clock()),'task_readiness':readiness}

    @app.post('/api/v1/roadmaps/messages',status_code=202,response_model=OperationAccepted)
    async def message(body:Message,request:Request,account=Depends(authenticated)):
        row=await thread(app.state.store.load,account['id'])
        plan=planner_state(row)['active']
        source=await context(account,plan=plan)
        require_goal_alignment(plan,source)
        if not source['ready']:raise Problem('Complete your selected CV and extracted Career goal first.',409,'inputs_missing')
        row=await thread(begin,app.state.store,account['id'],body,'message',PLANNING_SECONDS)
        if row.get('pending'):launch(app,account['id'],account['token'],worker)
        return {'version':row['version'],'operation':operation_view(row)}

    async def mutate(body,account,action,operation=None,mark_baseline=False,allow_goal_replacement=False):
        row=await thread(app.state.store.load,account['id']);payload=body.model_dump(mode='json');key=payload['mutation_id']
        fingerprint=digest({'operation':operation,'payload':payload}) if operation else digest(payload)
        prior=next((r for r in row['receipts'] if r['id']==key),None)
        if prior:
            if prior['hash']!=fingerprint:raise Problem('This request key was used for a different change.')
            row=await thread(app.state.store.load,account['id'])
            source=await context(account,tolerate_unavailable=True,plan=planner_state(row)['active'])
            return visible(row,await sync_saved_practice(account,row,source),account)
        if row.get('pending'):raise Problem('Wait for the current adviser response before applying a change.')
        if row['version']!=body.expected_version:raise Problem('Your plan changed in another session. Reload before applying the change.')
        if len(row['receipts'])>=1000:raise Problem('This workspace reached its retained-operation capacity.',413,'workspace_capacity')
        plan=planner_state(row)['active']
        source=await context(account,tolerate_unavailable=True,plan=plan)
        if not allow_goal_replacement:require_goal_alignment(plan,source)
        updated=action(copy.deepcopy(row),source)
        fresh_account=await app.state.upstream.account(account['token'])
        if fresh_account['id']!=account['id']:raise Problem('Your account changed during saving.',401,'session')
        fresh=await context(fresh_account,tolerate_unavailable=True,plan=planner_state(updated)['active'])
        if not allow_goal_replacement:require_goal_alignment(plan,fresh)
        if fresh.get('input_hash')!=source.get('input_hash') or mark_baseline and planning_source_changed(source,fresh):raise Problem('Your selected inputs, evaluation or availability changed during saving. Refresh and retry.',409,'inputs_changed')
        updated['receipts'].append({'id':key,'hash':fingerprint})
        accepted=planner_state(updated)['active']
        if accepted and accepted!=planner_state(row)['active']:
            accepted['id']=str(uuid5(NAMESPACE_URL,account['id']+':roadmap:'+key))
            if mark_baseline:accepted['pace_baseline_id']=accepted['id']
            accepted['updated_at']=stamp()
            accepted['request_hash']=fingerprint
            updated['planner']['active']=await thread(app.state.store.save_result,account['id'],accepted)
        saved=await thread(app.state.store.cas,account['id'],row['version'],updated)
        return visible(saved,await sync_saved_practice(fresh_account,saved,fresh),fresh_account)

    register_planner(app,context,mutate,worker)

    if dev_reset_enabled():
        @app.post('/api/v1/roadmaps/dev/sample',include_in_schema=False)
        async def dev_sample(account=Depends(authenticated)):
            row=await thread(app.state.store.load,account['id'])
            today=Capacity(PlannerConfig(),app.state.clock()).today
            body=SaveConfig(**sample_mutation(row,config=sample_config(today)))
            def apply(current,source):
                config=with_periods(body.config,(source.get('planning_defaults') or {}).get('availability_periods'))
                planner_state(current)['config']=normalized(config,today).model_dump(mode='json')
                return current
            configured=await mutate(body,account,apply)
            started=await run_sample(app,account,GeneratePlan(**sample_mutation(configured,auto_accept=True)),'outline_generate',worker,sample_answers,OUTLINE_SECONDS,True)
            return {'version':started['version'],'operation':operation_view(started)}

    @app.get('/api/v1/roadmaps/history/{identifier}',response_model=PlannedRoadmap|Plan)
    async def history(identifier:str,request:Request,account=Depends(authenticated)):
        return await thread(app.state.store.result,account['id'],identifier)
    return app
app=create_app()
