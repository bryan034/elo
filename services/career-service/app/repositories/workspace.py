"""One account workspace; goal selection and workspace pointers change atomically."""
from datetime import timedelta
from bson import ObjectId
from pymongo.errors import DuplicateKeyError
from app.repositories.account_deletion import guard_admission
from app.repositories.goals import GoalError,discovery_cleanup,load_goal,now,stable_id
from app.domain.goal_changes import same_target
from app.assessment.inputs import inputs_changed
from elo_shared.plans import singapore_month
from app.schemas.goals import SaveGoal
from app.schemas.workspace import ProgressGoal
from app.core.user_messages import JOB_NOT_IDENTIFIED, NEWER_CONVERSATION, SAVE_FAILED, STILL_WORKING, UPDATED_ELSEWHERE


def research_thread_id(owner,session,run):
    return f'career-v2:{owner}:{session}:{run}'

INPUT_LEASE_SECONDS=75

class WorkspaceStore:
    def __init__(self,goals,reviews,research):
        self.goals,self.reviews,self.research,self.rows=goals,reviews,research,goals.state

    def can_reuse_research(self,row,goal):
        workspace=row['workspace']
        if workspace.get('phase')!='ready' or not same_target(goal,workspace.get('revision',0)):return False
        identifier=workspace.get('research_id')
        return identifier is None or identifier in self.research.current_links(row,goal)

    def row(self,owner):
        row=self.rows.find_one({'_id':owner}) or {};workspace=row.get('workspace',{})
        goal=self.goals.goals.find_one({'_id':row['goal_id'],'user_id':owner},{'version':1}) if row.get('goal_id') and workspace else None
        if goal and workspace.get('review_id')!=str(goal['_id']):
            version=max(goal['version'],workspace.get('revision',1))
            if self.goals.goals.update_one({'_id':goal['_id'],'user_id':owner,'version':goal['version']},{'$max':{'version':version}}).modified_count:inputs_changed()
            self.rows.update_one({'_id':owner,'version':row['version'],'goal_id':goal['_id'],'workspace.review_id':workspace.get('review_id')},
                {'$set':{'workspace.review_id':str(goal['_id']),'workspace.revision':version,'selected_review':{'id':str(goal['_id']),'version':version}}})
            row=self.rows.find_one({'_id':owner}) or {};workspace=row.get('workspace',{});goal['version']=version
        if goal and workspace.get('review_id')==str(goal['_id']) and goal['version']>workspace.get('revision',0):
            changes={'workspace.revision':goal['version'],'selected_review':{'id':str(goal['_id']),'version':goal['version']},'dependent_results_need_review':True}
            stored=self.goals.goals.find_one({'_id':goal['_id'],'user_id':owner})
            if not stored or not self.can_reuse_research(row,load_goal(stored)):
                changes.update({'workspace.run_id':str(ObjectId()),'workspace.research_id':None,
                    'workspace.phase':'research_pending','workspace.error':None,'workspace.error_code':None,'workspace.retry_after':None,'workspace.limit_scope':None,'workspace.provider':None})
            repair={'_id':owner,'version':row['version'],'goal_id':goal['_id'],'workspace.revision':workspace.get('revision',0),
                '$or':[{'incoming.until':{'$exists':False}},{'incoming.until':{'$lte':now()}}]}
            if self.rows.update_one(repair,
                {'$set':changes,'$inc':{'version':1},'$unset':{'workspace.edit_draft':'','workspace.worker_until':''}}).matched_count:inputs_changed()
            row=self.rows.find_one({'_id':owner}) or {}
        return row

    def check_revision(self, workspace, goal):
        if goal and workspace.get('review_id') == goal.id and workspace['revision'] != goal.version:
            raise GoalError(UPDATED_ELSEWHERE)

    def current_for_workspace(self,owner,workspace):
        current=self.goals.current(owner)
        self.check_revision(workspace, current['goal'])
        return current

    def progress_goal(self, owner, row):
        if not row.get('goal_id'):
            return None
        data = self.goals.goals.find_one({'_id': row['goal_id'], 'user_id': owner},
            {'version': 1, 'requirements_source': 1, 'skills.item_id': 1, 'skills.version': 1,
             'skills.name': 1, 'skills.sub_skills.item_id': 1})
        goal = ProgressGoal.model_validate(data) if data else None
        self.check_revision(row.get('workspace', {}), goal)
        return goal

    def ensure(self,owner,expires_at=None):
        initial={'version':0,'goal_id':None,'receipts':[]}
        with guard_admission(self.rows,owner,{'_id':owner,**initial},expires_at):
            def upsert():
                self.rows.update_one({'_id':owner},{'$setOnInsert':initial},upsert=True)
            try:upsert()
            except DuplicateKeyError:upsert()

    def check_input(self,owner,key,digest,plan):
        row=self.row(owner)
        for receipt in row.get('workspace_inputs',[]):
            if receipt['key']==key:
                if receipt['hash']!=digest:raise GoalError(SAVE_FAILED)
                return row,False
        self.goals.require_new_goal(owner,plan,row,singapore_month(now()))
        return row,True

    def claim_input(self,owner,key,digest,plan=None,*,expires_at=None):
        self.ensure(owner,expires_at);row,claim=self.check_input(owner,key,digest,plan)
        if not claim:
            self.goals.clear_discoveries(owner)
            return False
        incoming=row.get('incoming',{})
        if incoming.get('key')==key and incoming.get('until',now())>now():raise GoalError(STILL_WORKING)
        changed=self.rows.update_one({'_id':owner},{'$set':{'incoming':{'key':key,'hash':digest,'until':now()+timedelta(seconds=INPUT_LEASE_SECONDS)},'active_discovery':None}})
        if not changed.matched_count:raise GoalError(UPDATED_ELSEWHERE)
        return True

    def activate(self,owner,session,review,*,input_key=None,digest=None,keep_run=False,chat_receipt=None,
                 replacement_plan=None,direction_receipt=None,task_times=None):
        row=self.row(owner);workspace=row.get('workspace',{})
        month=singapore_month(now())
        query={'_id':owner,'version':row.get('version',0)}
        if input_key:query.update({'incoming.key':input_key,'incoming.hash':digest})
        else:query['workspace.session_id']=session
        if input_key and row.get('incoming',{}).get('key')!=input_key:raise GoalError(UPDATED_ELSEWHERE)
        if not input_key and workspace.get('session_id')!=session:raise GoalError(NEWER_CONVERSATION)
        if not review.content.role or not review.content.field:raise GoalError(JOB_NOT_IDENTIFIED,422)
        selected=row.get('selected_review',{}) or {}
        if not input_key and selected=={'id':review.id,'version':review.version}:
            self.goals.clear_discoveries(owner)
            return row
        command=SaveGoal(target_type=review.target_type,role=review.content.role,field=review.content.field,company=review.content.company,
            location=review.content.location,seniority_level=review.content.seniority_level,job_url=review.content.job_url,employment_type=review.content.employment_type,
            review_id=review.id,expected_review_version=review.version,expected_selection_version=row.get('version',0))
        if review.base_goal_id==review.id:
            goal=load_goal(self.reviews._row(review.id,owner))
            if goal.version!=review.version:raise GoalError(UPDATED_ELSEWHERE)
            last=goal.changes[-1] if goal.changes else None
            new_target=bool(last and last.version==goal.version and last.kind=='new_target')
        else:
            source='jd' if input_key else 'direction' if direction_receipt else 'review'
            candidate=self.reviews.goal(review,owner,stable_id(owner,session+':'+str(review.version)+review.id,'auto-goal'),command)
            previous=self.goals.stored(owner)
            if self.goals.revised(previous,candidate,source,None)[1]:self.goals.require_new_goal(owner,replacement_plan,row,month)

            def check_input_target(current):
                if (current and (current.id,current.version)) != (previous and (previous.id,previous.version)):
                    raise GoalError(UPDATED_ELSEWHERE)
                if not self.rows.find_one({**query,'incoming.until':{'$gt':now()}},{'_id':1}):
                    raise GoalError(UPDATED_ELSEWHERE)

            payload,new_target=self.goals.persist_target(candidate,source,check_target=check_input_target if input_key else None)
            goal=load_goal(payload)
        stamp=now()
        keep_research=not new_target and workspace.get('review_id')==goal.id and not input_key and self.can_reuse_research(row,goal)
        research={k:workspace[k] for k in ('research_id','coverage','phase','error','retry_after','run_id') if k in workspace} if keep_research else {}
        workspace={**({} if input_key else workspace),'session_id':session,'kind':'jd' if review.target_type=='specific_job' else 'exploration',
            'review_id':goal.id,'revision':goal.version,'research_id':None,'coverage':[],'phase':'research_pending','error':None,'retry_after':None,
            'updated_at':stamp,'run_id':workspace.get('run_id') if keep_run else str(ObjectId()),**research}
        workspace.pop('edit_draft',None)
        if task_times:workspace.update(task_times=task_times,task_times_key=f"{session}:{workspace['run_id']}")
        if direction_receipt:workspace['direction_receipt']=direction_receipt
        if not keep_run and not keep_research:workspace.pop('worker_until',None)
        update={'$set':{'goal_id':ObjectId(goal.id),'workspace':workspace,'selected_review':{'id':goal.id,'version':goal.version},'dependent_results_need_review':True},'$inc':{'version':1}}
        if new_target:
            update['$set']['discovery_cleanup']=discovery_cleanup(goal)
            if replacement_plan is not None:update['$set']['last_goal_month']=month
        if input_key:
            update['$unset']={'incoming':''}
            update['$push']={'workspace_inputs':{'$each':[{'key':input_key,'hash':digest}],'$slice':-100}}
        if chat_receipt:
            update.setdefault('$push',{})['chat_receipts']={'$each':[chat_receipt],'$slice':-100}
        if not self.rows.update_one(query,update).matched_count:raise GoalError(UPDATED_ELSEWHERE)
        inputs_changed()
        self.goals.discard_draft(owner,review.id,goal.id)
        if review.base_goal_id and review.base_goal_id!=goal.id:self.goals.discard_draft(owner,review.base_goal_id,goal.id)
        self.goals.clear_discoveries(owner)
        return self.row(owner)

    def check(self,owner,session,review_version=None):
        row=self.row(owner);workspace=row.get('workspace',{})
        if workspace.get('session_id')!=session:raise GoalError(NEWER_CONVERSATION)
        if review_version and workspace.get('revision')!=review_version:raise GoalError(UPDATED_ELSEWHERE)
        if row.get('incoming') and workspace.get('review_id'):
            self.current_for_workspace(owner,workspace)
        return row

    def phase(self,owner,session,expected_run,phase,**changes):
        values={'workspace.phase':phase,'workspace.updated_at':now(),**{'workspace.'+k:v for k,v in changes.items()}}
        previous=self.rows.find_one_and_update({'_id':owner,'workspace.session_id':session,'workspace.run_id':expected_run},
            {'$set':values},projection={'workspace.phase':1,'workspace.research_id':1})
        if previous is None:
            raise GoalError(UPDATED_ELSEWHERE)
        workspace=previous['workspace']
        if phase in ('ready','research_failed') and (
                phase!=workspace.get('phase') or 'research_id' in changes and changes['research_id']!=workspace.get('research_id')):
            inputs_changed()

    def retry_phase(self,owner,workspace,*,rotate=False):
        query={'_id':owner,'workspace.session_id':workspace['session_id'],'workspace.run_id':workspace['run_id'],
            'workspace.phase':workspace['phase'],'workspace.updated_at':workspace.get('updated_at')}
        values={'workspace.phase':'research_pending','workspace.updated_at':now(),'workspace.error':None,
            'workspace.error_code':None,'workspace.retry_after':None,'workspace.refining_response':False}
        if rotate:values['workspace.run_id']=str(ObjectId())
        self.rows.update_one(query,{'$set':values})

    def touch(self,owner,session):
        row=self.check(owner,session);w=row['workspace']
        thread_id=research_thread_id(owner,session,w['run_id'])
        for collection in ('career_checkpoints','career_checkpoint_writes'):
            self.goals.db[collection].update_many({'thread_id':thread_id},{'$set':{'created_at':now()}})

    def edit_draft(self,owner,session,version,draft):
        query={'_id':owner,'workspace.session_id':session,'workspace.revision':version}
        change={'$set':{'workspace.edit_draft':draft}} if draft else {'$unset':{'workspace.edit_draft':''}}
        if not self.rows.update_one(query,change).matched_count:
            raise GoalError(UPDATED_ELSEWHERE)

    def chat_replay(self,owner,key,digest,session):
        row=self.row(owner)
        for receipt in row.get('chat_receipts',[]):
            if receipt['key']==key:
                if receipt['hash']!=digest:raise GoalError(SAVE_FAILED)
                if row.get('workspace',{}).get('session_id')!=session:raise GoalError(NEWER_CONVERSATION)
                return True
        goal=self.goals.goals.find_one({'_id':row.get('goal_id'),'user_id':owner},{'receipts':1}) if row.get('goal_id') else None
        for receipt in (goal or {}).get('receipts',[]):
            if receipt['key']==key and 'chat_hash' in receipt:
                if receipt['chat_hash']!=digest:raise GoalError(SAVE_FAILED)
                if row.get('workspace',{}).get('session_id')!=session:raise GoalError(NEWER_CONVERSATION)
                return True
        return False

    def begin_exploration(self,owner,draft,plan):
        self.ensure(owner)
        query={'_id':owner}
        if plan=='free':query['goal_id']=None
        changed=self.rows.update_one(query,{'$set':{'workspace':{'session_id':draft.id,'kind':'exploration',
            'exploration_id':draft.id,'revision':draft.version,'phase':'exploring','run_id':draft.id}}})
        if not changed.matched_count:self.goals.check_replacement(owner,plan)

    def adopt_goal(self,owner,goal_id,review):
        self.rows.update_one({'_id':owner,'workspace':{'$exists':False}},{'$set':{'workspace':{
            'session_id':str(goal_id),'kind':'jd' if review.target_type=='specific_job' else 'exploration','review_id':review.id,
            'revision':review.version,'run_id':str(ObjectId()),'phase':'research_pending'}}})

    def research_version(self,research_id):
        row=self.goals.db.interview_research.find_one({'_id':ObjectId(research_id)},{'version':1})
        return row['version'] if row else None

    def renew_input(self,owner,key):
        self.rows.update_one({'_id':owner,'incoming.key':key},{'$set':{'incoming.until':now()+timedelta(seconds=INPUT_LEASE_SECONDS)}})

    def release_input(self,owner,key):
        self.rows.update_one({'_id':owner,'incoming.key':key},{'$unset':{'incoming':''}})

    def record_chat_receipt(self,owner,session_id,receipt):
        self.rows.update_one({'_id':owner,'workspace.session_id':session_id},
            {'$push':{'chat_receipts':{'$each':[receipt],'$slice':-100}}})
