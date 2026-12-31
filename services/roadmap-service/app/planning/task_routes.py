import copy
from datetime import date
from uuid import NAMESPACE_URL, uuid5
from zoneinfo import ZoneInfo
from fastapi import Depends, Request
from starlette.concurrency import run_in_threadpool as thread
from elo_shared.plans import account_type
from elo_shared.runtime import ErrorView, Problem, authenticated, begin, launch, stamp
from app.planning.capacity import calendar_busy, calendar_windows, require_calendar_slots
from app.planning.curate import confirm_dates, curate_tasks
from app.planning.sessions import locate, remove_task
from app.planning.state import planner_state, require_active_plan, roadmap_operation_view, saved_config
from app.planning.goal_alignment import assessment_matches, goal_alignment
from app.planning.milestone_membership import mark_membership_review
from app.planning.tasks import ensure_tasks, find_task, project_assignments, requirement_ids, schedule_warnings, set_task_status, task_readiness, validate_links
from app.planning.visibility import active_visibility
from app.planning.weeks import WEEK_ALLOWANCE_DESCRIPTION, WEEK_ALLOWANCE_USED, block_on, check_basis, check_week_allowance, find_window, week_block, window_access
from app.schemas.curate import CurateTasks, CuratedWorkspace
from app.schemas.planner import Workspace
from app.schemas.roadmap import OperationAccepted
from app.schemas.tasks import AddTask, EditTask, RemoveTask, ChangeTaskStatus, ReplanRequest, ReplanTask, SaveTaskNotes, TaskList
from app.schemas.weeks import GenerateWeek


def check_calendar(plan, slots):
    if slots and calendar_busy.get():
        require_calendar_slots(calendar_windows(ZoneInfo(plan['config']['time_zone'])), slots)


