"""One saved adviser conversation with proposed and active plans beside it."""
import asyncio
import copy
import logging
from contextlib import asynccontextmanager
from datetime import datetime,timezone
from uuid import uuid4,uuid5,NAMESPACE_URL
import httpx
from fastapi import Depends,Request
from starlette.concurrency import run_in_threadpool as thread
from elo_shared.admin_records import register_records
from elo_shared.dev_reset import dev_reset_enabled
from elo_shared.dev_sample import run_sample,sample_mutation
from elo_shared.plans import account_type
from elo_shared.runtime import application,authenticated,Problem,begin,launch,stamp,digest,MemoryStore,purge_store
from app.calendars.repository import Calendars
from app.calendars.routes import load_busy, register_calendars, revoke_google
from app.calendars.sync import background_sync, planning_intervals
from app.planning.calendar_busy import calendar_busy
from app.clients.decisions import DecisionsClient
from app.clients.notifications import Notifications
from app.schemas import Message,OperationAccepted,Workspace,Plan,PlannedRoadmap
from app.schemas.roadmap import GeneratePlan,PlannerConfig,SaveConfig
from app.planning.capacity import Capacity,normalized
from app.planning.dev_sample import respond as sample_answers,sample_config
from app.planning.chat import chat_turn
from app.planning.evidence import confirmation_store
from app.planning.goal_alignment import assessment_matches, require_goal_alignment
from app.planning import notices
from app.planning.generator import is_first_week_operation, stamp_generation_times, timed_generation_tasks
from app.planning.outlines import activate_outline
from app.planning.retired_settings import remove_retired_settings
from app.planning.practice import practice_digest,practice_totals,unrated_skill_count
from app.planning.routes import register_planner
from app.planning.state import planner_state,retry_body,roadmap_operation_view,with_periods
from app.planning.state import evaluation_current, plan_review, planning_basis_changed, planning_source_changed
from app.planning.tasks import task_readiness
from app.planning.views import planner_view
from app.planning.visibility import active_visibility, history_visibility
from app.planning.week_agent import plan_week, publish_week, resume_first_week, resume_next_window
from app.schemas.roadmap import DashboardSource

ROADMAP_CONTEXT_BYTES=250000

