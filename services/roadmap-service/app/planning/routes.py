"""Timed-roadmap endpoints. Writes reuse the workspace's version and receipt protection."""
import copy
from fastapi import Depends, Request
from starlette.concurrency import run_in_threadpool as thread
from elo_shared.runtime import Problem, authenticated, stamp, digest
from app.planning.briefs import sub_skills_by_ref
from app.planning.goal_alignment import require_goal_alignment
from app.planning.capacity import Capacity, normalized, require_session_within_day
from app.planning.practice import effective_skills
from app.planning.outlines import register_outline_routes
from app.planning.session_refresh import register_session_refresh
from app.planning.session_routes import register_session_routes
from app.planning.state import completed_sessions, learning_view, planner_state, with_periods
from app.planning.task_check import register_task_check
from app.planning.task_routes import register_task_routes
from app.planning.tasks import change_status, ensure_tasks, project_assignments, slot_id
from app.planning.visibility import active_visibility
from app.planning.weeks import register_week_routes, week_allowance
from app.schemas.roadmap import (AssignmentStatus, CheckpointReached, ConfirmEvidence, EvidenceProposals, LearningPlan, Runway,
    MilestoneOutcome, RunwayRequest, SaveConfig)
from app.schemas.planner import Workspace

def evidence_proposals(row,account,now):
    state=planner_state(row);plan=active_visibility(state,account,now).plan_view(copy.deepcopy(state.get('active')))
    if not plan:return []
    tasks={task['id']:task for task in plan['editable_tasks']}
    gaps={gap['id']:gap for gap in plan.get('gaps',[])}
    sub_skills=sub_skills_by_ref(plan.get('assessment'))
    proposals=[]
    for session in plan.get('assignments',[]):
        if session.get('status')!='completed' or not session.get('evidence_note'):continue
        identifiers=session.get('skill_gap_ids') or ([session['gap_id']] if session.get('gap_id') else [])
        skills=effective_skills(plan,tasks[session['task_id']]) if sub_skills else []
        for gap_id in identifiers:
            gap=gaps.get(gap_id)
            if not gap:continue
            names={skill['name'] for skill in sub_skills.get(gap.get('requirement_ref'),())}
            targets=list(dict.fromkeys(skill['name'] for skill in skills if skill.get('gap_id')==gap_id and skill['name'] in names))
            base=session['id']+'_'+gap_id
            for name in targets or [gap['name']]:
                proposal={'id':base+'_'+digest(name) if targets else base,'session_id':session['id'],'name':name,
                    'description':'Self-reported roadmap practice: '+session['evidence_note']}
                if len(proposal['name'])>120 or len(proposal['description'])>2000:continue
                proposal['proposal_hash']=digest(proposal)
                if proposal['proposal_hash'] not in state.get('confirmed_evidence',[]):proposals.append(proposal)
    return proposals

