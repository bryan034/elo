"""Durable private jobs in research_contexts; immutable public reports reuse interview_research."""
from datetime import timedelta
from bson.codec_options import CodecOptions
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from app.repositories.goals import GoalError,fingerprint,now
from app.repositories.research import ResearchStore
from app.schemas.opportunity import CATEGORIES, CategoryResult, FIELDS, MAX_CATEGORY_SOURCES
from .domain import public_opportunity,rating_skills
from app.core.user_messages import SAVE_FAILED, STILL_WORKING, UPDATED_ELSEWHERE

CATEGORY_PROGRESS={f'categories.{key}.{field}':1 for key in CATEGORIES for field in ('status','error_code')}
CATEGORY_OUTCOMES={f'categories.{key}.{field}':1 for key in CATEGORIES for field in ('outcome','missing_fields')}


def same_target(target_revision):
    """Job rows researched for this target revision; rows saved before revisions count as the first."""
    return [{'target_revision':target_revision},*([{'target_revision':{'$exists':False}}] if target_revision==1 else [])]

LEASE_SECONDS=360

class OpportunityStore:
    def __init__(self,db,settings):
        db=db.with_options(codec_options=CodecOptions(tz_aware=True));self.db=db;self.rows=db.research_contexts;self.settings=settings
        self.research=ResearchStore(db);self.research.policy='opportunity-single-call-v10'
        self.rows.create_index([('kind',1),('finished',1),('next_attempt_at',1)])
        self.rows.create_index([('owner',1),('goal_id',1),('created_at',-1)])
        self.rows.create_index([('owner',1),('goal_id',1),('run',1)],unique=True,partialFilterExpression={'kind':'opportunity_job','finished':False})

    def cached(self,context):
        row=self.rows.find_one({'_id':context.reuse_key(),'policy':self.research.policy}) or {}
        record=self.research.records.get_research(row['result']) if row.get('result') else None
        return record if record and record.intelligence else None

    def start(self,owner,goal,selection,session,run,key,command):
        public,context=public_opportunity(goal);digest=fingerprint(command)
        identifier='oi-job:'+fingerprint({'owner':owner,'key':key})
        receipt_id='oi-command:'+fingerprint({'owner':owner,'key':key})
        receipt=self.rows.find_one({'_id':receipt_id})
        if receipt:
            if receipt['digest']!=digest or receipt['goal_id']!=goal.id:raise GoalError(SAVE_FAILED)
            return self.rows.find_one({'_id':receipt['job_id']})
        old=self.rows.find_one({'_id':identifier})
        if old:
            if old['digest']!=digest or old['goal_id']!=goal.id:raise GoalError(SAVE_FAILED)
            return old
        active=self.rows.find_one({'kind':'opportunity_job','owner':owner,'goal_id':goal.id,'run':run,'finished':False})
        if active:
            requested=[command['category']] if command.get('category') else list(CATEGORIES)
            if (command.get('refresh') or command.get('category')) and not set(requested)<=set(active.get('requested',CATEGORIES)):raise GoalError(STILL_WORKING)
            try:self.rows.insert_one({'_id':receipt_id,'kind':'opportunity_command','owner':owner,'goal_id':goal.id,'digest':digest,'job_id':active['_id']})
            except DuplicateKeyError:
                receipt=self.rows.find_one({'_id':receipt_id})
                if receipt['digest']!=digest:raise GoalError(SAVE_FAILED) from None
            return active
        cached=self.cached(context)
        if not cached and command.get('category'):
            previous=self.latest(owner,goal.id,goal.target_revision)
            if previous and previous['finished'] and previous.get('research_id') and previous['context']==context.model_dump(mode='json'):
                prior=self.research.records.get_research(previous['research_id'])
                if prior and prior.intelligence:cached=prior
        categories={k:CategoryResult().model_dump(mode='json') for k in CATEGORIES}
        sources=[]
        if cached:
            categories={k:v.model_dump(mode='json') for k,v in cached.intelligence.categories.items()};sources=[s.model_dump(mode='json') for s in cached.sources]
        requested=[command['category']] if command.get('category') else list(CATEGORIES)
        for category in requested:
            result=CategoryResult.model_validate(categories[category])
            if command.get('refresh') or command.get('category') or result.status in ('failed','partial','pending','running') or not result.expires_at or result.expires_at<=now():
                categories[category]={**categories[category],'status':'pending','error_code':None,'outcome':None}
        for category,value in categories.items():
            if category not in requested and value['status'] in ('pending','running'):
                categories[category]=CategoryResult(status='partial',missing_fields=list(FIELDS[category])).model_dump(mode='json')
        pending=[k for k in requested if categories[k]['status']=='pending']
        summary_pending=bool(cached and cached.intelligence.summary_unavailable)
        retained={category:[s for s in sources if s['source_id'] in set(value.get('source_ids',[]))|{sid for finding in value['findings'] for sid in finding['source_ids']}][:MAX_CATEGORY_SOURCES] for category,value in categories.items()}
        row={'_id':identifier,'kind':'opportunity_job','owner':owner,'goal_id':goal.id,'goal_version':goal.version,'target_revision':goal.target_revision,'selection':selection,'session':session,'run':run,
             'digest':digest,'public':public,'context':context.model_dump(mode='json'),'status':'pending' if pending or summary_pending else cached.intelligence.status,
             'metrics':{},'finished':not (pending or summary_pending),'categories':categories,
             'retained_sources':retained,'requested':pending,'skills':rating_skills(goal),'skill_levels':[v.model_dump(mode='json') for v in cached.intelligence.skill_levels] if cached else [],'research_id':cached.id if cached else None,'created_at':now(),'updated_at':now(),'next_attempt_at':now(), 'summary':cached.intelligence.summary.model_dump() if cached else {}}
        try:self.rows.insert_one(row)
        except DuplicateKeyError:
            existing=self.rows.find_one({'_id':identifier})
            if existing:
                if existing['digest']!=digest:raise GoalError(UPDATED_ELSEWHERE) from None
                return existing
            return self.start(owner,goal,selection,session,run,key,command)
        return row

    def latest(self,owner,goal_id,target_revision=None):
        """The newest research job for this goal's target; refinements keep their target's research."""
        query={'kind':'opportunity_job','owner':owner,'goal_id':goal_id}
        if target_revision is not None:query['$or']=same_target(target_revision)
        return self.rows.find_one(query,sort=[('created_at',-1)])

    def retry(self,job):
        categories={key:{**value,'status':'pending','error_code':None,'outcome':None}
            for key,value in job['categories'].items()
            if key in job.get('requested',CATEGORIES) and value['status'] in ('failed','partial','running')}
        values={f'categories.{key}':value for key,value in categories.items()}
        values.update(finished=False,status='pending',summary={},error_code=None,limit_scope=None,provider=None,
            next_attempt_at=now(),updated_at=now(),activities=[])
        try:
            return self.rows.update_one({'_id':job['_id'],'finished':True,'updated_at':job['updated_at']},
                {'$set':values,'$unset':{'asked':'','answer':'','answers':'','dispatched':'','worker_until':'','worker_token':''},
                 '$inc':{'attempt':1}}).modified_count
        except DuplicateKeyError:
            return False

    def claim(self,identifier,token):
        return self.rows.find_one_and_update({'_id':identifier,'finished':False,'next_attempt_at':{'$lte':now()},
             '$or':[{'worker_until':{'$exists':False}},{'worker_until':{'$lte':now()}}]},
             {'$set':{'worker_token':token,'worker_until':now()+timedelta(seconds=LEASE_SECONDS),'status':'running','updated_at':now()}},return_document=ReturnDocument.AFTER)

    def update(self,identifier,token,**values):
        values['updated_at']=now()
        retry=values.pop('next_attempt_at',None)
        update={'$set':values}
        if retry:update['$max']={'next_attempt_at':retry}
        result=self.rows.update_one({'_id':identifier,'worker_token':token},update)
        if not result.matched_count:raise GoalError(UPDATED_ELSEWHERE)

    def renew(self,identifier,token):
        self.rows.update_one({'_id':identifier,'worker_token':token},{'$set':{'worker_until':now()+timedelta(seconds=LEASE_SECONDS)}})

    def release(self,identifier,token):
        self.rows.update_one({'_id':identifier,'worker_token':token},{'$unset':{'worker_until':'','worker_token':''}})

    def due(self):
        return list(self.rows.find({'kind':'opportunity_job','finished':False,'next_attempt_at':{'$lte':now()},
            '$or':[{'worker_until':{'$exists':False}},{'worker_until':{'$lte':now()}}]}, {'_id':1}).limit(20))

    def latest_job(self,owner,goal_id,target_revision):
        return self.rows.find_one({'kind':'opportunity_job','owner':owner,'goal_id':goal_id,'$or':same_target(target_revision)},
            {**CATEGORY_PROGRESS,'status':1,'finished':1,'updated_at':1,'research_id':1,'next_attempt_at':1},sort=[('created_at',-1)])

    def run_job(self,owner,goal_id,run,*,full=False):
        return self.rows.find_one({'kind':'opportunity_job','owner':owner,'goal_id':goal_id,'run':run},
            None if full else {**CATEGORY_PROGRESS,**CATEGORY_OUTCOMES,'created_at':1,'updated_at':1,'research_id':1,'activities':1,'finished':1,'error_code':1,'next_attempt_at':1,'provider':1,'limit_scope':1},sort=[('created_at',-1)])
