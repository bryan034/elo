"""Owner/version-scoped opportunity research commands and durable status reads."""
from fastapi import APIRouter,Depends,Request
from fastapi.encoders import jsonable_encoder
from starlette.concurrency import run_in_threadpool as thread
from app.api.v1.dependencies import owner, request_key, identifier
from app.repositories.goals import GoalError,now
from app.domain.source_scope import money_figures
from app.schemas.opportunity import MAX_CATEGORY_FINDINGS,MAX_RESEARCH_SOURCES,NOT_FOUND_WARNING,ResearchCommand,plain_text
from app.schemas.opportunity_api import OpportunityView,EvidenceView,PublicCategoryResult,PublicFinding,ResearchProgress
from app.workflows.opportunity.sources import pool
from app.repositories.question_memory import QuestionMemory
from app.workflows.round_titles import prepare as prepare_round_titles

PIP_FIELDS={'compensation':('internship_insights','compensation',False),'career_progression':('career_progression','conversion_salary',True)}

router=APIRouter(prefix='/api/v1/career/goals',tags=['J12/J13 Opportunity Intelligence'])

def engine(request):
    value=getattr(request.app.state,'opportunities',None)
    if value is None:raise GoalError('Opportunity research storage is unavailable.',503)
    return value

async def target(request,account,goal_id):
    value=engine(request)
    goal=await thread(value.store.research.records.get_private,'career_goals',identifier(goal_id),account)
    if not goal:raise GoalError('This career goal was not found.',404)
    return goal

async def question_records(request,account,goal):
    repo=request.app.state.workspace_store
    row=await thread(repo.row,account)
    if str(row.get('goal_id'))!=goal.id or not row.get('workspace',{}).get('session_id'):return []
    return await thread(QuestionMemory(repo,request.app.state.research_store).entries,account,row)

def question_views(records):
    return [{'research_id':record.id,'research_version':record.version,'focus':record.question_focus,
             'findings':record.question_findings,'sources':record.sources,'updated_at':record.updated_at} for record in records]

def with_question_findings(categories,sources,questions):
    """Pip's verified job facts join the existing category that shows their field, with their pages added to the sources.

    Career-progression facts count only when they state a money figure, since they fill the pay field.
    """
    categories=dict(categories);sources=list(sources)
    for question in questions:
        if question['focus'] not in PIP_FIELDS:continue
        name,field,needs_money=PIP_FIELDS[question['focus']]
        if name not in categories:continue
        result=categories[name]=PublicCategoryResult.model_validate(categories[name])
        ids={f.finding_id for f in result.findings}
        texts={' '.join(plain_text(f.value).casefold().split()) for f in result.findings}
        for finding in question['findings']:
            text=' '.join(plain_text(finding.value).casefold().split())
            if finding.scope!='exact' or finding.finding_id in ids or text in texts or len(result.findings)>=MAX_CATEGORY_FINDINGS:continue
            if needs_money and not money_figures(plain_text(finding.value)):continue
            result.findings.append(PublicFinding.model_validate({**finding.model_dump(),'field':field,'found_via':'pip'}))
            ids.add(finding.finding_id);texts.add(text)
            result.missing_fields=[f for f in result.missing_fields if f!=field]
            if result.outcome in ('information_not_found','no_relevant_sources'):result.outcome='findings_found'
            result.warnings=[w for w in result.warnings if w!=NOT_FOUND_WARNING]
            known={s.source_id for s in sources}
            sources+=[s for s in question['sources'] if s.source_id in finding.source_ids and s.source_id not in known]
    return categories,sources[:MAX_RESEARCH_SOURCES]

async def presentation(request,account,goal):
    service=engine(request);job=await thread(service.store.latest,account,goal.id,goal.target_revision)
    questions=question_views(await question_records(request,account,goal))
    availability={'available':service.available,'availability_issues':service.availability_issues,'question_research':questions}
    if not job:return {**availability,'status':'pending','job_id':None,'career_target_id':goal.id,'research_id':None,'categories':{},'error_code':None}
    record=await thread(service.store.research.records.get_research,job['research_id']) if job.get('research_id') else None
    if not job['finished']:service.launch(job['_id'])
    categories,sources=with_question_findings(job['categories'],pool([s for values in job.get('retained_sources',job.get('evidence',{})).values() for s in values]),questions)
    return jsonable_encoder({**availability,'job_id':job['_id'],'career_target_id':goal.id,'status':job['status'],
        'employment_type':job.get('public',{}).get('employment_type','unknown'),
        'research_id':record.id if record else None,'research_version':record.version if record else None,'sources':sources,'categories':categories,'finished':job['finished'],
        'round_titles':await prepare_round_titles(request,account,job['categories'],job['finished']),
        'summary':job.get('summary',{}),'metrics':job.get('metrics',{}),'error_code':job.get('error_code'),'updated_at':job['updated_at'],
        'retry_after':max(0,int((job['next_attempt_at']-now()).total_seconds())) if not job['finished'] else None},by_alias=True)