def register_planner(app,context,mutate,worker,evaluate):
    prefix='/api/v1/roadmaps/planner'
    register_task_routes(app,context,mutate,worker)
    register_task_check(app)
    register_session_routes(app,mutate)
    register_session_refresh(app,context,mutate)
    register_outline_routes(app,context,mutate,worker,evaluate)
    register_week_routes(app,context,mutate,worker)
    @app.get('/api/v1/roadmaps/learning',response_model=LearningPlan)
    async def learning(request:Request,account=Depends(authenticated)):
        row=await thread(app.state.store.load,account['id']);state=planner_state(row);now=app.state.clock()
        return {**learning_view(active_visibility(state,account,now).plan_view(copy.deepcopy(state['active'])),now),'week_allowance':week_allowance(account,state,now)}

    @app.post(prefix+'/runway',response_model=Runway)
    async def runway(body:RunwayRequest,request:Request,account=Depends(authenticated)):
        row=await thread(app.state.store.load,account['id']);state=planner_state(row)
        require_session_within_day(body.config)
        config=with_periods(body.config,account['profile'].get('availability_periods',[]))
        capacity=Capacity(config,app.state.clock(),completed_sessions(state['active']))
        return capacity.report(allow_past_start=bool(state['active'] or state['outline_active']))

    @app.post(prefix+'/config',response_model=Workspace)
    async def save_config(body:SaveConfig,request:Request,account=Depends(authenticated)):
        def apply(row,source):
            require_session_within_day(body.config)
            config=with_periods(body.config,(source.get('planning_defaults') or {}).get('availability_periods'))
            today=Capacity(config,app.state.clock()).today
            planner_state(row)['config']=normalized(config,today).model_dump(mode='json')
            return row
        return await mutate(body,account,apply,allow_goal_replacement=True)

    @app.get(prefix+'/evidence-proposals',response_model=EvidenceProposals)
    async def proposals(request:Request,account=Depends(authenticated)):
        row=await thread(app.state.store.load,account['id'])
        declarations=await app.state.upstream.read('profile','/api/v1/profile/capabilities',account['token'])
        return {'version':row['version'],'declarations_version':declarations['version'],'items':evidence_proposals(row,account,app.state.clock())}

    @app.post(prefix+'/evidence-proposals/{proposal_id}/confirm',response_model=Workspace)
    async def confirm_evidence(proposal_id:str,body:ConfirmEvidence,request:Request,account=Depends(authenticated)):
        row=await thread(app.state.store.load,account['id'])
        if any(receipt['id']==str(body.mutation_id) for receipt in row['receipts']):
            return await mutate(body,account,lambda current,_source:current,operation='evidence.confirm')
        if row.get('pending'):raise Problem('Wait for the current adviser response before confirming evidence.',409,'operation_pending')
        if row['version']!=body.expected_version:raise Problem('Your roadmap changed. Review the evidence proposal again.',409,'inputs_changed')
        proposal=next((item for item in evidence_proposals(row,account,app.state.clock()) if item['id']==proposal_id and item['proposal_hash']==body.proposal_hash),None)
        if not proposal:raise Problem('This evidence proposal changed or was already confirmed.',409,'inputs_changed')
        plan=planner_state(row)['active']
        require_goal_alignment(plan,await context(account,plan=plan))
        await app.state.upstream.write('profile','/api/v1/profile/capabilities',account['token'],
            {'expected_version':body.expected_declarations_version,'mutation_id':'roadmap_'+body.proposal_hash,
             'name':proposal['name'],'description':proposal['description'],'mode':'new'})
        def apply(current,_source):
            if not any(item['proposal_hash']==body.proposal_hash for item in evidence_proposals(current,account,app.state.clock())):raise Problem('The session note changed before confirmation.',409,'inputs_changed')
            state=planner_state(current);state.setdefault('confirmed_evidence',[]).append(body.proposal_hash)
            return current
        return await mutate(body,account,apply,operation='evidence.confirm')

    def active_plan(row):
        plan=planner_state(row)['active']
        if not plan:raise Problem('Accept a roadmap before recording progress.')
        return plan

    @app.post(prefix+'/assignments/status',response_model=Workspace)
    async def assignment_status(body:AssignmentStatus,request:Request,account=Depends(authenticated)):
        def apply(row,_source):
            plan=active_plan(row)
            tasks=ensure_tasks(copy.deepcopy(plan))
            task=next((t for t in tasks if not t.get('removed') and (t['id']==body.assignment_id or any(slot_id(t,i)==body.assignment_id for i in range(len(t['schedule']))))),None)
            if not task:raise Problem('This session was not found.',404,'not_found')
            if len(task['schedule'])!=1:raise Problem('This task has several sessions. Update each session instead.',409,'task_status_required')
            desired='completed' if body.status=='completed' else 'not_started'
            note=(body.evidence_note or '').strip() or None
            if task['status']==desired and (desired!='completed' or task.get('evidence_note')==note) and not task.get('definition_review_required'):return row
            task=next(t for t in ensure_tasks(plan) if t['id']==task['id'])
            change_status(task,desired,body.evidence_note)
            project_assignments(plan)
            return row
        return await mutate(body,account,apply)

    @app.post(prefix+'/milestones/outcome',response_model=Workspace)
    async def milestone_outcome(body:MilestoneOutcome,request:Request,account=Depends(authenticated)):
        def apply(row,_source):
            milestone=next((m for m in active_plan(row)['milestones'] if m['id']==body.milestone_id),None)
            if not milestone:raise Problem('This milestone was not found.',404,'not_found')
            note=(body.note or '').strip()
            if body.demonstrated and not note:raise Problem('Describe how you demonstrated this outcome.',422,'validation')
            prior=milestone.get('outcome') or {}
            history=copy.deepcopy(prior.get('history',[]))
            if prior.get('recorded_at'):
                history.append({k:copy.deepcopy(v) for k,v in prior.items() if k!='history'})
            milestone['outcome']={'demonstrated':body.demonstrated,'note':note or None,'recorded_at':stamp(),'source':'self_reported'}
            if history:milestone['outcome']['history']=history
            return row
        return await mutate(body,account,apply)

    @app.post(prefix+'/milestones/checkpoint',response_model=Workspace)
    async def checkpoint(body:CheckpointReached,request:Request,account=Depends(authenticated)):
        """Self-reported: tick or untick one checkpoint inside a milestone."""
        def apply(row,_source):
            milestone=next((m for m in active_plan(row)['milestones'] if m['id']==body.milestone_id),None)
            item=next((c for c in (milestone or {}).get('checkpoints',[]) if c['key']==body.checkpoint_key),None)
            if not item:raise Problem('This checkpoint was not found.',404,'not_found')
            if bool(item.get('reached_at'))!=body.reached:item['reached_at']=stamp() if body.reached else None
            return row
        return await mutate(body,account,apply,operation='milestones.checkpoint')
