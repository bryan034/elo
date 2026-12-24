"""Configure, generate, review and plan week by week through the HTTP API, with scripted model output."""
import copy
import time
from datetime import date, datetime, timedelta, timezone
from uuid import NAMESPACE_URL, uuid4, uuid5
from zoneinfo import ZoneInfo
import pytest
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore, Problem
from planner_fixtures import NOW, OWNER, CleanableStore, assessment, assignment, closing_plan, draft, gap, milestone, roadmap_assessment, settings
from app.main import create_app
from app.planning.outlines import ROADMAP_ASSESSMENT
from app.planning.preferences import learner_preferences
from app.planning.week_agent import WEEK_TOKEN_SPEND
from app.planning.state import learning_view
from app.schemas.roadmap import ChatTurn, LearningPlan, OutlineDraft, PlannedRoadmap, PlannerConfig
from app.schemas.weeks import TaskBrief, TaskDesignBatch, WeekDraft, WeekTask

H={'Authorization':'Bearer synthetic'}
PREFIX='/api/v1/roadmaps/planner'
class Sources:
    def __init__(self,account_type='premium'):
        self.owner=OWNER;self.hash='hash1';self.ready=True;self.skill_evidence={};self.result=self.evaluated();self.writes=[];self.reads=[];self.periods=[];self.account_type=account_type
        self.cv_id='cv1';self.goal_id='goal1';self.goal_revision=1;self.planning_hash='plan1';self.skill_levels=[];self.plans=[closing_plan()];self.plan_replies=[];self.plan_requests=[];self.week_tokens=None;self.spends=[];self.spend_starts=[];self.spend_conflict=False;self.lose_spend_response=False
        self.premium_acc_access=None;self.clock=lambda:NOW
    def evaluated(self,*hash):
        result=assessment(*hash);result['evidence']={**result['evidence'],**self.skill_evidence}
        return result
    def closing(self):
        """The next scripted reply about the closing plans, else the current plans ready for the current Evaluation."""
        return self.plan_replies.pop(0) if self.plan_replies else roadmap_assessment(self.plans,self.result)
    async def account(self,token):
        account={'id':self.owner,'token':token,'profile':{'version':1,'weekly_hours':6,'application_date':None,'availability_periods':self.periods}}
        if self.account_type is not None:account['account_type']=self.account_type
        if self.week_tokens is not None:account['week_tokens']=self.week_tokens
        if self.premium_acc_access is not None:account['premium_acc_access']=self.premium_acc_access
        return account
    async def read(self,service,path,token,params=None):
        self.reads.append(path)
        if path==ROADMAP_ASSESSMENT:return self.closing()
        if path.endswith('/context'):
            return {'ready':self.ready,'issues':[] if self.ready else [{'source':'cv','message':'Select a CV.','href':'/cv'}],'input_hash':self.hash,'planning_hash':self.planning_hash,'inputs':{'goal_id':self.goal_id,'goal_target_revision':self.goal_revision,'cv_id':self.cv_id,'evidence_hash':self.hash},'skill_levels':self.skill_levels,'research_coverage':'no_findings','goal':{'_id':self.goal_id,'role':'Developer','target_type':'specific_job','job_dates':[],'skills':[{'item_id':'python','name':'Python'},{'item_id':'sql','name':'SQL'}]},'cv':{'id':self.cv_id,'name':'synthetic.docx'},'evidence':self.evaluated()['evidence'],'evaluation':{'freshness':'current'}}
        if path.endswith('/operation'):return {'operation':{'status':'succeeded'},'result':self.result,'retry_request':None}
        return {'version':0,'ready':self.ready,'result':self.result,'stale':False,'evaluation':{'freshness':'current'},'operation':None}
    async def write(self,service,path,token,body):
        self.writes.append(path)
        if path==WEEK_TOKEN_SPEND:
            key=body['key']
            today=self.clock().astimezone(ZoneInfo('Asia/Singapore')).date()
            if key not in self.spends:
                if self.spend_conflict or not self.week_tokens:raise Problem('There are no more weeks to add to this roadmap.',409)
                self.spends.append(key);self.week_tokens-=1
                prior=date.fromisoformat(self.premium_acc_access) if self.premium_acc_access else today
                self.spend_starts.append(body.get('starts_on'))
                start=date.fromisoformat(body['starts_on']) if body.get('starts_on') else today
                self.premium_acc_access=(max(prior,today,start)+timedelta(days=7)).isoformat()
                if self.lose_spend_response:
                    self.lose_spend_response=False
                    raise Problem('Profile is unavailable.',503)
            return {'spent':True,'week_tokens':self.week_tokens,'premium_acc_access':self.premium_acc_access or today.isoformat()}
        if path==ROADMAP_ASSESSMENT:
            self.plan_requests.append(body);return self.closing()
        self.result=self.evaluated(self.hash);return {'version':1}
