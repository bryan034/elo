"""Synthetic scenario shared by the validator and flow tests. Wednesday 2030-01-09, 08:00 Singapore.

The user studies 2 hours a day, carries at most 150 minutes over, and resets on Tuesday, so Free and Premium
windows both run Wednesday to Tuesday. The interview focus is off. Saturday 12 and Monday 14 January are blocked out.
BLOCKS keeps the retired `kind` field: the Sunday backup block is dropped on read. Breaks are off here.
`settings()` blacks out the 09:00–23:00 extra time around its blocks, so the scenario plans in study blocks only;
pass `extra_time=True` to leave that time open. `closing_plan()` is the Assessment plan whose derived gap is `gap()`.
"""
import copy
from datetime import datetime, timezone
from elo_shared.runtime import MemoryStore
from app.planning.capacity import EXTRA_TIME, merge, subtract, to_clock, to_minute

NOW=datetime(2030,1,9,0,0,tzinfo=timezone.utc)
OWNER='11111111-1111-4111-8111-111111111111'
BLOCKS=[{'day':0,'start_time':'19:00','duration_minutes':120,'kind':'preferred'},
    {'day':2,'start_time':'19:00','duration_minutes':90,'kind':'preferred'},
    {'day':5,'start_time':'10:00','duration_minutes':120,'kind':'preferred'},
    {'day':5,'start_time':'11:00','duration_minutes':120,'kind':'preferred'},
    {'day':6,'start_time':'09:00','duration_minutes':120,'kind':'backup'}]
def extra_time_blackouts(blocks,use_backup=False):
    """Weekly blackouts covering the extra-time window outside these study blocks. Retired backup blocks leave no gap unless switched on."""
    gaps={}
    for day in range(7):
        spans=merge([(to_minute(b['start_time']),to_minute(b['start_time'])+b['duration_minutes']) for b in blocks
            if b['day']==day and (use_backup or b.get('kind','preferred')!='backup')])
        for low,high in subtract([EXTRA_TIME],spans):gaps.setdefault((low,high),[]).append(day)
    return [{'frequency':'weekly','start_date':'2029-01-01','weekdays':days,'start_time':to_clock(low),'end_time':to_clock(high)}
        for (low,high),days in sorted(gaps.items())]
DAYTIME=[{'day':day,'start_time':'09:00','duration_minutes':480} for day in range(7)]
def settings(extra_time=False,**changes):
    config={'start_date':'2030-01-09','target_date':'2030-01-27','time_zone':'Asia/Singapore','weekly_minutes':840,'max_carry_minutes':150,'interview_focus_days':0,'plan_day':1,'blocks':BLOCKS,
        'blackouts':[{'frequency':'once','start_date':'2030-01-12'},{'frequency':'once','start_date':'2030-01-14'}],'preferred_session_minutes':60,'break_minutes_per_hour':0,'learning_focus':['portfolio_work'],**changes}
    if not extra_time:config['blackouts']=[*config['blackouts'],*extra_time_blackouts(config['blocks'],config.get('use_backup',False))]
    return config
def outcome(ref,status,shortfall=False):
    component={'dimension':'capability','status':'confirmed_shortfall' if shortfall else 'uncertain' if status!='supported' else 'supported','explanation':'Synthetic.','evidence_refs':[]}
    return {'ref':ref,'kind':'job_skill','name':ref.split(':')[1].title(),'match_status':status,'components':[component],'recommendation':None,'mapping_method':'canonical','mapping_reason':'Synthetic.'}
def assessment(input_hash='hash1'):
    return {'skill_profile':{'status':'evaluated','rubric_version':'synthetic','skills':[]},'id':'assessment1','input_hash':input_hash,'role':'Developer','target_type':'specific_job','research_coverage':'no_findings',
        'job_skill_gaps':[outcome('job:python','confirmed_shortfall',True),outcome('job:sql','uncertain'),outcome('job:git','supported')],
        'interview_prep_gaps':[],'constraints':[{'ref':'condition:visa','name':'Work authorisation','match_status':'uncertain','components':[]}],
        'groups':[],'priorities':['job:python'],'evidence':{'cv:a':{'kind':'skill','name':'Git','text':'Declared project use.','attribution':'personal'},
            'cv:b':{'kind':'project','name':'Synthetic API','text':'Built an API.'}}}