def register_task_routes(app,context,mutate,worker):
    prefix='/api/v1/roadmaps/planner/tasks'

    @app.get(prefix,response_model=TaskList)
    async def tasks(request:Request,start_date:date|None=None,end_date:date|None=None,account=Depends(authenticated)):
        if (start_date is None)!=(end_date is None) or (start_date and end_date<start_date):
            raise Problem('Choose a valid start and end date.',422,'validation')
        row = await thread(app.state.store.load, account['id'])
        state = planner_state(row)
        plan = copy.deepcopy(require_active_plan(state))
        source=await context(account,tolerate_unavailable=True,plan=plan)
        alignment=goal_alignment(plan,source)
        changed={change['ref'] for change in alignment['changes']}
        plan=active_visibility(state,account,app.state.clock()).plan_view(plan)
        all_tasks=plan['editable_tasks']; result=[]
        for task in all_tasks:
            if task.get('removed'):continue
            slots=task['schedule']
            if start_date and not any(start_date<=date.fromisoformat(str(s['date']))<=end_date for s in slots) and sum(s['duration_minutes'] for s in slots)>=task['estimated_minutes']:continue
            view=copy.deepcopy(task)
            view['readiness']=task_readiness(task,all_tasks,plan)
            snapshot_changed=(task.get('requirement_source_hash',plan.get('assessment_hash'))!=plan.get('assessment_hash') or
                task.get('requirement_source_id',plan.get('assessment_id'))!=plan.get('assessment_id'))
            view['stale_requirement_refs']=[ref for ref in task['requirement_refs'] if snapshot_changed or (ref in changed and (task.get('goal_skill_version') is None or task.get('goal_skill_version') != (source.get('inputs') or {}).get('goal_skill_versions',{}).get(ref))) or alignment['status']=='misaligned' or ref not in requirement_ids(plan)]
            view['unscheduled_minutes']=max(0,task['estimated_minutes']-sum(s['duration_minutes'] for s in slots))
            result.append(view)
        if source.get('availability')=='unavailable':freshness='unavailable'
        elif source.get('ready') is not True or not source.get('input_hash'):freshness='not_ready'
        elif not plan.get('assessment_hash'):freshness='unavailable'
        else:freshness='current' if assessment_matches(plan,source) else 'stale'
        return {'version':row['version'],'plan_id':plan['id'],
            'goal_alignment':alignment,'stale':bool(source.get('input_hash') and not assessment_matches(plan,source)),
            'source_unavailable':source.get('availability')=='unavailable','freshness':freshness,
            'tasks':result,'warnings':schedule_warnings(plan,app.state.clock())}

    @app.post(prefix+'/add',response_model=Workspace)
    async def add(body:AddTask,request:Request,account=Depends(authenticated)):
        def apply(row,_source):
            plan = require_active_plan(planner_state(row))
            tasks=ensure_tasks(plan)
            if len(tasks)>=1000:raise Problem('This roadmap reached its task capacity.',413,'workspace_capacity')
            task={**body.task.model_dump(mode='json'),'id':str(uuid5(NAMESPACE_URL,account['id']+':task:'+str(body.mutation_id))),
                'requirement_source_hash':plan.get('assessment_hash'),
                'requirement_source_id':plan.get('assessment_id'),
                'status':'not_started','completed_at':None,'evidence_note':None,'history':[],
                'removed':False,'removal':None,'definition_review_required':False,'origin':'user','generated_key':None,'overrides':[], 'source_assignment':None}
            check_calendar(plan, task['schedule'])
            validate_links(plan,task);tasks.append(task)
            mark_membership_review(plan,[task.get('milestone_key')]);project_assignments(plan)
            return row
        return await mutate(body,account,apply,operation='tasks.add')

    @app.post(prefix+'/curate',response_model=CuratedWorkspace,responses={
        402:{'model':ErrorView,'description':'The requested dates require roadmap access.'},
        409:{'model':ErrorView,'description':'The workspace or planning inputs changed.'},
        422:{'model':ErrorView,'description':'A requested date is in the past or the request is invalid.'}})
    async def curate(body:CurateTasks,request:Request,account=Depends(authenticated)):
        async def prepare(row,source):
            curation=await curate_tasks(app,planner_state(row),account,source,body,body.mutation_id)
            def apply(updated,fresh_account,fresh):
                state=planner_state(updated)
                confirm_dates(state,fresh_account,fresh,app.state.clock(),body.dates,curation)
                return curation.apply(state)
            return apply
        return await mutate(body,account,operation='tasks.curate',prepare=prepare)

    @app.post(prefix+'/edit',response_model=Workspace)
    async def edit(body:EditTask,request:Request,account=Depends(authenticated)):
        def apply(row,_source):
            plan = require_active_plan(planner_state(row))
            task=find_task(copy.deepcopy(plan),body.task_id)
            changes=body.changes.model_dump(mode='json',exclude_unset=True)
            if any(v is None and k!='milestone_key' for k,v in changes.items()):raise Problem('Task fields cannot be empty.',422,'validation')
            updated={**task,**changes};validate_links(copy.deepcopy(plan),updated,() if 'requirement_refs' in changes else task.get('requirement_refs',[]))
            changed=[k for k,v in changes.items() if task.get(k)!=v]
            if 'schedule' in changed:
                check_calendar(plan, changes['schedule'])
            if 'requirement_refs' in changes and (task.get('requirement_source_hash')!=plan.get('assessment_hash') or task.get('requirement_source_id')!=plan.get('assessment_id')) and 'requirement_refs' not in changed:
                changed.append('requirement_refs')
            if changed:
                task=find_task(plan,body.task_id)
                old_milestone=task.get('milestone_key')
                task.setdefault('history',[]).append({'at':stamp(),'event':'edited','fields':changed,
                    'previous':{k:copy.deepcopy(task.get(k)) for k in changed}})
                if 'completion_outcome' in changed and task['status']=='completed':task['definition_review_required']=True
                if 'requirement_refs' in changed:
                    task['requirement_source_hash']=plan.get('assessment_hash');task['requirement_source_id']=plan.get('assessment_id')
                if changes.get('schedule'):task['anytime_date']=None
                task.update(changes);task['overrides']=sorted(set(task.get('overrides',[]))|set(changed))
                if old_milestone!=task.get('milestone_key'):
                    mark_membership_review(plan,[old_milestone,task.get('milestone_key')])
                project_assignments(plan)
            return row
        return await mutate(body,account,apply,operation='tasks.edit')

    @app.post(prefix+'/remove',response_model=Workspace)
    async def remove(body:RemoveTask,request:Request,account=Depends(authenticated)):
        def apply(row,_source):
            plan = require_active_plan(planner_state(row))
            remove_task(plan,body.task_id,body.reason)
            return row
        return await mutate(body,account,apply,operation='tasks.remove')

    @app.post(prefix+'/notes',response_model=Workspace)
    async def notes(body:SaveTaskNotes,request:Request,account=Depends(authenticated)):
        """Save the task's notes document. Notes never change status, evidence or the schedule."""
        def apply(row,_source):
            plan = require_active_plan(planner_state(row))
            task=find_task(plan,body.task_id)
            document=body.notes.model_dump(mode='json')
            if task.get('notes')==document:return row
            task['notes']=document;task['notes_updated_at']=stamp()
            return row
        return await mutate(body,account,apply,operation='tasks.notes')

    @app.post(prefix+'/status',response_model=Workspace)
    async def status(body:ChangeTaskStatus,request:Request,account=Depends(authenticated)):
        def apply(row,_source):
            plan = require_active_plan(planner_state(row))
            set_task_status(plan,body.task_id,body.status,body.evidence_note,body.session_id)
            return row
        return await mutate(body,account,apply,operation='tasks.status')

    @app.post(prefix+'/replan',status_code=202,response_model=OperationAccepted,
        responses={429:{'model':ErrorView,'description':WEEK_ALLOWANCE_DESCRIPTION}})
    async def replan(body:ReplanTask,request:Request,account=Depends(authenticated)):
        """Record the request on the task and revise its week, so the week agent reshapes that task."""
        row=await thread(app.state.store.load,account['id']);state=planner_state(row);now=app.state.clock();key=str(body.mutation_id)
        started=next((op for op in (row.get('pending'),row.get('last_operation')) if op and op.get('id')==key and op.get('kind')=='week_generate'),None)
        reason={'reasons':list(body.reasons),'note':(body.note or '').strip() or None}
        if started:week=date.fromisoformat(started['body']['week_start'])
        else:
            plan = require_active_plan(state)
            if body.session_id:
                task,index=locate(copy.deepcopy(plan),body.session_id)
                if task['id']!=body.task_id:raise Problem('This session does not belong to that task.',422,'validation')
                days=[str(task['schedule'][index]['date'] if index is not None else task['anytime_date'])]
            else:
                task=find_task(copy.deepcopy(plan),body.task_id)
                days=[str(slot['date']) for slot in task.get('schedule') or []]+([str(task['anytime_date'])] if task.get('anytime_date') else [])
            if task['status']=='completed':raise Problem('A finished task cannot be re-planned.',409,'session_completed')
            if not days:raise Problem('This task is not planned in a week yet.',409,'week_not_found')
            block=block_on(state,date.fromisoformat(min(days)))
            if not block:raise Problem('There is no accepted week to revise.',409,'week_not_found')
            week=date.fromisoformat(block['week_start'])
        if not started and not any(r['id']==key for r in row['receipts']):
            if row['version']!=body.expected_version:raise Problem('Your workspace changed. Reload before continuing.')
            if row.get('pending'):raise Problem('Finish or retry the current operation before starting another.')
            outline=state.get('outline_active');source=await context(account,plan=outline);check_basis(state,source,outline)
            config=saved_config(state,periods=(source.get('planning_defaults') or {}).get('availability_periods'))
            if not week_block(state,week):raise Problem('There is no accepted week to revise.',409,'week_not_found')
            window=find_window(state,config,now,week.isoformat(),premium=account_type(account)=='premium',accepted=True)
            if state.get('week_candidate'):raise Problem('A preview for this week is already available to review.',409,'week_preview_exists')
            access=window_access(window,outline,account,now)
            check_week_allowance(account,access)
            if access['end']<window['end'] and date.fromisoformat(max(days))>=access['end']:
                raise Problem(WEEK_ALLOWANCE_USED,429,'roadmap_monthly_allowance')
            find_task(plan,body.task_id).setdefault('history',[]).append({'at':stamp(),'event':'replan_requested',**reason})
            project_assignments(plan)
            row=await thread(app.state.store.cas,account['id'],row['version'],row)
        generate=GenerateWeek(expected_version=body.expected_version+1,mutation_id=body.mutation_id,week_start=week,revision=True,
            replan_request=ReplanRequest(task_id=body.task_id,**reason))
        row=await thread(begin,app.state.store,account['id'],generate,'week_generate',True)
        if row.get('pending'):launch(app,account['id'],account['token'],worker)
        return {'version':row['version'],'operation':roadmap_operation_view(row,account)}