def brief_items(found,row,context,started):
    """Items filling one week: every step of a plan the first week it appears, then that plan's last step continued."""
    plans=[p for p in context['closing_plans'] if any(g['requirement_ref']==p['ref'] and g['id'] in found['gap_ids'] for g in context['gaps'])]
    if not row['usable_minutes'] or not plans:return []
    chosen=[]
    for plan in plans:
        if plan['ref'] in started:chosen.append((plan,plan['steps'][-1],[]))
        else:chosen.extend((plan,step,[t['id'] for t in step['tasks']]) for step in plan['steps'])
        started.add(plan['ref'])
    total=row['usable_minutes']
    return [{'id':f'i{n+1}','title':step['title'],'plan_ref':plan['ref'],'step_id':step['id'],'task_ids':tasks,
        'minutes':total//len(chosen)+(n<total%len(chosen)),'done_when':step['done_when'],'deliverable':'Finish '+str(len(tasks) or 1)+' tested API tasks','quantity':len(tasks) or 1} for n,(plan,step,tasks) in enumerate(chosen)]
def objectives(item,context):
    """A weekly brief for each week a milestone covers, sharing out its estimate, with items filling the week's usable time."""
    left={m['key']:m['estimated_minutes'] for m in item['milestones']};weeks=[];started=set()
    for row in context['weekly_capacity']:
        first=row['week_start'];last=(datetime.fromisoformat(first)+timedelta(days=6)).date().isoformat()
        found=next((m for m in item['milestones'] if m['projected_start']<=last and m['projected_end']>=first),None)
        if not found:found=item['milestones'][-1] if item['milestones'] else None
        if not found:continue
        covered=found['projected_start']<=last and found['projected_end']>=first
        minutes=min(row['usable_minutes'],left[found['key']]) if covered else 0;left[found['key']]-=minutes
        weeks.append({'week_start':first,'objective':'Advance '+found['title'],'expected_outcome':found['demonstrable_outcome'][:400],
            'estimated_minutes':minutes,'milestone_key':found['key'],'gap_ids':found['gap_ids'][:8],'items':brief_items(found,row,context,started)})
    return weeks
def week_draft(tasks=(),**changes):
    """A week written by the model: tasks without times. Fixture assignments are accepted and their dates ignored.

    A task without a brief_item_id is given one of the week's brief items by `Scripted`; set it to None to leave the task outside the brief.
    """
    return {'summary':'This week builds on what you finished.','tasks':[{'key':t['key'],'milestone_key':t['milestone_key'],'title':t['title'],'label':t.get('label') or 'Synthetic project',
        'description':t.get('description') or '1. Implement the endpoint using the project conventions.\n2. Run its tests and fix failures.\n3. Save the passing result.',
        'instructions':t.get('task') or t['instructions'],'completion_outcome':t.get('completion_criterion') or t['completion_outcome'],
        'duration_minutes':t['duration_minutes'],'kind':t.get('kind','study'),'gap_id':t.get('gap_id'),'materials':t.get('materials',[]),
        'skill_gains':t.get('skill_gains',[] if t.get('kind')=='diagnostic' else [{'skill':'Python','points':0.1}]),
        **({'brief_item_id':t['brief_item_id']} if 'brief_item_id' in t else {}),**({'checkpoint_key':t['checkpoint_key']} if 'checkpoint_key' in t else {}),**({'prerequisites':t['prerequisites']} if 'prerequisites' in t else {})} for t in tasks],'carryover':[],'objective_changes':[],**changes}
class DetailedWeek(WeekDraft):
    tasks:list[WeekTask]

def weekly_briefs(item):
    return {**item,'tasks':[{k:v for k,v in t.items() if k in TaskBrief.model_fields} for t in item['tasks']]}

def task_designs(tasks,context):
    designs=[]
    for brief in context['tasks']:
        t=tasks[brief['key']]
        designs.append({'key':t['key'],'description':t['description'],'completion_outcome':t['completion_outcome'],
            'steps':t.get('steps') or [{'text':t['instructions'],'minutes':t['duration_minutes']}],
            'outcome':t.get('outcome') or t['completion_outcome'],'materials':t.get('materials',[]),'check_questions':t.get('check_questions',[])})
    return {'tasks':designs}

class Scripted:
    """Returns each supplied outline once; a callable outline is called with the model context. A fixture draft's assignments become the tasks of its first week unless `weeks` scripts them."""
    configured=True
    def __init__(self,plans=(),chats=(),weeks=()):
        self.plans=list(plans);self.chats=list(chats);self.weeks=list(weeks);self.contexts=[];self.schemas=[];self.instructions=[];self.first_week=[];self.assignments={}
    async def generate(self,schema,instructions,context):
        self.contexts.append(copy.deepcopy(context));self.schemas.append(schema.__name__);self.instructions.append(instructions)
        if schema is ChatTurn:return ChatTurn.model_validate(self.chats.pop(0))
        if schema is OutlineDraft:
            item=self.plans.pop(0)
            if isinstance(item,Exception):raise item
            item=copy.deepcopy(item(context) if callable(item) else item);self.first_week=item.pop('assignments',[]);item.pop('gaps',None)
            item.setdefault('weeks',objectives(item,context))
            return OutlineDraft.model_validate(item)
        if schema is TaskDesignBatch:
            return schema.model_validate(task_designs(self.assignments,context))
        assert schema is WeekDraft
        item=self.weeks.pop(0) if self.weeks else week_draft(self.first_week)
        if isinstance(item,Exception):raise item
        item=copy.deepcopy(item(context) if callable(item) else item)
        items=(context['brief'] or {}).get('items') or []
        for number,task in enumerate(t for t in item.get('tasks',[]) if 'brief_item_id' not in t):
            if items:task['brief_item_id']=items[number%len(items)]['id']
        self.assignments.update({t['key']:t for t in item['tasks']})
        return WeekDraft.model_validate(weekly_briefs(item))
    def sent(self,schema):
        return [context for name,context in zip(self.schemas,self.contexts) if name==schema]
class Clock:
    def __init__(self,now=NOW):self.now=now
    def __call__(self):return self.now
def client_for(model,sources=None,clock=None):
    sources=sources or Sources()
    if clock:sources.clock=clock
    return TestClient(create_app(MemoryStore(),sources,model,clock=sources.clock))
def read(client):
    response=client.get('/api/v1/roadmaps/workspace',headers=H);assert response.status_code==200,response.text
    return response.json()
def finish(client):
    for _ in range(300):
        state=read(client)
        if (state['operation'] or {}).get('status') in ('succeeded','failed'):return state
        time.sleep(.01)
    raise AssertionError('operation did not finish')
def request(client,path,state,**body):
    return client.post(PREFIX+path,headers=H,json={'expected_version':state['version'],'mutation_id':str(uuid4()),**body})
def post(client,path,state,**body):
    response=request(client,path,state,**body)
    assert response.status_code==200,response.text
    return response.json()
def configure(client,state=None,**changes):
    return post(client,'/config',state or read(client),config=settings(**{'break_minutes_per_hour':10,**changes}))
def generate(client,state,allow_partial=False):
    """Generate an outline. A first roadmap is accepted with it and its first week is planned by the next reads."""
    response=request(client,'/outlines/generate',state,allow_partial_assessment=allow_partial)
    assert response.status_code==202,response.text
    time.sleep(.01)
    return finish(client)
def plan_week(client,state,week_start,**body):
    response=request(client,'/weeks/generate',state,week_start=week_start,**body)
    assert response.status_code==202,response.text
    time.sleep(.01)
    return finish(client)
def accept_outline(client,state):
    """Accept the outline preview and wait for its first week. A first roadmap is accepted by its generation, so its state is returned as it is."""
    if state['planner']['outline_candidate'] is None and state['planner']['active'] is not None:return state
    post(client,'/outlines/'+state['planner']['outline_candidate']['id']+'/accept',state)
    return finish(client)
def published_week(state,week_start=None):
    """A planned week as the preview used to read: its record with the tasks it published."""
    planner=state['planner'];tasks={t['id']:t for t in planner['active']['editable_tasks']}
    block=max((b for b in planner['week_blocks'] if week_start in (None,b['week_start'])),key=lambda b:b['week_start'])
    return {**block,'tasks':[tasks[i] for i in block['task_ids'] if i in tasks]}
def accept_week(client,state):
    """A week is published as soon as it is planned, so its state is returned as it is."""
    if state['planner']['week_candidate'] is None:return state
    return post(client,'/weeks/'+state['planner']['week_candidate']['id']+'/accept',state)
def chat(client,state,message,**extra):
    body={'expected_version':state['version'],'mutation_id':str(uuid4()),'message':message,'allow_partial_assessment':False,**extra}
    response=client.post('/api/v1/roadmaps/messages',headers=H,json=body);assert response.status_code==202,response.text
    return finish(client)
def accepted(client,**changes):
    state=generate(client,configure(client,**changes));assert state['operation']['status']=='succeeded',state['operation']
    return accept_outline(client,state)

RESET_DAY=NOW+timedelta(days=6)
def task(key,title,minutes=60,**changes):
    return assignment(key,title=title,task=title+'.',duration_minutes=minutes,**changes)
def parts(key,title,minutes,size=60,**changes):
    """One piece of work too large for a slot, written as tasks titled by part, each later part needing the one before."""
    count=-(-minutes//size);lengths=[minutes//count+(1 if index<minutes%count else 0) for index in range(count)]
    return [task(f'{key}{index}',f'{title} (Part {index} of {count})',length,**({'prerequisites':[f'{key}{index-1}']} if index>1 else {}),**changes) for index,length in enumerate(lengths,1)]
def long_draft(**changes):
    """A milestone that runs to the target date, so all three weeks have an objective."""
    return draft(milestones=[milestone(estimated_minutes=540,projected_end='2030-01-27')],**changes)
def schedule_of(state,key):
    found=next(t for t in state['planner']['active']['editable_tasks'] if t.get('generated_key')==key)
    return [(s['date'],s['start_time'],s['duration_minutes']) for s in found['schedule']]
def next_window(client,clock,now=RESET_DAY,week_start='2030-01-14'):
    """Move to the reset day and plan the next window. On Premium the first read that day starts the week agent itself; a Free account asks for it."""
    clock.now=now
    state=read(client)
    if (state['operation'] or {}).get('status') in ('succeeded','failed'):return plan_week(client,state,week_start)
    return finish(client)
def carry_all(action='carry',**extra):
    return lambda context:[{'task_id':t['task_id'],'action':action,'reason':'Still the next step.',**extra} for t in context['progress']['unfinished']]

def test_a_first_generation_activates_the_outline_and_the_week_agent_publishes_its_first_week():
    model=Scripted([long_draft()])
    with client_for(model) as client:
        state=generate(client,configure(client))
        assert state['operation']['status']=='succeeded',state['operation']
        planner=state['planner'];active=planner['active']
        assert model.schemas==['OutlineDraft','WeekDraft','TaskDesignBatch'] and planner['outline_candidate'] is None and planner['week_candidate'] is None
        assert planner['outline_active']['status']=='accepted' and planner['first_week']['outline_id']==planner['outline_active']['id']
        assert active['closing_plans']==[closing_plan()] and active['roadmap_assessment_id']=='roadmap-assessment-1' and active['gaps']==[gap()]
        assert [(w['week_start'],w['status'],w['tasks_total'],w['planned_minutes']) for w in planner['weeks']]==[('2030-01-07','planned',1,60),('2030-01-14','projected',0,0),('2030-01-21','projected',0,0)]
        assert all(w['objective'] and w['expected_outcome'] and w['milestone_key']=='m1' and w['items'] for w in planner['weeks'])
        week=planner['week_blocks'][0]
        assert (week['week_start'],week['target']['weekly_minutes'],week['target']['target_minutes'])==('2030-01-07',840,80)
        assert (week['target']['budget_minutes'],week['target']['shortfall_minutes'])==(840,760)
        assert [r['code'] for r in week['target']['reasons']]==['remaining_scope']
        task=active['editable_tasks'][0]
        assert (task['title'],task['schedule'])==('Write one tested endpoint',[{'date':'2030-01-09','start_time':'19:00','duration_minutes':60}])
        assert (task['brief_item_id'],task['plan_ref'],task['step_id'],task['source_assignment']['gap_id'],task['requirement_refs'])==('i1','job:python','s1','python',['job:python'])
        assert [a['title'] for a in active['assignments']]==['Write one tested endpoint'] and active['pace_baseline_id']==active['id']
        assert active.keys()<={field.alias or name for name,field in PlannedRoadmap.model_fields.items()}|{'editable_tasks'}
        assert (planner['week_planning']['action'],planner['week_planning']['available'],planner['week_planning']['reason'])==('plan_next',True,'early')


def test_regenerating_activates_the_new_roadmap_without_a_review_step():
    model=Scripted([long_draft(),long_draft()])
    with client_for(model) as client:
        before=accepted(client)
        state=generate(client,read(client))
        planner=state['planner']
        assert planner['outline_candidate'] is None and planner['week_candidate'] is None
        assert planner['outline_active']['id']!=before['planner']['outline_active']['id'] and planner['outline_active']['status']=='accepted'
        assert planner['active']['id']!=before['planner']['active']['id'] and planner['first_week']['outline_id']==planner['outline_active']['id']

def test_a_next_week_and_a_week_revision_are_published_without_a_review():
    clock=Clock()
    future=lambda ctx:week_draft([*parts('new','Add validation',220)],carryover=[{'task_id':ctx['progress']['unfinished'][0]['task_id'],'action':'carry','reason':'Continue.'}])
    revision=week_draft([*parts('revised','Write request validation',220)])
    model=Scripted([long_draft()],weeks=[week_draft([assignment()]),future,revision])
    with client_for(model,clock=clock) as client:
        accepted(client)
        state=next_window(client,clock)
        planner=state['planner']
        assert state['operation']['status']=='succeeded' and planner['week_candidate'] is None and planner['preview_sessions']==[]
        assert [(b['week_start'],b['status']) for b in planner['week_blocks']]==[('2030-01-07','accepted'),('2030-01-14','accepted')]
        assert {t['generated_key'] for t in published_week(state)['tasks']}>={'new1','new2'}
        state=plan_week(client,state,'2030-01-14',revision=True)
        planner=state['planner']
        assert state['operation']['status']=='succeeded' and planner['week_candidate'] is None
        assert [(b['week_start'],b['status'],b['revision']) for b in planner['week_blocks']]==[('2030-01-07','accepted',1),('2030-01-14','accepted',2)]
        keys={t['generated_key'] for t in planner['active']['editable_tasks'] if not t.get('removed')}
        assert {'revised1','revised2'}<=keys and not {'new1','new2'}&keys


SPREAD=[{'day':2,'start_time':'19:00','duration_minutes':70},{'day':1,'start_time':'19:00','duration_minutes':70}]
def plan_day_preview(client,clock,model):
    """Wednesday's task was missed and Tuesday evening's is still ahead when the next window is previewed on Tuesday morning, its reset day."""
    state=accepted(client,blocks=SPREAD,blackouts=[])
    state=next_window(client,clock)
    assert state['operation']['status']=='succeeded',state['operation']
    return state
def spread_model():
    week_one=week_draft([task('a1','First'),task('a2','Second')])
    return Scripted([draft(milestones=[milestone(projected_end='2030-01-22')])],weeks=[week_one,lambda context:week_draft([task('b1','Add a second endpoint')],carryover=carry_all()(context))])


def later_weeks():
    second=lambda context:week_draft([task('b1','Add a second endpoint'),task('b2','Validate request bodies'),task('b3','Return clear errors'),task('b4','Tidy the README',30)],carryover=carry_all()(context))
    third=lambda context:week_draft([task('r1','Write a health check'),task('r2','Add request logging'),task('r3','Document the endpoints')],carryover=carry_all('defer')(context))
    return [week_draft([assignment()]),second,third]


def restarted(store,model=None,sources=None):
    return TestClient(create_app(store,sources or Sources(),model or Scripted(),clock=lambda:NOW))


def test_missing_goal_or_cv_blocks_generation():
    sources=Sources();sources.ready=False;model=Scripted()
    with client_for(model,sources) as client:
        state=configure(client)
        response=client.post('/api/v1/roadmaps/planner/outlines/generate',headers=H,json={'expected_version':state['version'],'mutation_id':str(uuid4())})
        assert response.status_code==409 and response.json()['code']=='inputs_missing' and model.contexts==[]


def test_missing_assessment_requires_explicit_evaluation_before_planning():
    sources=Sources();sources.result=None;model=Scripted([draft()])
    with client_for(model,sources) as client:
        configured=configure(client)
        response=request(client,'/outlines/generate',configured)
        assert response.status_code==409 and response.json()['code']=='assessment_required'
        state=read(client)
        assert sources.writes==[] and state['planner']['outline_candidate'] is None
        assert state['operation'] is None and state['version']==configured['version']
        assert model.contexts==[]

def test_session_completion_and_recorded_outcomes_stay_separate_from_proficiency():
    sources=Sources();model=Scripted([draft()])
    with client_for(model,sources) as client:
        state=accepted(client);plan=state['planner']['active'];session=plan['assignments'][0]
        state=post(client,'/assignments/status',state,assignment_id=session['id'],status='completed')
        milestone_view=state['planner']['active_review']['milestones']['m1']
        assert milestone_view['sessions_completed']==1 and state['planner']['active']['milestones'][0]['outcome']['demonstrated'] is False
        response=client.post('/api/v1/roadmaps/planner/milestones/outcome',headers=H,json={'expected_version':state['version'],'mutation_id':str(uuid4()),'milestone_id':'m1','demonstrated':True})
        assert response.status_code==422
        state=post(client,'/milestones/outcome',state,milestone_id='m1',demonstrated=True,note='Showed the API to a mentor.')
        outcome=state['planner']['active']['milestones'][0]['outcome']
        assert outcome['demonstrated'] and outcome['source']=='self_reported'
        assert state['assessment']['job_skill_gaps'][0]['match_status']=='confirmed_shortfall'
        assert sources.writes==[ROADMAP_ASSESSMENT]
        state=post(client,'/assignments/status',state,assignment_id=session['id'],status='scheduled')
        reopened=state['planner']['active']['assignments'][0]
        assert reopened['status']=='scheduled' and reopened['completed_at'] is None and reopened['history'][0]['to']=='completed'


def test_chat_collects_settings_without_generating_a_plan():
    patch={'target_date':'2030-01-27','interview_date_unsure':True,'interview_focus_days':7,'weekly_minutes':300,'blocks':settings()['blocks'],
        'blackouts':[{'frequency':'once','start_date':'2030-01-12'}],'learning_focus':['portfolio_work']}
    model=Scripted(chats=[{'reply':'Saved those.','settings':patch}])
    with client_for(model) as client:
        state=chat(client,read(client),'Study until 27 Jan, five hours a week.')
        assert state['operation']['status']=='succeeded',state['operation']
        planner=state['planner']
        assert planner['config']['weekly_minutes']==300 and planner['config']['start_date']=='2030-01-09'
        assert planner['runway']['can_generate'] and planner['outline_candidate'] is None
        assert state['messages'][-1]['content']=='Saved those.\n\nThat’s everything the planner needs. Review it, then press Generate.'
        assert len(model.contexts)==1 and model.contexts[0]['settings']['weekly_minutes'] is None
        assert model.contexts[0]['planner_gaps']==['target_date','interview_date','interview_focus_days','weekly_minutes','blocks','learning_focus','blackouts']


def test_writes_are_rejected_for_stale_versions_and_other_operations():
    with client_for(Scripted()) as client:
        state=configure(client)
        response=client.post('/api/v1/roadmaps/planner/config',headers=H,json={'expected_version':state['version']-1,'mutation_id':str(uuid4()),'config':settings()})
        assert response.status_code==409
        response=client.post('/api/v1/roadmaps/planner/config',headers=H,json={'expected_version':state['version'],'mutation_id':str(uuid4()),'config':{**settings(),'time_zone':'Mars/Olympus'}})
        assert response.status_code==422


def test_owner_isolation_for_settings_and_plans():
    sources=Sources();model=Scripted([draft()])
    with client_for(model,sources) as client:
        accepted(client)
        sources.owner='22222222-2222-4222-8222-222222222222'
        other=read(client)
        assert other['planner']['active'] is None and other['planner']['config_saved'] is False
        assert other['version']==0


def learning_plan():
    def session(key,**changes):return {**assignment(key,**changes),'id':key,'status':changes.get('status','scheduled')}
    return {'id':'plan1','config':settings(),'gaps':[gap('sql',name='SQL',priority=2),gap('python'),gap('rust',name='Rust',status='unknown',priority=3)],
        'milestones':[{**milestone(gap_ids=['python','sql']),'id':'m1'}],
        'assignments':[session('a1',status='completed'),session('a2',gap_id='sql',date='2030-01-14',task='Write a join.'),session('a3',gap_id='python',date='2030-01-15',task='Add a route.')]}


def allowance(client):
    return client.get('/api/v1/roadmaps/learning',headers=H).json()['week_allowance']


def free_extra_week(sources,later_drafts=1):
    clock=Clock(datetime(2029,12,31,15,59,59,tzinfo=timezone.utc))
    extra=lambda context:week_draft([task('t1','Write a health check'),task('t2','Add request logging'),task('t3','Document the endpoints')],carryover=carry_all('defer')(context))
    model=Scripted([long_draft()],weeks=later_weeks()+[extra]*later_drafts)
    client=client_for(model,sources=sources,clock=clock)
    return client,clock

def before_third_week(client,clock,**config):
    accepted(client,**config);accept_week(client,next_window(client,clock));clock.now=RESET_DAY+timedelta(days=7)
    return read(client)


def test_a_spent_week_token_extends_access_and_discard_preserves_it(legacy_previews):
    sources=Sources('free')
    client,clock=free_extra_week(sources,later_drafts=4)
    with client:
        before_third_week(client,clock,target_date='2030-02-03')
        sources.week_tokens=1
        assert allowance(client)['needs_token'] and allowance(client)['week_tokens']==1 and read(client)['planner']['week_tokens']==1
        unconfirmed=request(client,'/weeks/generate',read(client),week_start='2030-01-21')
        assert unconfirmed.status_code==409 and unconfirmed.json()['code']=='week_token_confirmation_required'
        assert sources.spends==[] and sources.week_tokens==1 and WEEK_TOKEN_SPEND not in sources.writes
        bought=plan_week(client,read(client),'2030-01-21',confirm_token=True)
        assert bought['operation']['status']=='succeeded',bought['operation']
        assert sources.spends==['roadmap-week:'+bought['planner']['week_candidate']['id']] and sources.week_tokens==0
        left=allowance(client);assert left['premium_acc_access']=='2030-01-30' and left['week_tokens']==0
        assert bought['planner']['week_candidate']['end_exclusive']=='2030-01-30'
        assert sources.spend_starts==['2030-01-23']
        discarded=post(client,f"/weeks/{bought['planner']['week_candidate']['id']}/discard",bought)
        assert discarded['planner']['week_allowance']==left
        regenerated=plan_week(client,discarded,'2030-01-21',confirm_token=True)
        assert regenerated['operation']['status']=='succeeded',regenerated['operation']
        assert sources.writes.count(WEEK_TOKEN_SPEND)==1
        published=accept_week(client,regenerated)
        assert next(w for w in published['planner']['overview']['weeks'] if w['week_start']=='2030-01-21')['locked'] is False
        assert next(w for w in published['planner']['outline_active']['weeks'] if w['week_start']=='2030-01-21')['objective']
        assert any(task.get('week_start')=='2030-01-21' for task in published['planner']['active']['editable_tasks'])