@router.get('/{goal_id}/opportunity-research/progress',response_model=ResearchProgress)
async def progress(goal_id:str,request:Request,account=Depends(owner)):
    service=engine(request);goal_id=identifier(goal_id)
    revision=await thread(request.app.state.goal_store.target_revision,account,goal_id)
    if revision is None:raise GoalError('This career goal was not found.',404)
    job=await thread(service.store.latest_job,account,goal_id,revision)
    if not job:return {'status':'pending','finished':True,'result_version':None,'categories':{}}
    if not job['finished']:service.launch(job['_id'])
    return jsonable_encoder({'status':job['status'],'finished':job['finished'],'categories':job['categories'],
        'result_version':job['updated_at'],'research_id':job.get('research_id'),
        'retry_after':max(0,int((job['next_attempt_at']-now()).total_seconds())) if not job['finished'] else None})

def evidence_view(finding,sources):
    return jsonable_encoder({'finding_id':finding.finding_id,'quotes':finding.quotes,'sources':[s for s in sources if s.source_id in finding.source_ids]})

def question_evidence(records,finding_id):
    """Evidence of a Pip finding, which the report view may show inside its categories."""
    return next((evidence_view(f,r.sources) for r in records for f in r.question_findings if f.finding_id==finding_id),None)

@router.get('/{goal_id}/opportunity-research/findings/{finding_id}/evidence',response_model=EvidenceView)
async def evidence(goal_id:str,finding_id:str,research_id:str,request:Request,account=Depends(owner)):
    goal=await target(request,account,goal_id);service=engine(request)
    linked=await thread(service.store.research.linked,account,goal.id)
    if research_id not in linked:
        records=await question_records(request,account,goal)
        record=next((r for r in records if r.id==research_id),None)
        found=question_evidence([record] if record else [],finding_id)
        if not found:raise GoalError('Research evidence was not found for this goal.',404)
        return found
    record=await thread(service.store.research.records.get_research,identifier(research_id))
    finding=next((f for c in record.intelligence.categories.values() for f in c.findings if f.finding_id==finding_id),None) if record and record.intelligence else None
    if not finding:
        found=question_evidence(await question_records(request,account,goal),finding_id)
        if not found:raise GoalError('Finding was not found in this research version.',404)
        return found
    return evidence_view(finding,record.sources)

@router.get('/{goal_id}/opportunity-research',response_model=OpportunityView,response_model_exclude={'sources':{'__all__':{'evidence'}},'categories':{'__all__':{'findings':{'__all__':{'quotes'}}}}})
async def read(goal_id:str,request:Request,research_id:str|None=None,account=Depends(owner)):
    goal=await target(request,account,goal_id);service=engine(request)
    if research_id:
        linked=await thread(service.store.research.linked,account,goal.id)
        if research_id not in linked:raise GoalError('This research version was not found for this goal.',404)
        record=await thread(service.store.research.records.get_research,identifier(research_id))
        if not record or not record.intelligence:raise GoalError('Opportunity report was not found.',404)
        current=await thread(request.app.state.workspace_store.row,account)
        questions=question_views(await question_records(request,account,goal)) if current.get('workspace',{}).get('research_id')==record.id else []
        categories,sources=with_question_findings(record.intelligence.categories,record.sources,questions)
        return OpportunityView(available=service.available,availability_issues=service.availability_issues,job_id=None,career_target_id=goal.id,status=record.intelligence.status,employment_type=record.intelligence.employment_type,finished=True,historical=True,research_id=record.id,research_version=record.version,categories=categories,sources=sources,round_titles=await prepare_round_titles(request,account,record.intelligence.categories),summary=record.intelligence.summary,updated_at=record.updated_at,question_research=questions)
    return await presentation(request,account,goal)

@router.post('/{goal_id}/opportunity-research',status_code=202,response_model=OpportunityView,response_model_exclude={'sources':{'__all__':{'evidence'}},'categories':{'__all__':{'findings':{'__all__':{'quotes'}}}}})
async def start(goal_id:str,body:ResearchCommand,request:Request,account=Depends(owner),key=Depends(request_key)):
    goal=await target(request,account,goal_id);service=engine(request)
    current=await thread(request.app.state.goal_store.current,account)
    if not current['goal'] or current['goal'].id!=goal.id or goal.version!=body.expected_version or current['selection_version']!=body.expected_selection_version:
        raise GoalError('The current career goal changed. Reload before researching.')
    row=await thread(request.app.state.workspace_store.row,account);workspace=row.get('workspace',{})
    await service.start(account,goal,current['selection_version'],workspace['session_id'],workspace['run_id'],key,body.model_dump(mode='json'))
    return await presentation(request,account,goal)
