"""Checkpointed single-call research with durable jobs and independently saved categories."""
from contextlib import suppress
from app.repositories.research_budget import research_budget, ResearchLimit
import asyncio
import logging
import time
from datetime import timedelta
from typing import TypedDict
from uuid import uuid4
from bson import ObjectId
from langgraph.graph import StateGraph,START,END
from langgraph.checkpoint.mongodb import MongoDBSaver
from langsmith import tracing_context
from starlette.concurrency import run_in_threadpool as thread
from app.ai.recovery import validation_detail
from app.ai.metrics import COUNTERS,usage_observer
from app.ai.opportunity_contracts import PROMPT_VERSION,ResearchAnswer,parse_answer,requested_fields,research_prompt,research_question
from app.workflows.model_waits import resume_obsolete_model_waits
from app.clients.search_sources import SearchBackendError,SourceRateLimit,search_country
from app.repositories.goals import GoalError,now
from app.schemas.analysis import ResearchContext,InterviewResearch,Generation
from app.schemas.opportunity import CATEGORIES,FIELDS,SEARCH_ALLOWANCE_WAIT,SUMMARY_UNAVAILABLE,CategoryResult,OpportunityReport,Summary
from .store import OpportunityStore
from .sources import pool,retain_useful,cited_findings
from app.domain.review import MAPPING_VERSION
from .domain import answer_findings,summary_input,dedupe_findings,one_name_per_round,rated_skills,goal_expectations
from pymongo.errors import PyMongoError

logger=logging.getLogger('uvicorn.error.opportunity')
NOT_FOUND_WARNING='Information pertaining to this category was not found in the retrieved sources.'
ACTIVITIES={
 'interview_intelligence':'searching_interviews',
 'internship_insights':'searching_internship',
 'career_progression':'searching_progression',
 'conversion_outcomes':'searching_conversion',
 'company_intelligence':'searching_company',
}


def availability_issues(settings,ai,source):
    """Capability codes only: never expose settings values or provider credentials."""
    if not settings.enabled:return ['research_disabled']
    issues=[]
    if not getattr(getattr(ai,'settings',None),'enabled',False):issues.append('reasoning_disabled')
    if not source.configured or not callable(getattr(source,'cited_answer',None)):issues.append('search_not_configured')
    return issues

def valid_levels(levels,categories):
    ids={f.finding_id for result in categories.values() for f in result.findings}
    def expectation(value):
        if not value:return None
        return {**value,'examples':[{**e,'finding_id':e.get('finding_id') if e.get('finding_id') in ids else None} for e in value['examples']]}
    return [{**level,'finding_ids':[i for i in level.get('finding_ids',[]) if i in ids],
             'reported_examples':[e for e in level.get('reported_examples',[]) if e.get('finding_id') in ids],
             'expectation':expectation(level.get('expectation'))} for level in levels or []][:60]

class State(TypedDict,total=False):
    job_id:str
    summary:dict
    research_id:str