def gap(id='python',**changes):
    return {'id':id,'name':'Python','requirement_ref':'job:python','source':'stated','inference_reason':None,'status':'confirmed_gap','priority':1,
        'plan_impact':'material','resolution':None,'confirmation_question':None,'rationale':'Required by the role and stated as a limitation.',**changes}
def closing_plan(ref='job:python',name='Python',**changes):
    """Assessment's plan for one gap. Its derived gap equals `gap()` for the default Python plan."""
    return {'ref':ref,'kind':'job_skill','name':name,'canonical_skill_id':None,'priority':1,
        'baseline':{'level':3.0,'summary':'Writes small scripts.'},'target':{'level':6.0,'summary':'Required by the role and stated as a limitation.'},
        'steps':[{'id':'s1','title':'Build a tested API endpoint','done_when':'One endpoint has a passing test.','diagnostic':False,'level_after':None,'proves_example':None,
            'tasks':[{'id':'t1','title':'Write one tested endpoint','detail':None,'est_minutes':60}]}],'input_hash':'hash1',**changes}
def roadmap_assessment(plans,result):
    return {'status':'ready','stage':None,'error':None,'assessment':{'id':'roadmap-assessment-1','evaluation_id':result['id'],'evaluation_input_hash':result['input_hash'],
        'input_hash':'plans1','created_at':'2030-01-09T00:00:00+00:00','status':'complete','plans':copy.deepcopy(plans)}}
def milestone(key='m1',**changes):
    return {'key':key,'title':'Build a Python API','gap_ids':['python'],'prerequisite_keys':[],'estimated_minutes':240,'projected_start':'2030-01-09',
        'projected_end':'2030-01-20','demonstrable_outcome':'A small API running locally that you can walk through.',**changes}
def assignment(key='a1',**changes):
    return {'key':key,'milestone_key':'m1','gap_id':None,'kind':'study','date':'2030-01-09','start_time':'19:00','duration_minutes':60,
        'title':'Write one tested endpoint','task':'Write one tested Python endpoint.','completion_criterion':'The endpoint test passes.',**changes}
def draft(**changes):
    return {'summary':'Build Python depth first.','gaps':[gap()],'milestones':[milestone()],'assignments':[assignment()],
        'deadline_outcome':{'summary':'You can show a working API by the target date.','achievable_by_target':['A working API'],'fits_in_runway':True},
        'beyond_deadline':[],'exclusions':[],**changes}

class FakeCollection:
    """The small part of a MongoDB collection the saved-settings cleanup uses, over a plain dict."""
    def __init__(self,documents):self.documents=documents
    @staticmethod
    def value(document,path):
        for part in path.split('.'):
            if not isinstance(document,dict) or part not in document:return None,False
            document=document[part]
        return document,True
    def find(self,query,projection):
        for key,document in list(self.documents.items()):
            if any(self.value(document,field)[1] for clause in query['$or'] for field in clause):
                yield {'_id':key,**copy.deepcopy(document)}
    def update_one(self,query,update):
        document=self.documents[query['_id']]
        for path,value in update.get('$set',{}).items():
            parent,_=self.value(document,path.rsplit('.',1)[0]);parent[path.rsplit('.',1)[1]]=value
        for path in update['$unset']:
            parent,_=self.value(document,path.rsplit('.',1)[0]);parent.pop(path.rsplit('.',1)[1])
class CleanableStore(MemoryStore):
    """A memory store that exposes collections, so the startup cleanup runs against it."""
    def __init__(self):
        super().__init__()
        self.rows=FakeCollection(self.data);self.results_collection=FakeCollection(self.results)
