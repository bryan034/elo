import asyncio
import logging
import time
from contextlib import asynccontextmanager
from types import SimpleNamespace
from uuid import uuid4, uuid5, NAMESPACE_URL
from typing import Annotated
from fastapi import Depends, Query
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool as thread
from elo_shared.dev_reset import dev_reset_enabled
from elo_shared.dev_sample import SAMPLE, SampleModel, run_sample, sample_mutation
from elo_shared.leases import leased
from elo_shared.skills import normalize
from elo_shared.runtime import application, authenticated, Problem, begin, run_operation, stamp, digest
from app.schemas import EvaluationCommand, EvaluationRead, Generate, InputsChanged, InputsChangedAccepted, Result, Context, Current, ComparisonSnapshot, DashboardSource, RequirementsRefresh, RequirementsRefreshed, SkillRatingInput, SkillRatings, SkillReevaluateInput, SkillReevaluated, SkillGroupReevaluateInput, SkillGroupReevaluated, SkillChatInput, SkillChatOutput, SkillChatReply, SkillChatHistory, SkillPracticeInput, SkillPracticeSaved, RoadmapAssessmentRequest, RoadmapAssessmentRun, RoadmapAssessmentState, batch_schema
from app.inputs import GOAL_REFINEMENTS, capture, goal_skill_requirements, input_hash, legacy_input_hash, planning_hash
from app.chats import SkillChats, chat_key, elo_turn, model_conversation, person_turn
from app.domain import OutputProblem, INSTRUCTIONS, validate_batch, group_outcome, left_out, model_evidence
from app.skills import current_goal_scores, evaluate_skills, left_out_sections, reuse_plan, link_profile, find_skill, new_sub_skills, reevaluate_skill, reevaluate_skills, skill_context, CHAT_INSTRUCTIONS
from app.practice import earned, practice_store, practised_result, practised_skill, skill_key, skill_levels
from app.competence import RUBRIC_VERSION
from app.evaluation_progress import EvaluationProgress, evaluation_operation, evaluation_tasks, requirement_tasks
from app.freshness import automatic_evaluation, compared_inputs, evaluation_status, personal_ref, skill_refreshing
from app.dev_sample import respond as sample_answers
from app.closing import assessment_hash, career_prep, close_gaps, plan_gaps
from app.closing_store import closing_store
from app.comparison_snapshots import comparison_snapshots

AUTO_EVALUATION_DELAY=3.0
SKILL_REFRESH_SECONDS=180
PENDING_POLL_SECONDS=1.0
AUTO_EVALUATION_OWNERS=200
AUTOMATIC_EVALUATION='automatic_assessment'

def review_required():
    return Problem('Finish reviewing your selected CV before evaluating your skills.',409,'cv_review_required')

def check_input_revision(snapshot, expected_hash, automatic):
    if ((expected_hash and snapshot.get('input_hash')!=expected_hash)
            or (automatic and (not snapshot['ready'] or not snapshot['cv_reviewed'] or snapshot['research_pending']))):
        raise Problem('Your inputs changed during assessment. Refresh and retry.',409,'inputs_changed')

async def judge_requirements(model,requirements,evidence,refining=None):
    """Compare one batch of at most eight requirements with the evidence, repairing rejected output once.

    When the repair is still rejected, the components that break a rule are kept as uncertain and requirements the
    output left out are dropped, rather than failing the whole evaluation. A model call that still fails after its
    automatic retry drops the batch."""
    model_context={'requirements':requirements,'evidence':model_evidence(evidence,requirements)}
    schema=batch_schema(requirements,evidence)
    log=logging.getLogger('uvicorn.error')
    for attempt in range(2):
        try:output=await model.generate(schema,INSTRUCTIONS,model_context)
        except Problem as error:
            if not left_out(error):raise
            log.warning('Evidence batch left out after the model call failed (%s)',error.code)
            return []
        try:
            return validate_batch(output,requirements,evidence)
        except Problem as error:
            if error.code!='assessment_output':
                raise
            log.warning('Evidence batch rejected on attempt %d: %s',attempt+1,error.detail)
            if attempt:
                downgraded=[]
                results=validate_batch(output,requirements,evidence,downgraded)
                log.warning('Evidence batch kept with %d component(s) marked uncertain',len(downgraded))
                return results
            if refining:await refining()
            model_context={**model_context,'validation_feedback':getattr(error,'feedback',None) or error.detail,
                           'previous_output':output.model_dump(mode='json')}

def summarize(outcomes):
    """AND/OR group results and the ordered refs of explicit shortfalls not already covered by a satisfied OR group."""
    groups={}
    for outcome in outcomes:
        if outcome.get('group_id') and outcome['kind']!='interview_preparation':groups.setdefault(outcome['group_id'],[]).append(outcome)
    group_results=[]
    for key,items in groups.items():
        operators={i.get('group_operator','all') for i in items}
        if len(operators)!=1:raise Problem('Your goal has conflicting requirements. Review it and try again.',409,'goal_conditions')
        operator=next(iter(operators))
        group_results.append({'id':key,'operator':operator,'requirement_refs':[i['ref'] for i in items],
            'match_status':group_outcome(items,operator),
            'known_shortfall_refs':[i['ref'] for i in items if any(c['status']=='confirmed_shortfall' for c in i['components'])]})
    satisfied_or={ref for group in group_results if group['operator']=='any' and group['match_status']=='supported' for ref in group['requirement_refs']}
    priorities=[o['ref'] for o in sorted(outcomes,key=lambda o:({'required':0,'preferred':1,'unspecified':2,'conflicting':3,'suggested':4}.get(o.get('priority'),2),o['ref']))
        if o['kind']!='constraint' and o['ref'] not in satisfied_or and any(c['status']=='confirmed_shortfall' for c in o['components'])]
    return group_results,priorities

def restamped(result,snapshot):
    """The saved evaluation's judgements against the current inputs."""
    return {**result,'inputs':snapshot['inputs'],'input_hash':snapshot['input_hash'],'planning_hash':snapshot['planning_hash'],
        'source_snapshot':snapshot['source_snapshot'],'evidence':snapshot['evidence']}