def create_app(store=None,upstream=None,model=None,clock=None,notifications=None):
    async def before_purge(instance,owner):
        await revoke_google(instance,owner)
        if isinstance(instance.state.evidence_confirmations,MemoryStore):
            await thread(purge_store,instance.state.evidence_confirmations,owner)
    app=application('elo Roadmap Adviser API','ROADMAP',store=store,upstream=upstream,model=model,max_context_bytes=ROADMAP_CONTEXT_BYTES,before_purge=before_purge)
    register_records(app, 'roadmaps', lambda state: state.store.results_collection,
                     ['schema_version', 'assessment_id', 'editable_tasks.title', 'assignments.title',
                      'milestones.title', 'created_at'])
    app.state.clock=clock or (lambda:datetime.now(timezone.utc))
    app.state.stamp_tasks=stamp_generation_times
    shared_lifespan=app.router.lifespan_context
    @asynccontextmanager
    async def lifespan(instance):
        async with httpx.AsyncClient() as client, httpx.AsyncClient(trust_env=False,follow_redirects=False) as notify_client, shared_lifespan(instance):
            instance.state.decisions=DecisionsClient(client)
            instance.state.notifications=notifications or Notifications(notify_client)
            await thread(remove_retired_settings,instance.state.store)
            instance.state.calendars=Calendars(instance.state.store)
            instance.state.evidence_confirmations=confirmation_store(instance.state.store)
            await thread(instance.state.calendars.remove_apple_passwords)
            instance.state.calendar_http=client
            refresh=asyncio.create_task(background_sync(instance))
            try:
                yield
            finally:
                refresh.cancel()
                await asyncio.gather(refresh,return_exceptions=True)
                await instance.state.notifications.drain()
    app.router.lifespan_context=lifespan
    async def after_operation(owner,pending,row):
        await app.state.notifications.send(notices.after_operation(app,owner,pending,row))
    app.state.after_operation=after_operation
    register_calendars(app)
    app.router.dependencies.append(Depends(load_busy))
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
                if error.code!='inputs_changed' and (not tolerate_unavailable or error.status in (401,403)):raise
            else:
                source={**source,'legacy_assessment_inputs':prior.get('inputs')}
        profile=account['profile']
        return {**source,'model_available':app.state.model.configured,'planning_defaults':{
            'application_date':profile.get('application_date'),'weekly_hours':profile.get('weekly_hours'),
            'availability_periods':profile.get('availability_periods',[])}}
    async def evaluation(account):
        """The current Evaluation, or an immediate conflict: a roadmap is never generated from an outdated or running Evaluation."""
        current=await app.state.upstream.read('assessment','/api/v1/assessments/current',account['token'])
        if not current.get('ready'):raise Problem('Complete your selected CV and Career goal first.',409,'inputs_missing')
        if (current.get('updating') or (current.get('operation') or {}).get('status') in ('pending','running')
                or (current.get('evaluation') or {}).get('processing')=='evaluating'):
            raise Problem('Your evaluation is still running. Generate again when it finishes.',409,'evaluation_running')
        profile=(current.get('result') or {}).get('skill_profile')
        if (current.get('stale') is False and profile and profile.get('status') in ('evaluated','partial','empty')
                and evaluation_current(current)):return current['result']
        raise Problem('Evaluate your latest skills against your Career goal before generating a roadmap.',409,'assessment_required')
    async def worker(row,account):
        if row['pending']['kind'] not in ('outline_generate','week_generate'):
            return await process(row,account)
        token=calendar_busy.set(await planning_intervals(app,account))
        try:
            return await process(row,account)
        finally:
            calendar_busy.reset(token)
    async def process(row,account):
        kind=row['pending']['kind']
        if kind=='outline_generate':
            await activate_outline(app,row,account,evaluation,context)
        elif kind=='week_generate':
            mode='first' if is_first_week_operation(row['pending']) else 'revise' if row['pending']['body'].get('revision') else 'next'
            await publish_week(app,row,account,context,mode=mode)
        elif kind=='message':await chat_turn(app,row,account,evaluation,context)
        else:raise Problem('This kind of request is no longer supported. Start it again from the roadmap page.',409,'operation_retired')
        return row

    async def sync_saved_practice(account,row,assessment_before_workspace):
        if assessment_before_workspace.get('ready') is not True or assessment_before_workspace.get('availability')=='unavailable' or 'practice_digest' not in assessment_before_workspace:return assessment_before_workspace
        skills=practice_totals(planner_state(row)['active'])
        expected_digest=assessment_before_workspace['practice_digest']
        version=row['version']
        projected=assessment_before_workspace.get('practice_roadmap_version')
        if projected is not None and projected>=version:return assessment_before_workspace
        unchanged=practice_digest(skills)==expected_digest
        if unchanged and ('practice_roadmap_version' not in assessment_before_workspace or version==0):return assessment_before_workspace
        try:
            latest=await thread(app.state.store.progress,account['id'])
            if latest['version']!=version:return assessment_before_workspace
            await app.state.upstream.write('assessment','/internal/v1/assessments/skill-practice',account['token'],
                                           {'expected_digest':expected_digest,'roadmap_version':version,'skills':skills})
        except Problem as error:
            if error.status in (401,403):raise
            logging.getLogger('uvicorn.error').warning('Could not confirm skill practice update: %s',error.code)
            return assessment_before_workspace
        if unchanged:return assessment_before_workspace
        refreshed=await context(account,tolerate_unavailable=True,plan=planner_state(row)['active'])
        return assessment_before_workspace if refreshed.get('availability')=='unavailable' else refreshed

    def visible(row,source,account,time_zone=None):
        now=app.state.clock()
        access=active_visibility(planner_state(row),account,now)
        planner=planner_view(row,source,now,access,account,time_zone)
        messages=[{k:v for k,v in message.items() if k not in ('plan_next_week','_exclude_from_model')} for message in row['messages']]
        return {'version':row['version'],'messages':messages,'draft':access.legacy_plan(row.get('draft')),'active':access.legacy_plan(row.get('active')),
            'assessment':row.get('assessment'),'operation':roadmap_operation_view(row,account),'context':{**{k:v for k,v in source.items() if k not in ('evidence','legacy_assessment_inputs','practice_roadmap_version')},'unrated_skills':unrated_skill_count(source)},
            'stale':bool(row.get('active') and source.get('input_hash') and not assessment_matches(row['active'],source)),
            'tasks':timed_generation_tasks({**row,'planner':planner},free=access.free),
            'retry_request':retry_body(row,'message'),'planner':planner}

    @app.get('/api/v1/roadmaps/workspace',response_model=Workspace)
    async def workspace(request:Request,time_zone:str|None=None,account=Depends(authenticated)):
        row=await thread(app.state.store.load,account['id'])
        source=await context(account,tolerate_unavailable=True,plan=planner_state(row)['active'])
        if row.get('pending'):launch(app,account['id'],account['token'],worker)
        else:row=await resume_next_window(app,account,await resume_first_week(app,account,row,worker),worker)
        view=visible(row,await sync_saved_practice(account,row,source),account,time_zone)
        planner=view['planner']
        app.state.notifications.later(notices.backlog(account['id'],planner_state(row),planner['active'],planner['active_sessions'],app.state.clock()))
        return view
    @app.get('/api/v1/roadmaps/progress',response_model=OperationAccepted)
    async def progress(request:Request,account=Depends(authenticated)):
        row=await thread(app.state.store.progress,account['id'])
        if row.get('pending'):launch(app,account['id'],account['token'],worker)
        else:row=await resume_next_window(app,account,await resume_first_week(app,account,await thread(app.state.store.load,account['id']),worker),worker)
        return {'version':row['version'],'operation':roadmap_operation_view(row,account)}

    @app.get('/api/v1/roadmaps/dashboard-source',response_model=DashboardSource)
    async def dashboard_source(request:Request,account=Depends(authenticated)):
        row=await thread(app.state.store.load,account['id'])
        state=planner_state(row)
        active=active_visibility(state,account,app.state.clock()).plan_view(copy.deepcopy(state['active']))
        if not active:return {'version':row['version'],'active':None,'active_review':None,'task_readiness':{}}
        tasks=active['editable_tasks']
        readiness={task['id']:task_readiness(task,tasks,active) for task in tasks if not task.get('removed')}
        return {'version':row['version'],'active':active,'active_review':plan_review(active,app.state.clock()),'task_readiness':readiness}

    @app.post('/api/v1/roadmaps/messages',status_code=202,response_model=OperationAccepted)
    async def message(body:Message,request:Request,account=Depends(authenticated)):
        row=await thread(app.state.store.load,account['id'])
        plan=planner_state(row)['active']
        source=await context(account,plan=plan)
        require_goal_alignment(plan,source)
        if not source['ready']:raise Problem('Complete your selected CV and extracted Career goal first.',409,'inputs_missing')
        row=await thread(begin,app.state.store,account['id'],body,'message')
        if row.get('pending'):launch(app,account['id'],account['token'],worker)
        return {'version':row['version'],'operation':roadmap_operation_view(row,account)}

    async def mutate(body,account,action=None,operation=None,mark_baseline=False,allow_goal_replacement=False,*,prepare=None):
        row=await thread(app.state.store.load,account['id']);payload=body.model_dump(mode='json');key=payload['mutation_id']
        fingerprint=digest({'operation':operation,'payload':payload}) if operation else digest(payload)
        def receipt(saved):
            return next((r for r in saved['receipts'] if r['id']==key),None)
        async def replay(saved,prior):
            if prior['hash']!=fingerprint:raise Problem('Something went wrong saving this. Refresh the page and try again.')
            source=await context(account,tolerate_unavailable=True,plan=planner_state(saved)['active'])
            return {**visible(saved,await sync_saved_practice(account,saved,source),account),**prior.get('result',{})}
        if prior:=receipt(row):
            return await replay(row,prior)
        conflict_code='version_conflict' if prepare else 'conflict'
        if row['version']!=body.expected_version and (prepare or not row.get('pending')):
            raise Problem('This was updated somewhere else. Refresh to see the latest, then try again.',409,conflict_code)
        if row.get('pending'):raise Problem('Wait for the current adviser response before applying a change.')
        if len(row['receipts'])>=1000:raise Problem('You’ve reached the limit of changes for this roadmap.',413,'workspace_capacity')
        plan=planner_state(row)['active']
        source=await context(account,tolerate_unavailable=True,plan=plan)
        if not allow_goal_replacement:require_goal_alignment(plan,source)
        updated=copy.deepcopy(row);result={}
        prepared=await prepare(updated,source) if prepare else None
        if action:updated=action(updated,source)
        fresh_account=await app.state.upstream.account(account['token'])
        if fresh_account['id']!=account['id']:raise Problem('Your account changed during saving.',401,'session')
        fresh=await context(fresh_account,tolerate_unavailable=True,plan=planner_state(updated)['active'])
        if not allow_goal_replacement:require_goal_alignment(plan,fresh)
        if planning_basis_changed(source,fresh) or (mark_baseline or prepare) and planning_source_changed(source,fresh):raise Problem('Your goal, CV or availability changed during saving. Refresh and retry.',409,'inputs_changed')
        if prepared:result=prepared(updated,fresh_account,fresh)
        updated['receipts'].append({'id':key,'hash':fingerprint,**({'result':result} if prepared else {})})
        accepted=planner_state(updated)['active']
        if accepted and accepted!=planner_state(row)['active']:
            accepted['id']=str(uuid4() if prepared else uuid5(NAMESPACE_URL,account['id']+':roadmap:'+key))
            if mark_baseline:accepted['pace_baseline_id']=accepted['id']
            accepted['updated_at']=stamp()
            accepted['request_hash']=fingerprint
            updated['planner']['active']=await thread(app.state.store.save_result,account['id'],accepted)
        try:saved=await thread(app.state.store.cas,account['id'],row['version'],updated)
        except Problem as error:
            if not prepare or error.status!=409:raise
            latest=await thread(app.state.store.load,account['id'])
            if prior:=receipt(latest):return await replay(latest,prior)
            raise Problem(error.detail,409,conflict_code) from None
        return {**visible(saved,await sync_saved_practice(fresh_account,saved,fresh),fresh_account),**result}

    register_planner(app,context,mutate,worker,evaluation)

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
            started=await run_sample(app,account,GeneratePlan(**sample_mutation(configured,auto_accept=True)),'outline_generate',worker,sample_answers,True)
            return {'version':started['version'],'operation':roadmap_operation_view(started,account)}

    @app.get('/api/v1/roadmaps/history/{identifier}',response_model=PlannedRoadmap|Plan)
    async def history(identifier:str,request:Request,account=Depends(authenticated)):
        plan=await thread(app.state.store.result,account['id'],identifier)
        if account_type(account)=='premium':
            return plan
        row=await thread(app.state.store.load,account['id'])
        access=history_visibility(planner_state(row),plan,app.state.clock(),account)
        return access.plan_view(plan) if plan.get('schema_version')=='roadmap-v2' else access.legacy_plan(plan)
    return app
app=create_app()
