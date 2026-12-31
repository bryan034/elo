"""Shared immutable public research and private per-goal references."""
from datetime import timedelta
from uuid import uuid4
from bson import ObjectId
from bson.codec_options import CodecOptions
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from app.repositories.analysis import AnalysisRepository
from app.repositories.goals import GoalError, now
from app.domain.goal_changes import same_target
from app.assessment.inputs import inputs_changed
from app.domain.review import MAPPING_VERSION
from app.schemas.analysis import ResearchContext
from app.workflows.opportunity.domain import public_opportunity
from app.core.user_messages import NOT_FOUND, TIMED_OUT, UPDATED_ELSEWHERE

POLICY='public-interview-research-v5'
FRESHNESS=timedelta(days=7)

class ResearchStore:
    def __init__(self,database):
        db=database.with_options(codec_options=CodecOptions(tz_aware=True))
        self.cache,self.state=db.research_contexts,db.career_state
        self.policy=POLICY
        self.records=AnalysisRepository(db)

    def ensure_indexes(self):self.records.ensure_indexes()

    def goal(self,owner,goal_id,version=None):
        goal=self.records.get_private('career_goals',goal_id,owner)
        if not goal:raise GoalError(NOT_FOUND,404)
        if version is not None and not same_target(goal,version):
            raise GoalError(UPDATED_ELSEWHERE)
        return goal

    def context_keys(self,goal):
        context=ResearchContext(**{key:getattr(goal,key,None) for key in ResearchContext.model_fields})
        return {context.reuse_key(),public_opportunity(goal)[1].reuse_key()}

    def link_state(self, owner):
        return self.state.find_one({'_id': owner}, {'research_links': 1, 'research_link_meta': 1,
                                                    'workspace.review_id': 1, 'workspace.research_id': 1}) or {}

    def linked(self,owner,goal_id,*,current=False,goal_version=None):
        row=self.link_state(owner)
        if not current:return row.get('research_links',{}).get(goal_id,[])
        return self.current_links(row,self.goal(owner,goal_id,goal_version))

    def current_links(self,row,goal):
        goal_id=goal.id
        linked=row.get('research_links',{}).get(goal_id,[])
        keys=self.context_keys(goal)
        metadata=row.get('research_link_meta',{}).get(goal_id,{})
        workspace=row.get('workspace',{})
        result=[]
        for identifier in linked:
            meta=metadata.get(identifier,{})
            if 'target_revision' in meta:
                if meta['target_revision']!=goal.target_revision:continue
            elif goal.target_revision!=1 or not same_target(goal,meta.get('goal_version',1)):
                continue
            context_key=meta.get('context_key')
            if context_key is None:
                old=self.records.database.interview_research.find_one({'_id':ObjectId(identifier)},{'context_key':1}) or {}
                context_key=old.get('context_key')
            if context_key in keys:
                result.append(identifier)
            elif workspace.get('review_id')==goal_id and identifier==workspace.get('research_id'):
                # Skill and requirement edits can keep the attached report without changing the shared cache key.
                record=self.records.get_research(identifier)
                if record and record.model_copy(update={'details_fingerprint':None}).context_key in keys:
                    result.append(identifier)
        return result

    def read(self,owner,goal_id,research_id=None,*,current=False,goal_version=None):
        current=current or research_id is None
        row = self.link_state(owner)
        goal = self.goal(owner, goal_id, goal_version) if current else None
        history = row.get('research_links', {}).get(goal_id, [])
        linked = self.current_links(row, goal) if goal else history
        if research_id and research_id not in linked:
            if current and research_id in history:
                raise GoalError(UPDATED_ELSEWHERE)
            raise GoalError(NOT_FOUND,404)
        record=self.records.get_research(research_id or linked[-1]) if linked else None
        if goal and not self.records.database.career_goals.find_one(
                {'_id': ObjectId(goal.id), 'user_id': owner, 'version': goal.version}, {'_id': 1}):
            self.goal(owner, goal_id, goal.version)
        return record

    def begin(self,context,refresh):
        key=context.reuse_key()
        latest=self.records.database.interview_research.find_one({'context_key':key},sort=[('version',-1)])
        upsert=lambda:self.cache.update_one({'_id':key},{'$setOnInsert':{'version':latest['version'] if latest else 0,'status':'missing'}},upsert=True)
        try:upsert()
        except DuplicateKeyError:upsert()
        row=self.cache.find_one({'_id':key})
        current=self.records.get_research(row['result']) if row.get('result') else None
        if current and current.skill_mapping_version==MAPPING_VERSION and row.get('policy')==self.policy and current.last_researched_at>=now()-FRESHNESS and not refresh:
            return {'record':current,'reused':True}
        token=uuid4().hex
        lease=self.cache.find_one_and_update({'_id':key,'$or':[{'lease':{'$exists':False}},{'lease.expires_at':{'$lt':now()}}]},
            {'$set':{'lease':{'token':token,'expires_at':now()+timedelta(seconds=100)},'status':'processing'},'$inc':{'version':1}},return_document=ReturnDocument.AFTER)
        if not lease:return {'processing':True}
        return {'token':token,'version':lease['version']}

    def finish(self,context,token,record):
        if not self.cache.find_one({'_id':context.reuse_key(),'lease.token':token,'lease.expires_at':{'$gt':now()}}):
            raise GoalError(TIMED_OUT)
        record=self.records.save_research(record,trusted_sources={s.source_id:s for s in record.sources})
        updated=self.cache.update_one({'_id':context.reuse_key(),'lease.token':token},
            {'$set':{'result':record.id,'status':record.research_status,'policy':self.policy},'$unset':{'lease':''}})
        if not updated.matched_count:raise GoalError(UPDATED_ELSEWHERE)
        return record

    def fail(self,context,token,status):
        self.cache.update_one({'_id':context.reuse_key(),'lease.token':token},{'$set':{'status':status},'$unset':{'lease':''}})

    def attach(self,owner,goal_id,selection,key,digest,record,*,goal_version,reused=False):
        if type(goal_version) is not int or goal_version<1:
            raise GoalError(UPDATED_ELSEWHERE)
        goal=self.goal(owner,goal_id,goal_version)
        if record.context_key not in self.context_keys(goal):
            raise GoalError(UPDATED_ELSEWHERE)
        receipt={'key':key,'hash':digest,'goal_id':goal_id,'goal_version':goal_version,'research_id':record.id}
        meta={'reused':reused,'goal_version':goal_version,'target_revision':goal.target_revision,'context_key':record.context_key}
        before=self.state.find_one({'_id':owner},{'research_links.'+goal_id:1,'research_link_meta.'+goal_id+'.'+record.id:1}) or {}
        matched=self.state.update_one({'_id':owner,'version':selection,'goal_id':ObjectId(goal_id)},
            {'$set':{'research_link_meta.'+goal_id+'.'+record.id:meta},'$addToSet':{'research_links.'+goal_id:record.id},'$push':{'research_receipts':{'$each':[receipt],'$slice':-100}}})
        if not matched.matched_count:raise GoalError(UPDATED_ELSEWHERE)
        if record.id not in before.get('research_links',{}).get(goal_id,[]) or before.get('research_link_meta',{}).get(goal_id,{}).get(record.id)!=meta:inputs_changed()
        self.goal(owner,goal_id,goal_version)