def evaluation_changed():
    return Problem('The evaluation changed or is out of date. Evaluate your skills again before planning.',409,'evaluation_changed')

def create_app(store=None,upstream=None,model=None,chats=None,practice=None):
    app=application('elo Assessment API','ASSESSMENT',store=store,upstream=upstream,model=model)
    app.state.chats=chats;app.state.practice=practice;app.state.closing=None;app.state.snapshots=None
    app.state.auto_delay=AUTO_EVALUATION_DELAY;app.state.pending_poll=PENDING_POLL_SECONDS
    shared_lifespan=app.router.lifespan_context
    @asynccontextmanager
    async def lifespan(instance):
        async with shared_lifespan(instance):
            instance.state.automatic={}
            yield
            tasks=[entry['task'] for entry in instance.state.automatic.values()]
            for task in tasks:task.cancel()
            if tasks:await asyncio.gather(*tasks,return_exceptions=True)
    app.router.lifespan_context=lifespan
    def saved_chats():
        if app.state.chats is None:app.state.chats=SkillChats(getattr(app.state.store,'database',None))
        return app.state.chats
    def saved_practice():
        if app.state.practice is None:app.state.practice=practice_store(app.state.store)
        return app.state.practice
    def saved_closing():
        if app.state.closing is None:app.state.closing=closing_store(app.state.store)
        return app.state.closing
    def saved_snapshots():
        if app.state.snapshots is None:app.state.snapshots=comparison_snapshots(app.state.store)
        return app.state.snapshots
    async def remember(owner,snapshot):
        """Best-effort save of the inputs a live read captured, for the fast snapshot read."""
        try:await thread(saved_snapshots().save,owner,snapshot)
        except Exception as error:
            logging.getLogger('uvicorn.error').warning('Saving the comparison snapshot failed (%s)',type(error).__name__)
    async def load_and_remember(owner,snapshot):
        row,_=await asyncio.gather(thread(app.state.store.load,owner),remember(owner,snapshot))
        return row
    async def practice_points(owner):
        return earned(await thread(saved_practice().read,owner))
    async def worker(row,account):
        progress=EvaluationProgress(app.state.store,account['id'],row)
        automatic=row['pending']['kind']==AUTOMATIC_EVALUATION
        snapshot=await capture(app.state.upstream,account)
        check_input_revision(snapshot,None,automatic)
        if not snapshot['ready']:raise Problem('Complete the selected CV and Career goal before assessment.',409,'inputs_missing')
        checkpoint=progress.checkpoint
        checkpoint_hash=checkpoint.get('input_hash')
        if checkpoint_hash and checkpoint_hash not in (snapshot['input_hash'],digest(snapshot['inputs'])):
            raise Problem('Your inputs changed during assessment. Refresh and retry.',409,'inputs_changed')
        if checkpoint_hash!=snapshot['input_hash'] or checkpoint.get('scoring_rubric')!=RUBRIC_VERSION:
            checkpoint.clear()
            progress.tasks=evaluation_tasks()
        row['attempted_input_hash']=snapshot['input_hash']
        if not checkpoint:await progress.update('evidence','running')
        if snapshot['cv_reviewed'] is False:raise review_required()
        if snapshot['research_coverage'] not in ('available','no_findings') and not row['pending']['body']['allow_partial']:
            raise Problem('Interview research isn’t ready. Retry the research, or continue with the job requirements only.',409,'research_partial')
        checkpoint.update(input_hash=snapshot['input_hash'],scoring_rubric=RUBRIC_VERSION)
        snapshot=checkpoint.setdefault('snapshot',snapshot)
        outcomes=checkpoint.setdefault('outcomes',[])
        await progress.update('evidence','done')

        previous=evaluation_status(row,snapshot)
        if previous['freshness']=='current' and previous['completeness']=='complete':
            changes=previous['goal_changes']
            if not changes and row['result']['input_hash']==snapshot['input_hash']:return row
            kept=restamped(row['result'],snapshot) if not changes else await compare_changes(account,row['result'],snapshot,changes,progress)
            if kept is not None:
                if not changes:
                    await progress.update('compare','done')
                    await progress.update('score','done')
                    await progress.update('link','running')
                if automatic:
                    fresh=await capture(app.state.upstream,await app.state.upstream.account(account['token']))
                    check_input_revision(fresh,snapshot['input_hash'],automatic)
                identifier=str(uuid5(NAMESPACE_URL,'assessment:'+account['id']+':'+row['pending']['id']))
                kept={**kept,'id':identifier,'request_hash':row['pending']['hash'],'created_at':stamp()}
                kept['unretrieved']=left_out_sections(kept,snapshot['requirements'])
                row['result']=await thread(app.state.store.save_result,account['id'],kept)
                return row

        requirements=snapshot['requirements']
        compared=checkpoint.setdefault('compared',len(outcomes))
        async def report_comparison(detail=None):
            await progress.update('compare','running',detail=detail,subtasks=requirement_tasks(requirements,compared,8))
        for start in range(compared,len(requirements),8):
            batch=requirements[start:start+8]
            await report_comparison()
            verified=await app.state.upstream.account(account['token'])
            if verified['id']!=account['id']:raise Problem('Your account changed during assessment.',401,'session')
            live=await capture(app.state.upstream,verified)
            check_input_revision(live,snapshot['input_hash'],automatic)
            outcomes.extend(await judge_requirements(app.state.model,batch,snapshot['evidence'],
                lambda: report_comparison('Refining the response…')))
            compared=checkpoint['compared']=start+len(batch)
        if requirements and not outcomes:
            raise Problem('Pip couldn’t compare any of your skills with your goal. Your saved work is unchanged.',502,'model_output')
        await progress.update('compare','done',subtasks=requirement_tasks(requirements,len(requirements)))
        if 'skill_plan' not in checkpoint:
            checkpoint['skill_plan']=reuse_plan(snapshot,None if checkpoint.get('skill_batches') else row.get('result'))
        skill_profile=await evaluate_skills(app.state.model,snapshot,outcomes,checkpoint,progress.update)
        await progress.update('link','running')
        link_profile(outcomes,skill_profile,requirements)
        group_results,priorities=summarize(outcomes)
        current_account=await app.state.upstream.account(account['token'])
        if current_account['id']!=account['id']:raise Problem('Your account changed during assessment.',401,'session')
        fresh=await capture(app.state.upstream,current_account)
        check_input_revision(fresh,snapshot['input_hash'],automatic)
        identifier=str(uuid5(NAMESPACE_URL,'assessment:'+account['id']+':'+row['pending']['id']))
        result={'request_hash':row['pending']['hash'],'schema_version':'assessment-v1','id':identifier,'created_at':stamp(),'inputs':snapshot['inputs'],
            'input_hash':snapshot['input_hash'],'planning_hash':snapshot['planning_hash'],'source_snapshot':snapshot['source_snapshot'],'evidence':snapshot['evidence'],
            'target_type':snapshot['goal']['target_type'],'role':snapshot['goal']['role'],
            'job_skill_gaps':[o for o in outcomes if o['kind']=='job_skill'],
            'interview_prep_gaps':[o for o in outcomes if o['kind']=='interview_preparation'],
            'constraints':[o for o in outcomes if o['kind']=='constraint'],'groups':group_results,'priorities':priorities,
            'analysis_status':'succeeded' if snapshot['research_coverage'] in ('available','no_findings') else 'partial',
            'research_coverage':snapshot['research_coverage'],'skill_profile':skill_profile}
        result['unretrieved']=left_out_sections(result,requirements)
        result=await thread(app.state.store.save_result,account['id'],result)
        row['result']=result;return row

    async def compare_changes(account,result,snapshot,changes,progress=None):
        """The saved evaluation with only the changed goal requirements compared again and removed ones dropped, or None
        when more than eight need comparing or one has sub-skills the Skills Profile was not linked against."""
        requirements={r['ref']:r for r in snapshot['requirements']}
        changed={c['ref'] for c in changes}
        compare=[requirements[c['ref']] for c in changes if c['ref'] in requirements]
        saved={o['ref']:o for o in result['job_skill_gaps']}
        if len(compare)>8 or any(new_sub_skills(r,saved.get(r['ref'])) for r in compare):return None
        if progress:
            async def report_delta(detail=None):
                await progress.update('compare','running',detail=detail,subtasks=requirement_tasks(compare,0,len(compare)))
            if 'delta_outcomes' not in progress.checkpoint:
                await report_delta()
                progress.checkpoint['delta_outcomes']=await judge_requirements(app.state.model,compare,snapshot['evidence'],
                    lambda: report_delta('Refining the response…')) if compare else []
            judged=progress.checkpoint['delta_outcomes']
            await progress.update('compare','done',subtasks=requirement_tasks(compare,len(judged)))
            await progress.update('score','done')
            await progress.update('link','running')
        else:
            judged=await judge_requirements(app.state.model,compare,snapshot['evidence']) if compare else []
        fresh=await capture(app.state.upstream,account)
        if fresh.get('input_hash')!=snapshot['input_hash']:raise Problem('Your evidence or goal changed during the update. Refresh and retry.',409,'inputs_changed')
        replaced={o['ref'] for o in judged}
        order={ref:index for index,ref in enumerate(requirements)}
        outcomes=[o for section in ('job_skill_gaps','interview_prep_gaps','constraints') for o in result[section] if o['ref'] not in changed]+judged
        outcomes.sort(key=lambda o:order.get(o['ref'],len(order)))
        profile=result.get('skill_profile')
        if profile:
            profile={**profile,'skills':[{**skill,'requirement_refs':[ref for ref in skill['requirement_refs'] if ref in requirements]} for skill in profile['skills']]}
            link_profile([o for o in outcomes if o['ref'] in replaced],profile,compare)
        groups,priorities=summarize(outcomes)
        return {**restamped(result,snapshot),
            'job_skill_gaps':[o for o in outcomes if o['kind']=='job_skill'],'interview_prep_gaps':[o for o in outcomes if o['kind']=='interview_preparation'],
            'constraints':[o for o in outcomes if o['kind']=='constraint'],'groups':groups,'priorities':priorities,'skill_profile':profile}

    async def prune(owner):
        """Delete the owner's older Evaluations that are neither current nor used by a saved or running roadmap assessment."""
        try:
            row=await thread(app.state.store.load,owner);result=row.get('result')
            if not result or row.get('pending'):return
            keep={result['id'],*await thread(saved_closing().evaluation_ids,owner)}
            running=(await thread(saved_closing().load,owner)).get('pending')
            if running:keep.add(running['body']['evaluation_id'])
            await thread(app.state.store.prune_results,owner,keep,result['created_at'])
        except Exception as error:
            logging.getLogger('uvicorn.error').warning('Pruning old evaluations failed (%s)',type(error).__name__)

    async def evaluate_and_prune(owner,token):
        await run_operation(app,owner,token,worker)
        await prune(owner)

    def launch_evaluation(owner,token):
        """Run or resume the owner's pending evaluation in the background, then prune unreferenced older Evaluations."""
        existing=app.state.tasks.get(owner)
        if (existing is not None and not existing.done()) or len(app.state.tasks)>=12:return
        task=asyncio.create_task(evaluate_and_prune(owner,token));app.state.tasks[owner]=task
        def completed(done):
            if app.state.tasks.get(owner) is done:app.state.tasks.pop(owner,None)
            if not done.cancelled():done.exception()
        task.add_done_callback(completed)

    async def start_if_needed(owner,token):
        """Wait for a pending evaluation to finish, then start one when the owner's inputs need it."""
        for _ in range(3):
            row=await thread(app.state.store.load,owner)
            while row.get('pending'):
                launch_evaluation(owner,token)
                await asyncio.sleep(app.state.pending_poll)
                row=await thread(app.state.store.load,owner)
            account=await app.state.upstream.account(token)
            if account['id']!=owner:return
            try:snapshot=await capture(app.state.upstream,account)
            except Problem as error:
                if error.code not in ('inputs_changed','upstream'):raise
                await asyncio.sleep(app.state.pending_poll)
                continue
            if automatic_evaluation(row,snapshot,app.state.model.configured)!='start':return
            body=Generate(expected_version=row['version'],mutation_id=uuid4(),allow_partial=True)
            try:started=await thread(begin,app.state.store,owner,body,AUTOMATIC_EVALUATION)
            except Problem as error:
                if error.code=='conflict':continue
                return
            if started.get('pending'):launch_evaluation(owner,token)

    async def automatic(owner,delay):
        entry=app.state.automatic[owner]
        try:
            if delay:await asyncio.sleep(delay)
            while True:
                entry['again']=False;entry['checking']=True
                try:await start_if_needed(owner,entry['token'])
                except Exception as error:
                    logging.getLogger('uvicorn.error').warning('Automatic evaluation check failed (%s)',getattr(error,'code',type(error).__name__))
                if not entry['again']:return
                entry['checking']=False
                await asyncio.sleep(app.state.auto_delay)
        finally:
            if app.state.automatic.get(owner) is entry:app.state.automatic.pop(owner,None)

    def schedule_evaluation(owner,token,delay):
        """Start, or join, the owner's one automatic evaluation check. Only the latest token is kept, and only in memory."""
        entry=app.state.automatic.get(owner)
        if entry:
            entry['token']=token
            if entry['checking']:entry['again']=True
            return True
        if len(app.state.automatic)>=AUTO_EVALUATION_OWNERS:return False
        entry=app.state.automatic[owner]={'token':token,'again':False,'checking':False}
        entry['task']=asyncio.create_task(automatic(owner,delay))
        return True

    @app.post('/internal/v1/assessments/inputs-changed',status_code=202,response_model=InputsChangedAccepted)
    async def inputs_changed(body:InputsChanged,account=Depends(authenticated)):
        """Career, CV or Profile saved something the evaluation reads. Schedules one coalesced check that evaluates the
        owner's inputs when they need it. Never routed by the gateway."""
        schedule_evaluation(account['id'],account['token'],app.state.auto_delay)
        return {'status':'scheduled'}

    async def context_view(owner,snapshot,row):
        evaluation=evaluation_status(row,snapshot)
        view={k:snapshot.get(k) for k in ('ready','issues','goal','cv','input_hash','planning_hash','inputs','research_coverage','evidence','cv_reviewed','research_pending')} | {'model_available':app.state.model.configured,'evaluation':evaluation}
        if not snapshot['ready']:return view
        compared=compared_inputs(row['result'],snapshot) if row.get('result') else snapshot['inputs']
        view.update(input_hash=input_hash(compared),planning_hash=planning_hash(compared),legacy_input_hash=legacy_input_hash(compared))
        saved=await thread(saved_practice().read,owner)
        return {**view,'practice_digest':saved['digest'],
            'skill_levels':skill_levels(snapshot,row['result'] if evaluation['freshness']=='current' else None,saved)}

    async def current_view(owner,row,snapshot,decision,starting,unavailable=False):
        result=practised_result(row.get('result'),await practice_points(owner));evaluation=evaluation_status(row,snapshot,unavailable)
        operation=evaluation_operation(row)
        tasks=operation['tasks'] if row.get('pending') else []
        if not tasks and (starting or decision=='research_pending'):
            tasks=evaluation_tasks()
            tasks[0].update(status='running',detail='Waiting for your Career Goal research' if decision=='research_pending' else None)
        if not tasks and operation:tasks=operation['tasks']
        return {'version':row['version'],'operation':operation,'tasks':tasks,'result':result,'evaluation':evaluation,
            'stale':bool(result and evaluation['freshness']!='current'),'ready':snapshot['ready'],'issues':snapshot['issues'],
            'updating':bool(row.get('pending')) or starting,'blocked_by':None if decision=='start' else decision,
            'skill_refreshing':skill_refreshing(row)}

    @app.get('/api/v1/assessments/context',response_model=Context)
    async def context(account=Depends(authenticated)):
        """What an evaluation would read, and which setup step is still open. Never starts one."""
        snapshot=await capture(app.state.upstream,account)
        row=await load_and_remember(account['id'],snapshot)
        return await context_view(account['id'],snapshot,row)

    @app.get('/api/v1/assessments/current',response_model=Current)
    async def current(account=Depends(authenticated)):
        """Read the saved comparison and resume a pending one. When the inputs need an evaluation that has not been
        attempted for them, start it, so a missed change notification still converges. `updating` is true while an
        evaluation is pending or starting; `blocked_by` says why a needed evaluation waits."""
        unavailable=False
        try:snapshot=await capture(app.state.upstream,account)
        except Problem as error:
            if error.status in (401,403):raise
            unavailable=True;snapshot={'ready':False,'issues':[]}
        row=await (thread(app.state.store.load,account['id']) if unavailable else load_and_remember(account['id'],snapshot))
        if row.get('pending') and not unavailable:launch_evaluation(account['id'],account['token'])
        decision='sources_unavailable' if unavailable else automatic_evaluation(row,snapshot,app.state.model.configured)
        starting=decision=='start' and schedule_evaluation(account['id'],account['token'],0)
        return await current_view(account['id'],row,snapshot,decision,starting,unavailable)

    @app.get('/api/v1/assessments/snapshot',response_model=ComparisonSnapshot)
    async def saved_comparison(account=Depends(authenticated)):
        """The Current and Context views rebuilt from the inputs the owner's last live read captured and the live saved
        evaluation, without reading other services. For choosing the first screen only: never starts or resumes an
        evaluation, and never a basis for writes. All fields are null before any live read was saved."""
        owner=account['id']
        saved=await thread(saved_snapshots().read,owner)
        if not saved:return {'current':None,'context':None,'saved_at':None}
        captured=saved['captured']
        row=await thread(app.state.store.load,owner)
        decision=automatic_evaluation(row,captured,app.state.model.configured)
        return {'current':await current_view(owner,row,captured,decision,decision=='start'),
            'context':await context_view(owner,captured,row),'saved_at':saved['saved_at']}

    @app.get('/api/v1/assessments/dashboard-source',response_model=DashboardSource)
    async def dashboard_source(account=Depends(authenticated)):
        """Read the saved result and freshness without resuming an operation."""
        owner=account['id']
        row=await thread(app.state.store.load,owner)
        snapshot=None;failure=None
        try:
            snapshot=await capture(app.state.upstream,account)
        except Problem as error:
            if error.status in (401,403):raise
            failure='conflict' if error.status==409 else 'unavailable'
        latest=await thread(app.state.store.load,owner)
        if latest['version']!=row['version'] or (latest.get('result') or {}).get('id')!=(row.get('result') or {}).get('id'):
            raise Problem('Assessment changed while preparing dashboard data. Retry.',409,'source_changed')
        result=practised_result(row.get('result'),await practice_points(owner))
        if failure:
            freshness=failure
        elif not result:
            freshness='missing'
        elif not snapshot['ready']:
            freshness='not_ready'
        else:
            freshness='current' if evaluation_status(row,snapshot)['freshness']=='current' else 'stale'
        return {'version':row['version'],'workspace_updated_at':row.get('updated_at'),
            'operation':evaluation_operation(row),'result':result,'freshness':freshness,
            'evaluation':evaluation_status(row,snapshot,bool(failure)),
            'ready':snapshot.get('ready') if snapshot else None,
            'issues':snapshot.get('issues',[]) if snapshot else [],
            'input_hash':snapshot.get('input_hash') if snapshot else None,
            'inputs':snapshot.get('inputs') if snapshot else None}

    @app.post('/api/v1/assessments',status_code=202,response_model=EvaluationCommand)
    async def generate(body:Generate,account=Depends(authenticated)):
        snapshot=await capture(app.state.upstream,account)
        if snapshot.get('cv_reviewed') is False:raise review_required()
        row=await thread(app.state.store.load,account['id'])
        failed=row.get('last_operation') or {}
        failed_checkpoint=failed.get('checkpoint') or {}
        previous_hash=failed_checkpoint.get('input_hash') or row.get('attempted_input_hash')
        if (failed.get('status')=='failed' and failed.get('body')==body.model_dump(mode='json')
                and not row.get('pending') and row['version']==failed.get('failed_at_version')
                and previous_hash and snapshot['ready']
                and previous_hash not in (snapshot['input_hash'],digest(snapshot['inputs']))):
            body=body.model_copy(update={'mutation_id':uuid5(body.mutation_id,snapshot['input_hash']),
                                         'expected_version':row['version']})
        row=await thread(begin,app.state.store,account['id'],body,'assessment')
        if row.get('pending'):launch_evaluation(account['id'],account['token'])
        return {'version':row['version'],'operation':evaluation_operation(row)}

    @app.get('/api/v1/assessments/operation',response_model=EvaluationRead)
    async def operation(account=Depends(authenticated)):
        row=await thread(app.state.store.load,account['id'])
        if row.get('pending'):
            launch_evaluation(account['id'],account['token'])
            return {'version':row['version'],'operation':evaluation_operation(row),'retry_request':None,'result':None}
        last=row.get('last_operation') or {}
        retryable=last.get('failed_at_version')==row['version'] and (last.get('error') or {}).get('code')!='inputs_changed'
        return {'version':row['version'],'operation':evaluation_operation(row),
            'retry_request':last.get('body') if retryable else None,
            'result':practised_result(row.get('result'),await practice_points(account['id'])) if not row.get('pending') else None}

    def ratings_view(row):
        return {'version':row['version'],'ratings':sorted((row.get('skill_ratings') or {}).values(),key=lambda r:r['name'].casefold())}

    @app.get('/api/v1/assessments/skill-ratings',response_model=SkillRatings)
    async def skill_ratings(account=Depends(authenticated)):
        """The levels the person set for skills elo could not rate. They are shown as self-rated and never change a model score."""
        return ratings_view(await thread(app.state.store.load,account['id']))

    @app.post('/api/v1/assessments/skill-ratings',response_model=SkillRatings)
    async def rate_skill(body:SkillRatingInput,account=Depends(authenticated)):
        row=await thread(app.state.store.load,account['id'])
        if row.get('pending'):raise Problem('Wait for the current evaluation to finish before rating a skill.',409,'operation_pending')
        if row['version']!=body.expected_version:raise Problem('Your workspace changed. Reload before saving.',409,'version_conflict')
        key=body.canonical_skill_id or body.name.casefold()
        ratings=dict(row.get('skill_ratings') or {})
        if body.score is None:ratings.pop(key,None)
        else:
            if key not in ratings and len(ratings)>=300:raise Problem('You can rate up to 300 skills.',413,'ratings_capacity')
            ratings[key]={'key':key,'name':body.name,'canonical_skill_id':body.canonical_skill_id,'score':body.score,'updated_at':stamp()}
        row['skill_ratings']=ratings
        return ratings_view(await thread(app.state.store.cas,account['id'],row['version'],row))

    @app.post('/api/v1/assessments/skills/reevaluate',response_model=SkillReevaluated)
    async def reevaluate(body:SkillReevaluateInput,account=Depends(authenticated)):
        """Re-judge one skill after the person added evidence for it, and replace only that skill in the saved evaluation.

        Only this skill's evidence reaches the model. The saved evaluation moves to the new inputs only when the person's
        own declared evidence is all that changed since it was made; otherwise a full evaluation is needed.
        While it runs, a claim on the workspace holds off automatic full evaluations; one refresh runs at a time."""
        return await claimed_refresh(account,body.name,[body],lambda *state:refresh_skill(account,body,*state))

    @app.post('/api/v1/assessments/skills/reevaluate-group',response_model=SkillGroupReevaluated)
    async def reevaluate_group(body:SkillGroupReevaluateInput,account=Depends(authenticated)):
        """Re-judge several sub-skills of one goal skill in a single model call, so the goal skill's rolled level updates.

        The same rules as a single-skill refresh apply, with evidence changes allowed for any of the listed sub-skills."""
        return await claimed_refresh(account,body.name,body.sub_skills,lambda *state:refresh_group(account,body,*state))

    async def claimed_refresh(account,name,members,work):
        if not app.state.model.configured:raise Problem('The skill helper is unavailable right now.',503,'model_unavailable')
        row=await thread(app.state.store.load,account['id'])
        if row.get('pending'):raise Problem('Wait for the current evaluation to finish.',409,'operation_pending')
        result=row.get('result');profile=(result or {}).get('skill_profile')
        if not profile or profile.get('status') not in ('evaluated','partial'):raise Problem('Evaluate your skills against your goal first.',409,'evaluation_required')
        snapshot=await capture(app.state.upstream,account)
        if not snapshot['ready']:raise Problem('Complete your CV and Career goal first.',409,'inputs_missing')
        skills=[]
        for member in members:
            skill=find_skill(snapshot['evidence'],member.name,member.canonical_skill_id)
            if not skill:raise Problem('This skill is not in your Skills Profile.',404,'skill_not_found')
            if all(skill_key(known)!=skill_key(skill) for known in skills):skills.append(skill)
        status=evaluation_status(row,snapshot);before=result['evidence'];now=snapshot['evidence']
        changed=[ref for ref in {*before,*now} if before.get(ref)!=now.get(ref)]
        if set(status['reasons'])-{'date_changed'} or any(not personal_ref(ref) for ref in changed):
            raise Problem('Your inputs changed beyond this skill. Re-evaluate your skills to update your level.',409,'full_evaluation_required')
        if skill_refreshing(row):raise Problem('Another skill is being re-evaluated. Try again shortly.',409,'skill_refresh_pending')
        claim={'name':name,'token':str(uuid4()),'until':time.time()+SKILL_REFRESH_SECONDS}
        try:row=await thread(app.state.store.cas,account['id'],row['version'],{**row,'skill_refresh':claim})
        except Problem as error:
            if error.code=='conflict':raise Problem('Your workspace changed. Try again.',409,'version_conflict') from None
            raise
        try:
            async def renew():
                await thread(app.state.store.renew_claim,account['id'],'skill_refresh',claim['token'],time.time()+SKILL_REFRESH_SECONDS)
            async with leased(renew,SKILL_REFRESH_SECONDS):
                return await work(row,result,profile,snapshot,skills,now)
        except BaseException:
            await release_skill_refresh(account['id'],claim['token'])
            raise

    async def release_skill_refresh(owner,token):
        """Best-effort removal of this request's skill-refresh claim, leaving any other write in place."""
        try:
            row=await thread(app.state.store.load,owner)
            if (row.get('skill_refresh') or {}).get('token')!=token:return
            row.pop('skill_refresh')
            await thread(app.state.store.cas,owner,row['version'],row)
        except Exception as error:
            logging.getLogger('uvicorn.error').warning('Skill refresh claim was not released (%s)',getattr(error,'code',type(error).__name__))

    async def save_judged(account,row,result,profile,snapshot,now,judged):
        """Replace the judged skills in the saved evaluation, relink the goal skills and save once."""
        fresh=await thread(app.state.store.load,account['id'])
        if fresh['version']!=row['version']:raise Problem('Your workspace changed. Try again.',409,'version_conflict')
        row.pop('skill_refresh',None)
        skills=list(profile['skills'])
        for skill in judged:
            key=skill_key(skill)
            if any(skill_key(item)==key for item in skills):skills=[skill if skill_key(item)==key else item for item in skills]
            else:skills.append(skill)
        inputs={**snapshot['inputs'],**{k:result['inputs'][k] for k in GOAL_REFINEMENTS if k in result['inputs']}}
        updated_profile={**profile,'skills':skills}
        saved_goal=result['source_snapshot']['goal']
        outcomes=link_profile(result['job_skill_gaps'],updated_profile,goal_skill_requirements(saved_goal))
        row['result']={**result,'skill_profile':updated_profile,'job_skill_gaps':outcomes,'evidence':now,'inputs':inputs,'input_hash':input_hash(inputs),
            'planning_hash':planning_hash(inputs),'source_snapshot':{**snapshot['source_snapshot'],'goal':saved_goal}}
        return await thread(app.state.store.cas,account['id'],row['version'],row)

    async def refresh_skill(account,body,row,result,profile,snapshot,skills,now):
        [skill]=skills
        try:
            judged=await reevaluate_skill(app.state.model,snapshot,result['job_skill_gaps'],skill)
        except OutputProblem as error:raise Problem('This skill could not be re-evaluated just now. Your answer is saved.',502,'assessment_output') from error
        key=skill_key(judged)
        before=next((item for item in profile['skills'] if skill_key(item)==key),None)
        saved=await save_judged(account,row,result,profile,snapshot,now,[judged])
        points=await practice_points(account['id']);after=practised_skill(judged,points)
        await thread(saved_chats().append,account['id'],chat_key(body.name,body.canonical_skill_id),body.name,
                     elo_turn(judged['explanation'],level={'before':practised_skill(before,points)['competence_score'] if before else None,'after':after['competence_score']}))
        return {'version':saved['version'],'skill':after}

    def parent_outcome(result,name,canonical_skill_id):
        wanted=canonical_skill_id or normalize(name)
        return next((outcome for outcome in result['job_skill_gaps'] if outcome.get('kind')=='job_skill'
                     and wanted in (outcome.get('canonical_skill_id') or normalize(outcome['name']),normalize(outcome['name']))),None)

    async def refresh_group(account,body,row,result,profile,snapshot,skills,now):
        try:
            judged=await reevaluate_skills(app.state.model,snapshot,result['job_skill_gaps'],skills)
        except OutputProblem as error:raise Problem('These skills could not be re-evaluated just now. Your answer is saved.',502,'assessment_output') from error
        points=await practice_points(account['id'])
        level_before=(parent_outcome(practised_result(result,points),body.name,body.canonical_skill_id) or {}).get('demonstrated_score')
        saved=await save_judged(account,row,result,profile,snapshot,now,judged)
        parent=parent_outcome(practised_result(row['result'],points),body.name,body.canonical_skill_id) or {}
        level_after=parent.get('demonstrated_score')
        practised=[practised_skill(skill,points) for skill in judged]
        summary=', '.join(f"{skill['name']}: {'not rated' if skill['competence_score'] is None else format(skill['competence_score'],'g')+'/10'}" for skill in practised)
        await thread(saved_chats().append,account['id'],chat_key(body.name,body.canonical_skill_id),body.name,
                     elo_turn(summary+'.',level={'before':level_before,'after':level_after}))
        return {'version':saved['version'],'level_before':level_before,'level_after':level_after,'required_score':parent.get('required_score'),'sub_skills':practised}

    @app.post('/api/v1/assessments/requirements/refresh',response_model=RequirementsRefreshed)
    async def refresh_requirements(body:RequirementsRefresh,account=Depends(authenticated)):
        """Compare only the goal requirements added or edited since the saved evaluation, drop removed ones, and save the
        outcome as a new immutable result. Every other outcome and the Skills Profile judgements are kept. Allowed only while
        the evaluation is current for the same goal target, at most eight requirements need comparing and none of them
        brings sub-skills the Skills Profile was not linked against."""
        if not app.state.model.configured:raise Problem('Skill comparison is unavailable right now.',503,'model_unavailable')
        row=await thread(app.state.store.load,account['id'])
        if row.get('pending'):raise Problem('Wait for the current evaluation to finish.',409,'operation_pending')
        if row['version']!=body.expected_version:raise Problem('Your workspace changed. Reload before updating.',409,'version_conflict')
        result=row.get('result')
        if not result:raise Problem('Evaluate your skills against your goal first.',409,'evaluation_required')
        snapshot=await capture(app.state.upstream,account)
        if not snapshot['ready']:raise Problem('Complete your CV and Career goal first.',409,'inputs_missing')
        status=evaluation_status(row,snapshot)
        if status['freshness']!='current':raise Problem('Your inputs changed beyond your goal skills. Re-evaluate your skills.',409,'full_evaluation_required')
        changes=status['goal_changes']
        if not changes:raise Problem('No goal skills changed since your last evaluation.',409,'nothing_to_refresh')
        try:kept=await compare_changes(account,result,snapshot,changes)
        except OutputProblem as error:raise Problem('These skills could not be compared just now. Try again.',502,'assessment_output') from error
        if kept is None:raise Problem('These goal changes need a full evaluation. Re-evaluate all your skills.',409,'full_evaluation_required')
        latest=await thread(app.state.store.load,account['id'])
        if latest['version']!=row['version']:raise Problem('Your workspace changed. Try again.',409,'version_conflict')
        refreshed={**kept,'id':str(uuid5(NAMESPACE_URL,'assessment:'+account['id']+':refresh:'+result['id']+':'+str(row['version'])+':'+snapshot['input_hash'])),
            'request_hash':digest({'refresh':result['id'],'input_hash':snapshot['input_hash']}),'created_at':stamp()}
        refreshed=await thread(app.state.store.save_result,account['id'],refreshed)
        row['result']=refreshed
        saved=await thread(app.state.store.cas,account['id'],row['version'],row)
        await prune(account['id'])
        return {'version':saved['version'],'result_id':refreshed['id'],'refreshed':changes}

    @app.get('/api/v1/assessments/skills/chat',response_model=SkillChatHistory)
    async def skill_chat_history(name:Annotated[str,Query(min_length=1,max_length=120)],
                                 canonical_skill_id:Annotated[str|None,Query(min_length=1,max_length=160)]=None,account=Depends(authenticated)):
        """The saved Skills Helper conversation about one skill, oldest turn first."""
        return {'turns':await thread(saved_chats().turns,account['id'],chat_key(name,canonical_skill_id))}

    @app.post('/api/v1/assessments/skills/chat',response_model=SkillChatReply)
    async def skill_chat(body:SkillChatInput,account=Depends(authenticated)):
        """Answer the person's next message about one skill's saved judgement, reading the earlier turns from the saved
        conversation. Saves the message and reply together; never changes the evaluation. New experience the person
        describes comes back as `evidence` for them to save and re-evaluate."""
        if not app.state.model.configured:raise Problem('The skill helper is unavailable right now.',503,'model_unavailable')
        result=(await thread(app.state.store.load,account['id'])).get('result')
        profile=(result or {}).get('skill_profile')
        if not profile or profile.get('status') not in ('evaluated','partial'):raise Problem('Evaluate your skills against your goal first.',409,'evaluation_required')
        context=skill_context(practised_result(result,await practice_points(account['id'])),body.name,body.canonical_skill_id)
        key=chat_key(body.name,body.canonical_skill_id)
        conversation=model_conversation(await thread(saved_chats().turns,account['id'],key),body.message)
        output=await app.state.model.generate(SkillChatOutput,CHAT_INSTRUCTIONS,{**context,'conversation':conversation})
        await thread(saved_chats().append,account['id'],key,body.name,person_turn(body.message),elo_turn(output.reply,output.evidence))
        return output

    @app.get('/api/v1/assessments/{identifier}',response_model=Result)
    async def history(identifier:str,account=Depends(authenticated)):
        return practised_result(await thread(app.state.store.result,account['id'],identifier),{},historical=True)

    @app.post('/internal/v1/assessments/skill-practice',response_model=SkillPracticeSaved)
    async def save_practice(body:SkillPracticeInput,account=Depends(authenticated)):
        """Replace the owner's points from completed roadmap tasks. Never routed by the gateway, and never part of the evaluation inputs."""
        saved=body.model_dump(mode='json')
        return {'digest':await thread(saved_practice().replace,account['id'],saved['expected_digest'],saved['skills'])}

    async def current_evaluation(account,evaluation_id,evaluation_input_hash):
        """The owner's saved Evaluation when it is the requested one and still current for the live inputs."""
        row=await thread(app.state.store.load,account['id']);result=row.get('result')
        if not result or result['id']!=evaluation_id or result['input_hash']!=evaluation_input_hash:raise evaluation_changed()
        status=evaluation_status(row,await capture(app.state.upstream,account))
        if status['freshness']!='current' or status['goal_changes']:raise evaluation_changed()
        return current_goal_scores(result)

    async def gaps_to_plan(account,evaluation):
        gaps=plan_gaps(evaluation,await career_prep(app.state.upstream,account['token'],evaluation['inputs'].get('goal_id')))
        return gaps,assessment_hash(evaluation,gaps)

    async def closing_worker(row,account):
        body=row['pending']['body']
        evaluation=await current_evaluation(account,body['evaluation_id'],body['evaluation_input_hash'])
        gaps,input_hash=await gaps_to_plan(account,evaluation)
        if input_hash!=body['input_hash']:raise Problem('The gaps to plan changed. Request the roadmap assessment again.',409,'inputs_changed')
        progress=row['pending'].setdefault('checkpoint',{})
        async def save(stage):
            row['pending']['checkpoint']=progress;row['pending']['stage']=stage
            await thread(saved_closing().checkpoint,account['id'],row)
        plans,status=await close_gaps(app.state.model,gaps,await thread(saved_closing().latest,account['id']),progress,save)
        await current_evaluation(account,body['evaluation_id'],body['evaluation_input_hash'])
        await thread(saved_closing().save_result,account['id'],{
            'id':str(uuid5(NAMESPACE_URL,'roadmap-assessment:'+account['id']+':'+row['pending']['id'])),'request_hash':row['pending']['hash'],
            'evaluation_id':evaluation['id'],'evaluation_input_hash':evaluation['input_hash'],'input_hash':input_hash,
            'created_at':stamp(),'status':status,'plans':plans})
        return row

    def launch_closing(owner,token,sample=False):
        """Run the owner's pending roadmap assessment in the background, beside any Evaluation operation."""
        key='roadmap-assessment:'+owner;existing=app.state.tasks.get(key)
        if (existing is not None and not existing.done()) or len(app.state.tasks)>=12:return
        runtime=SimpleNamespace(state=SimpleNamespace(store=saved_closing(),upstream=app.state.upstream,slots=app.state.slots))
        if sample and not isinstance(app.state.model,SampleModel):app.state.model=SampleModel(app.state.model,sample_answers)
        marker=SAMPLE.set(sample)
        try:task=asyncio.create_task(run_operation(runtime,owner,token,closing_worker))
        finally:SAMPLE.reset(marker)
        app.state.tasks[key]=task
        def completed(done):
            if app.state.tasks.get(key) is done:app.state.tasks.pop(key,None)
            if not done.cancelled():done.exception()
        task.add_done_callback(completed)

    @app.post('/internal/v1/assessments/roadmap',response_model=RoadmapAssessmentState,
              responses={202:{'model':RoadmapAssessmentState,'description':'The assessment is being prepared'}})
    async def roadmap_assessment(body:RoadmapAssessmentRequest,account=Depends(authenticated)):
        """Closing plans for the gaps of the owner's current Evaluation, for roadmap generation only. Returns the saved
        assessment when its inputs are unchanged, otherwise starts or joins the operation that prepares it.
        Never routed by the gateway."""
        owner=account['id']
        if body.sample and not dev_reset_enabled():raise Problem('Sample data is only available in development.',403,'sample_unavailable')
        evaluation=await current_evaluation(account,body.evaluation_id,body.evaluation_input_hash)
        gaps,input_hash=await gaps_to_plan(account,evaluation)
        latest=await thread(saved_closing().latest,owner)
        if latest and latest['input_hash']==input_hash:return {'status':'ready','assessment':latest}
        workspace=await thread(saved_closing().load,owner)
        pending=workspace.get('pending')
        if pending and pending['body']['input_hash']!=input_hash:
            raise Problem('Another roadmap assessment is running. Retry when it finishes.',409,'operation_pending')
        if not pending:
            failed=workspace.get('last_operation') or {}
            retry=failed.get('status')=='failed' and failed.get('failed_at_version')==workspace['version'] and (failed.get('body') or {}).get('input_hash')==input_hash
            run=RoadmapAssessmentRun(**failed['body']) if retry else RoadmapAssessmentRun(evaluation_id=evaluation['id'],
                evaluation_input_hash=evaluation['input_hash'],input_hash=input_hash,mutation_id=str(uuid4()),expected_version=workspace['version'],sample=body.sample)
            try:pending=(await thread(begin,saved_closing(),owner,run,'roadmap_assessment'))['pending']
            except Problem as error:
                pending=(await thread(saved_closing().load,owner)).get('pending')
                if error.code!='conflict' or not pending or pending['body']['input_hash']!=input_hash:raise
        launch_closing(owner,account['token'],bool(pending['body'].get('sample')))
        return JSONResponse(RoadmapAssessmentState(status='running',stage=pending['stage']).model_dump(mode='json'),202)

    @app.get('/internal/v1/assessments/roadmap',response_model=RoadmapAssessmentState)
    async def roadmap_assessment_state(account=Depends(authenticated)):
        """The owner's latest roadmap assessment or the state of its operation, resuming a pending one. Never routed by the gateway."""
        owner=account['id']
        workspace=await thread(saved_closing().load,owner)
        if pending:=workspace.get('pending'):
            launch_closing(owner,account['token'],bool(pending['body'].get('sample')))
            return {'status':'running','stage':pending.get('stage')}
        latest=await thread(saved_closing().latest,owner)
        failed=workspace.get('last_operation') or {}
        if failed.get('status')=='failed' and (latest or {}).get('input_hash')!=(failed.get('body') or {}).get('input_hash'):
            return {'status':'failed','error':failed.get('error'),'assessment':latest}
        return {'status':'ready','assessment':latest} if latest else {'status':'missing'}

    if dev_reset_enabled():
        @app.post('/api/v1/assessments/dev/sample',include_in_schema=False)
        async def dev_sample(account=Depends(authenticated)):
            row=await thread(app.state.store.load,account['id'])
            started=await run_sample(app,account,Generate(**sample_mutation(row,allow_partial=True)),'assessment',worker,sample_answers)
            return {'version':started['version'],'operation':evaluation_operation(started)}
    return app
app=create_app()