class OpportunityEngine:
    def __init__(self,app,db,settings,ai):
        self.app=app;self.settings=settings;self.ai=ai;self.store=OpportunityStore(db,settings);self.db=self.store.db
        self.tasks={};self.stopping=False
        self.source=app.state.research_client
        self.store.research.policy+=':'+self.source.cache_policy
        self.availability_issues=availability_issues(settings,ai,self.source)
        self.available=not self.availability_issues
        graph=StateGraph(State)
        for name,node in [('load_context',self.load),('research',self.research),('summarize',self.summarize),('validate_persist',self.persist)]:graph.add_node(name,node)
        graph.add_edge(START,'load_context');graph.add_edge('load_context','research');graph.add_edge('research','summarize');graph.add_edge('summarize','validate_persist');graph.add_edge('validate_persist',END)
        saver=MongoDBSaver(db.client,db_name=db.name,checkpoint_collection_name='career_checkpoints',writes_collection_name='career_checkpoint_writes',ttl=86400)
        self.graph=graph.compile(checkpointer=saver)
        self.sweeper=asyncio.create_task(self.recover())

    async def job(self,state):return await thread(self.store.rows.find_one,{'_id':state['job_id']})
    async def load(self,state):
        if not await self.job(state):raise GoalError('Research run is no longer available.',404)
        return {}

    async def announce(self,job,*activities):
        await thread(self.store.rows.update_one,{'_id':job['_id'],'worker_token':job['worker_token']},{'$addToSet':{'activities':{'$each':list(activities)}}})

    async def ask(self,job,requested):
        """Claim the request before dispatch so worker recovery cannot send it twice."""
        claimed=await thread(self.store.rows.update_one,{'_id':job['_id'],'worker_token':job['worker_token'],'asked':{'$ne':True}},{'$set':{'asked':True}})
        if not claimed.modified_count:raise SearchBackendError('unavailable','An earlier research request ended without an answer.')
        skills=(job.get('skills') or []) if set(requested)==set(CATEGORIES) else []
        usage=[];observer=usage_observer.set(usage.append);started=time.monotonic();dispatched=True
        try:
            with research_budget(self.db,job['owner'],'opportunity',str(job['_id'])):
                lines=await self.source.cited_answer(research_prompt(requested,skills,job['public'].get('employment_type','unknown')),research_question(job['public'],now().year,skills),
                    country=search_country(job['public']['location']),timeout=self.settings.timeout_seconds)
        except ResearchLimit:
            dispatched=False
            raise
        finally:
            usage_observer.reset(observer)
            if dispatched:
                counts={name:sum(v.get(name,0) for v in usage) for name in COUNTERS}
                counts.update(model_calls=1,searches=1,latency_ms=int((time.monotonic()-started)*1000))
                await asyncio.shield(thread(self.store.rows.update_one,{'_id':job['_id'],'worker_token':job['worker_token']},
                    {'$inc':{f'metrics.research_search.{name}':count for name,count in counts.items()}}))
                logger.info('node=research latency_ms=%s',counts['latency_ms'])
        await self.announce(job,'checking_sources')
        answer=parse_answer(lines,requested_fields(requested),[s['name'] for s in skills])
        await thread(self.store.update,job['_id'],job['worker_token'],answer=answer.model_dump(mode='json'))
        return answer

    async def research(self,state):
        job=await self.job(state)
        requested=[k for k,v in job['categories'].items() if v['status'] in ('pending','running')]
        if not requested:return {}
        await self.announce(job,*(ACTIVITIES[k] for k in requested))
        await thread(self.store.update,job['_id'],job['worker_token'],**{f'categories.{k}.status':'running' for k in requested})
        answer=ResearchAnswer();error_code=None;attempted=True;started=time.monotonic()
        try:answer=ResearchAnswer.model_validate(job['answer']) if job.get('answer') else await self.ask(job,requested)
        except SourceRateLimit:
            error_code='source_rate_limited'
        except ResearchLimit as error:
            error_code=error.code
            attempted=False
        except SearchBackendError as error:
            error_code='source_timeout' if error.reason=='timeout' else 'source_unavailable'
            logger.warning('node=research error_code=%s reason=%s',error_code,error.reason)
        latency=int((time.monotonic()-started)*1000)
        findings,sources,kept=answer_findings(answer,requested,job['public'])
        if answer.lines and not kept and not error_code:error_code='invalid_output'
        updates={};results={k:CategoryResult.model_validate(v) for k,v in job['categories'].items()}
        for category in requested:
            results[category],retained=self.category_result(job,category,findings[category],sources[category],
                error_code=error_code,attempted=attempted,answered=bool(answer.lines),rejected=answer.rejected+len(answer.facts)-kept,latency=latency)
            updates[f'categories.{category}']=results[category].model_dump(mode='json')
            updates[f'retained_sources.{category}']=[s.model_dump(mode='json') for s in retained]
        if kept and set(requested)==set(CATEGORIES):updates['skill_levels']=rated_skills(answer,job.get('skills') or [],results)
        await thread(self.store.update,job['_id'],job['worker_token'],**updates)
        return {}

    def category_result(self,job,category,found,sources,*,error_code,attempted,answered,rejected,latency):
        """Merge new findings into the category's saved ones and explain its outcome."""
        stamp=now();old=CategoryResult.model_validate(job['categories'][category])
        pages=pool([*job.get('retained_sources',{}).get(category,[]),*[s.model_dump(mode='json') for s in sources]])
        findings,retained=retain_useful(category,one_name_per_round(dedupe_findings(category,[*old.findings,*found])),pages)
        outcome='validation_failed' if error_code=='invalid_output' else 'provider_failed' if error_code else 'findings_found' if findings else 'information_not_found' if answered else 'no_relevant_sources'
        status='partial' if error_code and findings else 'failed' if error_code else 'completed'
        missing=[field for field in FIELDS[category] if field not in {f.field for f in findings}]
        warnings=[]
        if error_code=='research_budget_exhausted':warnings.append('This run reached its search request or token limit.')
        if rejected:warnings.append('Unsupported claims were excluded; only independently validated citations are shown.')
        if not findings and not error_code:warnings.append(NOT_FOUND_WARNING)
        if any(f.confidence in ('low','insufficient_evidence') for f in findings):warnings.append('Some findings have limited confidence; inspect their sources before relying on them.')
        if any(f.scope!='exact' for f in findings):warnings.append('Some reports concern related roles, locations or employment types.')
        if any(f.conflict_group for f in findings):warnings.append('Conflicting reports are preserved separately; figures are not averaged.')
        logger.info('category=%s status=%s findings=%s',category,status,len(findings))
        return CategoryResult(status=status,outcome=outcome,source_ids=[s.source_id for s in retained],findings=findings,missing_fields=missing,warnings=warnings,error_code=error_code,
            researched_at=stamp,expires_at=stamp+timedelta(hours=self.settings.incomplete_hours if missing or error_code else self.settings.freshness_hours),
            searches=int(attempted),model_calls=int(attempted),latency_ms=latency),retained

    async def summarize(self,state):
        job=await self.job(state);categories={k:CategoryResult.model_validate(v) for k,v in job['categories'].items()}
        sources=pool([s for values in job.get('retained_sources',{}).values() for s in values])
        for result in categories.values():result.findings=cited_findings(result.findings,sources)
        await thread(self.store.update,job['_id'],job['worker_token'],**{f'categories.{k}':v.model_dump(mode='json') for k,v in categories.items()})
        facts=summary_input(categories)
        if not facts or any(v.status=='pending' for v in categories.values()):return {'summary':{}}
        await self.announce(job,'preparing_summary')
        ids=list(dict.fromkeys(f['id'] for f in facts))
        considerations=[f['id'] for f in facts if f['scope']!='exact' or f['confidence'] in ('low','insufficient_evidence') or f['conflict_group']]
        summary=Summary(overview_refs=ids[:3],key_takeaway_refs=ids[3:9],consideration_refs=considerations[:6])
        await thread(self.store.update,job['_id'],job['worker_token'],summary_error=False)
        return {'summary':summary.model_dump()}

    async def persist(self,state):
        job=await self.job(state);identifier=job['_id'];token=job['worker_token'];cache=job['cache'];context=ResearchContext.model_validate(job['context'])
        categories={k:CategoryResult.model_validate(v) for k,v in job['categories'].items()}
        pending=any(v.status=='pending' for v in categories.values());applicable=[v for v in categories.values() if v.status!='not_applicable'];failed=bool(applicable) and all(v.status=='failed' for v in applicable)
        complete=all(v.status in ('completed','not_applicable') for v in categories.values())
        status='failed' if failed else 'completed' if complete else 'partial'
        stamp=now();sources=pool([s for values in job.get('retained_sources',{}).values() for s in values])
        report=OpportunityReport(models={'research':self.source.search_model},fingerprint=context.details_fingerprint,opportunity_id=context.details_fingerprint if context.company else None,
            employment_type=job['public']['employment_type'],job_url=job['public']['job_url'],categories=categories,summary=Summary.model_validate(state.get('summary',{})),status=status,
            skill_levels=valid_levels(job.get('skill_levels'),categories),
            researched_at=stamp,expires_at=min(v.expires_at or stamp for v in categories.values()),warnings=['Summary uses only validated cited extracts.']+([SUMMARY_UNAVAILABLE] if job.get('summary_error') else []),summary_unavailable=bool(job.get('summary_error')))
        record=InterviewResearch(_id=str(ObjectId()),version=cache['version'],skill_mapping_version=MAPPING_VERSION,created_at=stamp,updated_at=stamp,
            **context.model_dump(),intelligence=report,sources=sources,
            research_status='failed' if failed else 'succeeded' if any(v.findings for v in categories.values()) else 'no_findings',last_researched_at=stamp,
            generation=Generation(provider=self.source.provider,model=self.source.search_model,prompt_version=PROMPT_VERSION,generated_at=stamp))
        record=await thread(self.store.research.finish,context,cache['token'],record)
        if not pending:await self.announce(job,'research_failed' if failed else 'research_partial' if status=='partial' else 'research_complete')
        failure=next((v.error_code for v in categories.values() if v.error_code),None)
        await thread(self.store.update,identifier,token,research_id=record.id,status='pending' if pending else status,finished=not pending,summary=report.summary.model_dump(),error_code=failure,
            limit_scope=job.get('limit_scope') if pending else None,provider=job.get('provider') if pending else None)
        await self.attach({**job,'research_id':record.id,'status':status,'finished':not pending})
        return {'research_id':record.id}

    def launch(self,identifier):
        if not self.available or self.stopping or identifier in self.tasks:return
        task=asyncio.create_task(self.execute(identifier));self.tasks[identifier]=task
        def done(value):
            self.tasks.pop(identifier,None)
            if not value.cancelled() and value.exception():logger.warning('Opportunity worker stopped; durable recovery will retry.')
        task.add_done_callback(done)

    async def recover(self):
        while not self.stopping:
            try:
                if self.available and getattr(self.ai.settings,'provider',None)=='compatible':
                    await thread(resume_obsolete_model_waits,self.store.rows,'opportunity_job')
                if self.available:
                    for row in await thread(self.store.due):self.launch(row['_id'])
            except PyMongoError:logger.warning('Opportunity recovery temporarily unavailable.')
            await asyncio.sleep(3)

    async def start(self,owner,goal,selection,session,run,key,command):
        if not self.available:raise GoalError('Opportunity Intelligence is unavailable on this server. Reload to see its availability details.',503)
        job=await thread(self.store.start,owner,goal,selection,session,run,key,command)
        if job['finished']:await self.attach(job)
        else:self.launch(job['_id'])
        return job

    async def execute(self,identifier):
        token=uuid4().hex;job=await thread(self.store.claim,identifier,token)
        if not job:return
        context=ResearchContext.model_validate(job['context']);cache=None
        try:
            cached=await thread(self.store.cached,context)
            if cached and cached.intelligence.status=='completed' and not cached.intelligence.summary_unavailable and cached.intelligence.researched_at>=job['created_at'] and all(v.status in ('completed','not_applicable') and not v.error_code and v.expires_at and v.expires_at>now() for v in cached.intelligence.categories.values()):
                await thread(self.store.update,identifier,token,research_id=cached.id,categories={k:v.model_dump(mode='json') for k,v in cached.intelligence.categories.items()},summary=cached.intelligence.summary.model_dump(),status=cached.intelligence.status,finished=True)
                await self.attach({**job,'research_id':cached.id});return
            cache=await thread(self.store.research.begin,context,True)
            if cache.get('processing'):
                await thread(self.store.update,identifier,token,status='pending',next_attempt_at=now()+timedelta(seconds=5));return
            await thread(self.store.rows.update_one,{'lease.token':cache['token']},{'$set':{'lease.expires_at':now()+timedelta(seconds=self.settings.run_seconds+60)}})
            await thread(self.store.update,identifier,token,cache=cache)
            config={'configurable':{'thread_id':identifier+':'+token},'recursion_limit':20,'callbacks':[]}
            with tracing_context(enabled=False):
                async with asyncio.timeout(self.settings.run_seconds):
                    await self.graph.ainvoke({'job_id':identifier},config,durability='sync')
        except asyncio.CancelledError:raise
        except (GoalError,TimeoutError,ValueError) as error:
            code='research_timeout' if isinstance(error,TimeoutError) else 'research_validation_failed' if isinstance(error,ValueError) else 'research_state_changed'
            logger.warning('research_error code=%s exception_type=%s detail=%s',code,type(error).__name__,validation_detail(error))
            latest=await thread(self.store.rows.find_one,{'_id':identifier});updates={}
            for category,value in latest.get('categories',{}).items():
                if value['status'] in ('pending','running'):
                    updates[f'categories.{category}.status']='partial' if value.get('findings') else 'failed'
                    updates[f'categories.{category}.error_code']=code
            partial=any(v['status']=='completed' or v.get('findings') for v in latest.get('categories',{}).values())
            await thread(self.store.update,identifier,token,status='partial' if partial else 'failed',finished=True,error_code=code,**updates)
            with suppress(GoalError):
                await thread(self.app.state.workspace_store.phase,job['owner'],job['session'],job['run'],'research_failed',
                    error='Research could not finish. Your goal and available findings remain saved.',error_code=code,retry_after=None)
        finally:
            if cache and cache.get('token'):await thread(self.store.research.fail,context,cache['token'],'partial')
            await thread(self.store.release,identifier,token)

    async def attach(self,job):
        if not job.get('research_id'):return
        latest=await thread(self.store.rows.find_one,{'_id':job['_id']})
        if latest:job=latest
        record=await thread(self.store.research.records.get_research,job['research_id'])
        if not record:return
        row=await thread(self.app.state.workspace_store.row,job['owner']);w=row.get('workspace',{})
        if str(row.get('goal_id'))!=job['goal_id'] or w.get('run_id')!=job['run']:return
        try:
            await thread(self.store.research.attach,job['owner'],job['goal_id'],job['selection'],job['_id'],job['digest'],record,goal_version=job.get('goal_version',w.get('revision')))
            categories=record.intelligence.categories.values()
            pending=not job['finished'] or any(v.status in ('pending','running') for v in categories)
            if not pending and (expectations:=goal_expectations(record,now())):
                await thread(self.app.state.goal_store.record_research,job['owner'],job['goal_id'],job.get('target_revision',1),expectations)
            failed=any(v.status in ('failed','partial') or v.error_code for v in categories)
            code=next((v.error_code for v in categories if v.error_code),None) or job.get('error_code')
            waiting=pending and code=='source_rate_limited' and job['next_attempt_at']>now()
            phase=('waiting_quota' if waiting else 'researching') if pending else 'research_failed' if failed else 'ready'
            retry=max(1,int((job['next_attempt_at']-now()).total_seconds())) if waiting else None
            message=SEARCH_ALLOWANCE_WAIT if waiting else 'Some research categories could not finish. Available findings remain readable.'
            await thread(self.app.state.workspace_store.phase,job['owner'],job['session'],job['run'],phase,research_id=record.id,
                error=None if phase in ('ready','researching') else message,error_code=None if phase in ('ready','researching') else code or 'research_unavailable',retry_after=retry,limit_scope=job.get('limit_scope'),provider=job.get('provider'))
        except GoalError:pass

    async def close(self):
        self.stopping=True;self.sweeper.cancel()
        for task in list(self.tasks.values()):task.cancel()
        await asyncio.gather(self.sweeper,*list(self.tasks.values()),return_exceptions=True)
