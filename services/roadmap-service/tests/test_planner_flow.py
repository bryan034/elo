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

def test_learning_topics_styles_and_notes_reach_the_outline_and_week_system_prompts():
    model=Scripted([long_draft()])
    with client_for(model) as client:
        state=generate(client,configure(client,learning_topics=['Python'],learning_focus=['hands_on_projects'],learning_notes='Weekdays light, deep dives on weekends.'))
        assert state['operation']['status']=='succeeded',state['operation']
        assert model.schemas==['OutlineDraft','WeekDraft','TaskDesignBatch']
        for prompt in model.instructions:
            assert 'Learner preferences.' in prompt and 'Skills to prioritise: Python' in prompt and 'Preferred learning styles: hands on projects' in prompt
            assert '"""\nWeekdays light, deep dives on weekends.\n"""' in prompt

def test_only_the_learning_settings_given_are_added_and_none_add_nothing():
    model=Scripted([long_draft()])
    with client_for(model) as client:
        state=generate(client,configure(client,learning_focus=[],learning_notes='Only notes.'))
        assert state['operation']['status']=='succeeded',state['operation']
        assert all('Skills to prioritise' not in p and 'Preferred learning styles' not in p and 'Only notes.' in p for p in model.instructions)
    assert learner_preferences(PlannerConfig.model_validate(settings(learning_focus=[],learning_notes='  ')))==''

def test_a_failed_first_week_can_be_planned_by_hand_and_is_then_marked_planned():
    failure=Problem('Provider unavailable.',503,'model_provider')
    model=Scripted([long_draft()],weeks=[failure]*4+[week_draft([assignment()])])
    with client_for(model) as client:
        state=generate(client,configure(client));planner=state['planner']
        assert planner['first_week']['status']=='failed' and planner['active']['editable_tasks']==[]
        assert (planner['week_planning']['action'],planner['week_planning']['week_start'],planner['week_planning']['available'])==('plan_this','2030-01-07',True)
        state=plan_week(client,state,'2030-01-07')
        assert state['planner']['week_candidate'] is None
        assert schedule_of(state,'a1')==[('2030-01-09','19:00',60)]
        assert state['planner']['first_week']['status']=='planned' and state['planner']['first_week']['error'] is None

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

def test_a_week_under_or_over_the_agreed_hours_is_sent_back_with_the_reason():
    light=week_draft([task('a1','Read one page',30)]);heavy=week_draft([task('a1','Write endpoints',90)])
    model=Scripted([draft()],weeks=[light,heavy,week_draft([assignment()])])
    with client_for(model) as client:
        state=generate(client,configure(client))
        assert state['operation']['status']=='succeeded',state['operation']
        first,second,third=model.sent('WeekDraft')
        assert (first['target_minutes'],first['new_task_minutes'],first['session_minutes'])==(80,80,60) and first['validation_errors']==[]
        assert "under the user's weekly hours" in second['validation_errors'][0] and second['previous_output']['tasks'][0]['title']=='Read one page'
        assert third['validation_errors']==[],'each attempt of the first week makes at most two model calls'
        assert state['planner']['first_week']['attempts']==2 and state['planner']['week_blocks'][0]['generation']['attempts']==1

def test_three_rejected_weeks_fail_without_touching_saved_work():
    bad=week_draft([task('a1','Write far too much',200)])
    with client_for(Scripted([draft()],weeks=[bad,bad,bad,bad,bad,bad])) as client:
        state=accept_outline(client,generate(client,configure(client)))
        assert state['planner']['active']['editable_tasks']==[]
        active=state['planner']['active']
        state=plan_week(client,state,'2030-01-07')
        assert state['operation']['error']['code']=='week_validation' and 'room for 80' in state['operation']['error']['detail']
        assert state['planner']['active']==active and state['planner']['week_candidate'] is None
        assert state['planner']['retry_week']['week_start']=='2030-01-07'

def test_a_week_more_than_fifteen_minutes_over_is_sent_back():
    over=week_draft([task('a1','Write endpoints',60),task('a2','Test the endpoints',40)])
    model=Scripted([draft()],weeks=[over,week_draft([assignment()])])
    with client_for(model) as client:
        state=generate(client,configure(client))
        assert state['operation']['status']=='succeeded',state['operation']
        assert 'room for 80' in model.sent('WeekDraft')[1]['validation_errors'][0]

def test_a_week_still_failing_its_checks_after_the_last_attempt_shows_the_work_that_fits():
    bad=week_draft([task('a1','Write endpoints',60),task('a2','Write far too much',200)])
    model=Scripted([draft()],weeks=[bad,bad])
    with client_for(model) as client:
        state=generate(client,configure(client))
        assert state['operation']['status']=='succeeded',state['operation']
        assert len(model.sent('WeekDraft'))==2 and state['planner']['first_week']['status']=='planned'
        assert [t['title'] for t in state['planner']['active']['editable_tasks']]==['Write endpoints']
        reasons=state['planner']['week_blocks'][0]['target']['reasons']
        assert any(r['code']=='partial_plan' and '1 drafted task was left out' in r['message'] for r in reasons),reasons

def test_next_week_can_be_planned_any_day_and_names_why_it_is_open():
    clock=Clock()
    with client_for(Scripted([long_draft()]),clock=clock) as client:
        state=accepted(client)
        planning=state['planner']['week_planning']
        assert (planning['action'],planning['week_start'],planning['available'],planning['reason'],planning['plan_day'])==('plan_next','2030-01-14',True,'early','2030-01-15')
        far=request(client,'/weeks/generate',state,week_start='2030-01-21')
        assert far.status_code==409 and far.json()['code']=='week_not_open'
        assert request(client,'/weeks/generate',state,week_start='2030-01-15').status_code==422
        clock.now=RESET_DAY
        planning=read(client)['planner']['week_planning']
        assert (planning['action'],planning['week_start'],planning['available'],planning['reason'],planning['unfinished_count'])==('plan_next','2030-01-14',True,'plan_day',1)
    with client_for(Scripted([long_draft()])) as client:
        state=accepted(client)
        state=post(client,'/tasks/status',state,task_id=state['planner']['active']['editable_tasks'][0]['id'],status='completed')
        planning=state['planner']['week_planning']
        assert (planning['available'],planning['reason'],planning['week_done'])==(True,'week_done',True)
    with client_for(Scripted([long_draft()],weeks=[week_draft([task('a1','First',50,brief_item_id='i1'),task('a2','Second',30,brief_item_id='2030-01-14-i1'),task('a3','Third',60,brief_item_id='2030-01-14-i1')])]),clock=clock) as client:
        clock.now=NOW
        state=accepted(client,plan_day=4)
        planning=state['planner']['week_planning']
        assert (planning['plan_day'],planning['available'],planning['reason'])==('2030-01-18',True,'early')
        clock.now=NOW+timedelta(days=9)
        assert read(client)['planner']['week_planning']['reason']=='plan_day'

def test_next_week_carries_unfinished_work_once_and_proposes_later_changes_for_review(legacy_previews):
    clock=Clock()
    change={'week_start':'2030-01-21','objective':'Catch up on endpoint tests.','expected_outcome':'Every endpoint has a passing test.','estimated_minutes':220,
        'milestone_key':'m1','gap_ids':['python'],'reason':'The first week slipped, so testing moves here.'}
    next_week=lambda context:week_draft([task('b1','Add a second endpoint'),task('b2','Validate request bodies'),task('b3','Return clear errors'),task('b4','Tidy the README',30)],
        carryover=carry_all()(context),objective_changes=[change])
    model=Scripted([long_draft()],weeks=[week_draft([assignment()]),next_week,next_week])
    with client_for(model,clock=clock) as client:
        state=accepted(client);first=state['planner']['active']['editable_tasks'][0]
        state=next_window(client,clock)
        assert state['planner']['week_candidate']['feedback'] is None
        state=post(client,'/weeks/'+state['planner']['week_candidate']['id']+'/discard',state)
        state=plan_week(client,state,'2030-01-14',feedback={'workload':'too_light','note':'I could do more.'})
        assert state['operation']['status']=='succeeded',state['operation']
        sent=model.sent('WeekDraft')[-1]
        assert [t['task_id'] for t in sent['progress']['unfinished']]==[first['id']] and sent['feedback']['workload']=='too_light'
        assert sent['last_week']=={'tasks_planned':1,'tasks_completed':0,'minutes_planned':60,'minutes_completed':0,'average_difficulty':None,'average_confidence':None,'tasks_upcoming':0,'minutes_upcoming':0}
        assert sent['brief']['week_start']=='2030-01-14' and 'date' not in str(sent['progress'])
        planner=state['planner'];preview=planner['week_candidate']
        assert planner['active']['editable_tasks']==[first] or planner['active']['editable_tasks'][0]['schedule']==first['schedule']
        entry=preview['carryover'][0]
        assert (entry['task_id'],entry['action'],entry['proposed_action'],entry['adjusted'])==(first['id'],'carry','carry',False)
        assert entry['schedule']==[{'date':'2030-01-16','start_time':'19:00','duration_minutes':60}] and entry['previous_schedule']==first['schedule']
        placed={t['generated_key']:[(s['date'],s['start_time'],s['duration_minutes']) for s in t['schedule']] for t in preview['tasks']}
        assert placed=={'b1':[('2030-01-19','10:00',60)],'b2':[('2030-01-21','19:00',60)],'b3':[('2030-01-19','11:10',60)],'b4':[('2030-01-21','20:10',30)]}
        assert preview['objective_changes'][0]['previous']['objective']=='Advance Build a Python API' and preview['objective_changes'][0]['reason']==change['reason']
        assert sorted(row['title'] for row in planner['preview_sessions'])==sorted(['Write one tested endpoint','Add a second endpoint','Validate request bodies','Return clear errors','Tidy the README'])
        again=request(client,'/weeks/generate',state,week_start='2030-01-14',feedback={'workload':'too_light','note':'I could do more.'})
        assert again.status_code==409 and again.json()['code']=='week_preview_exists'
        state=accept_week(client,state);planner=state['planner'];tasks=planner['active']['editable_tasks']
        assert len(tasks)==5 and [t['id'] for t in tasks].count(first['id'])==1
        moved=next(t for t in tasks if t['id']==first['id'])
        assert moved['schedule']==entry['schedule'] and moved['status']=='not_started'
        assert (moved['history'][-1]['event'],moved['history'][-1]['reason'])==('carried','Still the next step.')
        assert planner['outline_active']['revision']==2 and planner['outline_active']['weeks'][2]['objective']=='Catch up on endpoint tests.'
        assert planner['outline_active']['weeks'][2]['revised_reason']==change['reason']
        assert [(b['week_start'],b['feedback'] and b['feedback']['workload']) for b in planner['week_blocks']]==[('2030-01-07',None),('2030-01-14','too_light')]
        assert request(client,'/weeks/generate',state,week_start='2030-01-14').json()['code']=='week_already_accepted'
        assert len(model.sent('WeekDraft'))==3

def test_each_unfinished_task_gets_a_reviewed_decision_that_the_user_can_change(legacy_previews):
    clock=Clock()
    two=draft(assignments=[task('a1','First',45),task('a2','Second',45)])
    drop_first=lambda context:week_draft([task('b1','Add a second endpoint'),task('b2','Validate request bodies'),task('b3','Return clear errors'),task('b4','Tidy the README',45),task('b5','Write a smoke test',30)],
        carryover=[{'task_id':context['progress']['unfinished'][0]['task_id'],'action':'drop','reason':'Superseded by this week.'}])
    model=Scripted([two],weeks=[week_draft(two['assignments']),drop_first,week_draft([task('c1','Write integration tests',60)])])
    with client_for(model,clock=clock) as client:
        state=accepted(client,break_minutes_per_hour=0)
        first,second=state['planner']['active']['editable_tasks']
        state=next_window(client,clock)
        assert state['operation']['status']=='succeeded',state['operation']
        preview=state['planner']['week_candidate']
        assert [(c['title'],c['action']) for c in preview['carryover']]==[('First','drop'),('Second','carry')]
        assert 'your setting for unfinished work' in preview['carryover'][1]['reason']
        state=post(client,'/weeks/'+preview['id']+'/carryover',state,decisions=[{'task_id':first['id'],'action':'defer'}])
        entry=state['planner']['week_candidate']['carryover'][0]
        assert (entry['action'],entry['proposed_action'],entry['reason'])==('defer','drop','Your choice.')
        assert len(model.sent('WeekDraft'))==2
        state=accept_week(client,state);tasks={t['title']:t for t in state['planner']['active']['editable_tasks']}
        assert (tasks['First']['schedule'],tasks['First']['removed'],tasks['First']['deferred_week'])==([],False,'2030-01-14')
        assert tasks['First']['history'][-1]['event']=='deferred' and tasks['Second']['schedule'][0]['date']=='2030-01-16'
        state=next_window(client,clock,RESET_DAY+timedelta(days=7),'2030-01-21')
        assert state['planner']['week_planning']['unfinished_count']==7
        assert state['operation']['status']=='succeeded',state['operation']
        assert first['id'] in [t['task_id'] for t in model.sent('WeekDraft')[-1]['progress']['unfinished']]
        entries=state['planner']['week_candidate']['carryover']
        assert sum(c['estimated_minutes'] for c in entries if c['action']=='carry')==150
        held=[c for c in entries if c['adjusted']]
        assert len(held)==4 and all(c['action']=='defer' and 'more than 150 minutes' in c['reason'] for c in held)

def test_splitting_and_dropping_unfinished_work_keep_their_history():
    clock=Clock()
    two=draft(assignments=[task('a1','First',45),task('a2','Second',45)])
    decide=lambda context:week_draft([task('b1','Add a second endpoint'),task('b2','Validate request bodies'),task('b3','Return clear errors'),*parts('b4','Tidy the README',120)],carryover=[
        {'task_id':context['progress']['unfinished'][0]['task_id'],'action':'split','minutes':25,'reason':'Finish the first half.'},
        {'task_id':context['progress']['unfinished'][1]['task_id'],'action':'drop','reason':'No longer needed.'}])
    with client_for(Scripted([two],weeks=[week_draft(two['assignments']),decide]),clock=clock) as client:
        state=accepted(client,break_minutes_per_hour=0)
        state=accept_week(client,next_window(client,clock))
        tasks={t['title']:t for t in state['planner']['active']['editable_tasks'] if t.get('schedule') or t.get('removed')}
        remainder=next(t for t in state['planner']['active']['editable_tasks'] if t['history'] and t['history'][0].get('event')=='split_remainder')
        assert remainder['estimated_minutes']==20 and remainder['deferred_week']=='2030-01-14'
        assert remainder['id']!=tasks['First']['id']
        assert [(s['date'],s['duration_minutes']) for s in tasks['First']['schedule']]==[('2030-01-16',25)] and tasks['First']['estimated_minutes']==25
        assert tasks['First']['history'][-1]['event']=='split'
        state=post(client,'/tasks/status',state,task_id=tasks['First']['id'],status='completed')
        saved={t['id']:t for t in state['planner']['active']['editable_tasks']}
        assert saved[tasks['First']['id']]['status']=='completed'
        assert saved[remainder['id']]['status']=='not_started' and saved[remainder['id']]['estimated_minutes']==20
        assert saved[remainder['id']]['history'][0]['source_task_id']==tasks['First']['id']
        assert tasks['Second']['removed'] and tasks['Second']['removal']['reason']=='No longer needed.' and tasks['Second']['history'][-1]['event']=='removed'
        assert [row['title'] for row in state['planner']['active_sessions'] if row['title']=='Second']==[]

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

def test_progress_elsewhere_keeps_a_preview_valid_but_progress_on_carried_work_does_not(legacy_previews):
    clock=Clock()
    with client_for(spread_model(),clock=clock) as client:
        state=plan_day_preview(client,clock,None);tasks={t['title']:t for t in state['planner']['active']['editable_tasks']}
        assert [c['title'] for c in state['planner']['week_candidate']['carryover']]==['First']
        state=post(client,'/tasks/status',state,task_id=tasks['Second']['id'],status='completed')
        state=accept_week(client,state)
        done=next(t for t in state['planner']['active']['editable_tasks'] if t['title']=='Second')
        assert done['status']=='completed' and done['schedule']==tasks['Second']['schedule']
    clock=Clock()
    with client_for(spread_model(),clock=clock) as client:
        state=plan_day_preview(client,clock,None);carried=state['planner']['week_candidate']['carryover'][0]['task_id']
        state=post(client,'/tasks/status',state,task_id=carried,status='completed')
        response=request(client,'/weeks/'+state['planner']['week_candidate']['id']+'/accept',state)
        assert response.status_code==409 and response.json()['code']=='week_stale'
        after=read(client)
        assert next(t for t in after['planner']['active']['editable_tasks'] if t['id']==carried)['status']=='completed'

def test_schedule_settings_apply_from_the_next_week_and_shape_settings_need_the_outline_reviewed(legacy_previews):
    clock=Clock()
    with client_for(spread_model(),clock=clock) as client:
        state=plan_day_preview(client,clock,None)
        state=configure(client,state,blocks=[*SPREAD,{'day':1,'start_time':'07:00','duration_minutes':60}],blackouts=[])
        assert 'settings' not in {s['kind'] for s in state['planner']['signals']}
        response=request(client,'/weeks/'+state['planner']['week_candidate']['id']+'/accept',state)
        assert response.status_code==409 and response.json()['code']=='week_stale'
        state=post(client,'/weeks/'+state['planner']['week_candidate']['id']+'/discard',state)
        state=configure(client,state,blocks=SPREAD,blackouts=[],weekly_minutes=720)
        assert 'settings' in {s['kind'] for s in state['planner']['signals']}
        response=request(client,'/weeks/generate',state,week_start='2030-01-14')
        assert response.status_code==409 and response.json()['code']=='settings_changed'

def test_revising_an_accepted_week_replaces_only_untouched_future_tasks(legacy_previews):
    clock=Clock()
    first=lambda context:week_draft([task('b1','Add a second endpoint'),task('b2','Validate request bodies'),task('b3','Return clear errors'),task('b4','Tidy the README',30)],carryover=carry_all()(context))
    second=week_draft([task('r1','Write a health check'),task('r2','Add request logging'),task('r3','Document the endpoints',50)])
    model=Scripted([long_draft()],weeks=[week_draft([assignment()]),first,second])
    with client_for(model,clock=clock) as client:
        state=accepted(client);state=accept_week(client,next_window(client,clock))
        rows={row['title']:row for row in state['planner']['active_sessions']}
        state=post(client,'/sessions/save',state,session_id=rows['Add a second endpoint']['id'],changes={'title':'Add the orders endpoint'})
        before={t['generated_key']:t for t in state['planner']['active']['editable_tasks']}
        state=plan_week(client,state,'2030-01-14',revision=True)
        assert state['operation']['status']=='succeeded',state['operation']
        preview=state['planner']['week_candidate']
        assert sorted(preview['replaced_task_ids'])==sorted(before[key]['id'] for key in ('b2','b3','b4')) and preview['revision']==2
        state=accept_week(client,state);after={t['generated_key']:t for t in state['planner']['active']['editable_tasks']}
        assert set(after)=={'a1','b1','r1','r2','r3'} and after['b1']['title']=='Add the orders endpoint' and after['a1']==before['a1']
        slots=sorted((s['date'],s['start_time']) for t in after.values() for s in t['schedule'])
        assert len(slots)==len(set(slots))==5
        assert all(s['duration_minutes']<=60 for t in after.values() for s in t['schedule'])
        assert sum(s['duration_minutes'] for key in ('r1','r2','r3') for s in after[key]['schedule'])==170
        assert [b.get('revision',1) for b in state['planner']['week_blocks']]==[1,2]

def later_weeks():
    second=lambda context:week_draft([task('b1','Add a second endpoint'),task('b2','Validate request bodies'),task('b3','Return clear errors'),task('b4','Tidy the README',30)],carryover=carry_all()(context))
    third=lambda context:week_draft([task('r1','Write a health check'),task('r2','Add request logging'),task('r3','Document the endpoints')],carryover=carry_all('defer')(context))
    return [week_draft([assignment()]),second,third]

@pytest.mark.parametrize('plan',['free',None,'premium'])
def test_free_accounts_get_task_detail_for_the_first_two_outline_weeks_in_month_one(plan):
    clock=Clock()
    with client_for(Scripted([long_draft()],weeks=later_weeks()),sources=Sources(plan),clock=clock) as client:
        state=accepted(client);second=next_window(client,clock)
        assert second['operation']['status']=='succeeded',second['operation']
        state=accept_week(client,second)
        assert [w['week_start'] for w in state['planner']['outline_active']['weeks']]==['2030-01-07','2030-01-14','2030-01-21']
        assert [bool(w['objective']) for w in state['planner']['outline_active']['weeks']]==[True,True,plan=='premium']
        if plan=='premium':
            third=next_window(client,clock,RESET_DAY+timedelta(days=7),'2030-01-21')
            assert third['operation']['status']=='succeeded' and published_week(third)['week_start']=='2030-01-21',third['operation']
            return
        clock.now=RESET_DAY+timedelta(days=7)
        third=request(client,'/weeks/generate',read(client),week_start='2030-01-21')
        assert third.status_code==429 and third.json()['code']=='roadmap_monthly_allowance'
        assert read(client)['planner']['week_candidate'] is None

def test_a_week_queued_before_a_plan_change_is_not_detailed_for_a_free_account():
    clock=Clock();sources=Sources()
    with client_for(Scripted([long_draft()],weeks=later_weeks()),sources=sources,clock=clock) as client:
        accepted(client);accept_week(client,next_window(client,clock))
        original=sources.account
        async def downgraded(token):
            account=await original(token);sources.account_type='free'
            return account
        sources.account=downgraded
        failed=next_window(client,clock,RESET_DAY+timedelta(days=7),'2030-01-21')
        assert failed['operation']['status']=='failed' and failed['operation']['error']['code']=='roadmap_monthly_allowance'
        assert failed['planner']['week_candidate'] is None

def test_a_missed_planning_window_plans_a_full_window_from_today(legacy_previews):
    clock=Clock()
    late=lambda context:week_draft([task('b1','Add a second endpoint',55),task('b11','Document the endpoints',25),task('b2','Validate request bodies',55),task('b21','Add request logging',55),task('b3','Return clear errors',55),task('b31','Add health checks',55)],carryover=carry_all('defer')(context))
    with client_for(Scripted([long_draft()],weeks=[week_draft([assignment()]),late]),clock=clock) as client:
        state=accepted(client)
        clock.now=NOW+timedelta(days=7)
        state=read(client);planning=state['planner']['week_planning']
        assert (planning['action'],planning['week_start'],planning['available'],planning['reason'])==('plan_this','2030-01-14',True,'week_unplanned')
        state=plan_week(client,state,'2030-01-14')
        assert state['operation']['status']=='succeeded',state['operation']
        preview=state['planner']['week_candidate']
        assert (preview['start_date'],preview['end_exclusive'])==('2030-01-16','2030-01-23') and all(s['date']>='2030-01-16' for t in preview['tasks'] for s in t['schedule'])
        assert 'saved_work' not in [r['code'] for r in preview['target']['reasons']] and preview['target']['target_minutes']==300

def test_saved_backup_blocks_months_and_legacy_previews_stay_readable():
    store=CleanableStore()
    with TestClient(create_app(store,Sources(),Scripted([long_draft()]),clock=lambda:NOW)) as client:
        state=accepted(client)
        row=store.data[OWNER];planner=row['planner']
        planner['week_blocks']=[]
        planner['month_blocks']=[{'id':'m-1','month':'2030-01','status':'accepted','start_date':'2030-01-09','end_exclusive':'2030-01-28','task_ids':[t['id'] for t in planner['active']['editable_tasks']],'outline_id':'x','config_hash':'h'}]
        planner['month_candidate']={'id':'m-2','month':'2030-02'};planner['candidate']={'id':'legacy'}
        planner['config'].update(use_backup=False);planner['config']['blocks'].append({'day':6,'start_time':'09:00','duration_minutes':120,'kind':'backup'})
        state=read(client);view=state['planner']
        assert len(view['config']['blocks'])==4 and 'use_backup' not in view['config'] and 'candidate' not in view
        assert view['month_blocks'][0]['month']=='2030-01'
        assert view['week_planning']['action'] is None
        assert [w['status'] for w in view['weeks']]==['planned','planned','planned']

def test_a_roadmap_from_before_weekly_planning_keeps_its_progress_and_is_invited_to_update():
    store=CleanableStore()
    with TestClient(create_app(store,Sources(),Scripted([long_draft(),long_draft()]),clock=lambda:NOW)) as client:
        state=accepted(client)
        state=post(client,'/tasks/status',state,task_id=state['planner']['active']['editable_tasks'][0]['id'],status='completed')
        planner=store.data[OWNER]['planner'];planner['outline_active']=None;planner['week_blocks']=[]
        state=read(client)
        assert state['planner']['week_planning'] is None and [s['kind'] for s in state['planner']['signals']]==['progress']
        assert state['planner']['active']['assignments'][0]['status']=='completed'
        state=accept_outline(client,generate(client,state))
        done=state['planner']['active']['editable_tasks'][0]
        assert done['status']=='completed' and done['schedule']==[{'date':'2030-01-09','start_time':'19:00','duration_minutes':60}]

def test_reduced_periods_come_from_profile_and_lower_that_weeks_target():
    sources=Sources();sources.periods=[{'id':'p1','start_date':'2030-01-14','end_date':'2030-01-18','weekly_hours':2}]
    with client_for(Scripted([long_draft()]),sources) as client:
        state=configure(client,reduced_periods=[{'start_date':'2030-01-21','end_date':'2030-01-22','weekly_minutes':0}])
        assert state['planner']['config']['reduced_periods']==[{'start_date':'2030-01-14','end_date':'2030-01-18','weekly_minutes':120}]
        weeks=state['planner']['runway']['weeks']
        assert [(w['weekly_cap'],w['reduced']) for w in weeks]==[(840,False),(120,True),(840,False)]
        assert 'reduced_periods' in [n['code'] for n in state['planner']['runway']['notices']]
        state=configure(client,state,apply_reduced_periods=False)
        assert [w['weekly_cap'] for w in state['planner']['runway']['weeks']]==[840,840,840]

def test_a_saved_plan_or_settings_holding_old_fields_is_rejected_on_read():
    from pydantic import ValidationError
    with client_for(Scripted([draft()])) as client:
        plan=accepted(client)['planner']['active']
    for field,value in {'buffer_percent':20,'checkin_day':4,'checkin_time':'18:00','blackout_dates':['2030-02-01']}.items():
        with pytest.raises(ValidationError):PlannedRoadmap.model_validate({**plan,'config':{**plan['config'],field:value}})

def restarted(store,model=None,sources=None):
    return TestClient(create_app(store,sources or Sources(),model or Scripted(),clock=lambda:NOW))

def test_runway_is_shown_before_any_model_call_and_generation_is_gated():
    model=Scripted()
    with client_for(model) as client:
        state=read(client)
        assert 'allow_overflow' not in state['planner']['config']
        assert state['planner']['config_saved'] is False and not state['planner']['runway']['can_generate']
        assert {i['code'] for i in state['planner']['runway']['issues']}>={'missing_target','no_budget'}
        response=client.post('/api/v1/roadmaps/planner/runway',headers=H,json={'config':settings()})
        assert response.status_code==200 and response.json()['study']=={'preferred_minutes':630,'overflow_minutes':0,'usable_minutes':630,'budget_minutes':2280,'shortfall_minutes':1650}
        response=client.post('/api/v1/roadmaps/planner/outlines/generate',headers=H,json={'expected_version':state['version'],'mutation_id':str(uuid4())})
        assert response.status_code==409 and response.json()['code']=='generation_blocked'
        assert model.contexts==[]

def test_unsaved_settings_use_the_device_time_zone_until_saved():
    with client_for(Scripted()) as client:
        zone=client.get('/api/v1/roadmaps/workspace',headers=H,params={'time_zone':'Europe/London'}).json()['planner']
        assert zone['config']['time_zone']=='Europe/London' and zone['config_saved'] is False
        invalid=client.get('/api/v1/roadmaps/workspace',headers=H,params={'time_zone':'Mars/Olympus'})
        assert invalid.status_code==200 and invalid.json()['planner']['config']['time_zone']=='Asia/Singapore'
        state=configure(client,time_zone='Asia/Tokyo')
        saved=client.get('/api/v1/roadmaps/workspace',headers=H,params={'time_zone':'Europe/London'}).json()['planner']
        assert saved['config']['time_zone']=='Asia/Tokyo'

def test_missing_goal_or_cv_blocks_generation():
    sources=Sources();sources.ready=False;model=Scripted()
    with client_for(model,sources) as client:
        state=configure(client)
        response=client.post('/api/v1/roadmaps/planner/outlines/generate',headers=H,json={'expected_version':state['version'],'mutation_id':str(uuid4())})
        assert response.status_code==409 and response.json()['code']=='inputs_missing' and model.contexts==[]

def test_the_panel_shows_the_goal_and_skills_and_the_outline_model_gets_closing_plans():
    model=Scripted([draft()])
    with client_for(model) as client:
        state=read(client);inputs=state['planner']['inputs']
        assert inputs['goal']['role']=='Developer' and inputs['skills'][0]['name']=='Git' and inputs['experience'][0]['name']=='Synthetic API'
        assert inputs['skill_groups']['Git'] and 'evidence' not in state['context']
        generate(client,configure(client))
        sent=model.contexts[0]
        assert sent['goal']['role']=='Developer' and 'assessment' not in sent
        plan=sent['closing_plans'][0];expected=closing_plan()
        assert len(sent['closing_plans'])==1 and 'input_hash' not in plan and plan['ref']==expected['ref']
        assert [[t for t in step['tasks']] for step in plan['steps']]==[[{k:v for k,v in t.items() if k!='detail'} for t in step['tasks']] for step in expected['steps']]
        assert sent['gaps']==[{'id':'python','name':'Python','requirement_ref':'job:python','status':'confirmed_gap','priority':1,
            'planning_rank':1,'selected':False,'importance':None}]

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

def test_experience_confirmations_are_no_longer_accepted():
    with client_for(Scripted([draft()])) as client:
        state=accepted(client)
        response=request(client,'/confirmations',state,gap_id='python',answer='some_experience')
        assert response.status_code in (404,405) and state['planner']['confirmations']=={}

def test_changed_cv_prompts_a_revision():
    sources=Sources();model=Scripted([draft()])
    with client_for(model,sources) as client:
        accepted(client);sources.cv_id='cv2'
        assert 'evidence' in {s['kind'] for s in read(client)['planner']['signals']}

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

def test_chat_saves_rest_days_and_rest_hours():
    patch={'blackouts':[{'frequency':'weekly','start_date':'2030-01-09','weekdays':[6]},{'frequency':'daily','start_date':'2030-01-09','start_time':'12:00','end_time':'14:00'}],'rest_days_per_week':2}
    model=Scripted(chats=[{'reply':'Blocked.','settings':patch}])
    with client_for(model) as client:
        config=chat(client,configure(client),'Sundays are my rest day, I rest 12 to 2, and I want two days off a week.')['planner']['config']
        assert [(r['frequency'],r['weekdays'],r['start_time']) for r in config['blackouts']]==[('weekly',[6],None),('daily',[],'12:00')]
        assert config['rest_days_per_week']==2

def test_chat_context_carries_the_saved_daily_study_hours():
    model=Scripted(chats=[{'reply':'Saved.','settings':{}}])
    with client_for(model) as client:
        state=configure(client)
        chat(client,state,'start at 5pm')
        saved=model.contexts[0]['settings']['weekly_minutes']
        assert saved and model.contexts[0]['study_hours_per_day']==round(saved/7/60,2)

def test_pip_asks_in_form_order_from_saved_settings_even_without_form_hints():
    model=Scripted(chats=[{'reply':'Saved your target.','settings':{'target_date':'2030-01-27'}},
        {'reply':'Noted.','settings':{'interview_date_unsure':True}},
        {'reply':'Saved your prep window.','settings':{'interview_focus_days':4}},
        {'reply':'Noted.','settings':{}}])
    with client_for(model) as client:
        state=chat(client,read(client),'I want to be ready by 27 Jan.')
        assert state['operation']['status']=='succeeded',state['operation']
        assert state['messages'][-1]['asks']==['interview_date']
        assert 'When is your interview?' in state['messages'][-1]['content'] and 'Generate' not in state['messages'][-1]['content']
        state=chat(client,state,'Not confirmed.',empty_fields=['weekly_minutes','blocks','learning_focus'])
        assert state['planner']['config']['interview_date_unsure']
        assert state['messages'][-1]['asks']==['interview_focus_days'] and 'You can keep 7' in state['messages'][-1]['content']
        assert model.contexts[1]['planner_question']=='interview_date'
        state=chat(client,state,'Four days.',empty_fields=['interview_date','learning_focus'])
        assert state['planner']['config']['interview_focus_days']==4
        assert model.contexts[2]['settings']['interview_date_unsure'] and model.contexts[2]['planner_question']=='interview_focus_days'
        assert state['messages'][-1]['asks']==['weekly_minutes']
        assert state['messages'][-1]['content']=='Saved your prep window.\n\nHow many hours a day can you study? A rough number is fine. You previously saved 6 hours a week, which we can start from.'
        state=chat(client,state,'Can you suggest a pace?')
        assert state['messages'][-1]['asks']==['weekly_minutes'],'a required field is asked again until it is filled'

def test_pip_keeps_an_explicit_seven_day_window_across_turns():
    model=Scripted(chats=[{'reply':'Saved.', 'settings':{'interview_focus_days':7}},
        {'reply':'Saved.', 'settings':{'target_date':'2030-01-27'}},
        {'reply':'Saved.', 'settings':{'interview_date':'2030-01-23'}}])
    with client_for(model) as client:
        state=chat(client,read(client),'Keep the seven-day interview prep window.')
        assert state['messages'][-1]['asks']==['target_date']
        state=chat(client,state,'Finish by January 27.')
        assert state['messages'][-1]['asks']==['interview_date']
        state=chat(client,state,'The interview is on January 23.')
        assert state['planner']['config']['interview_focus_days']==7
        assert state['messages'][-1]['asks']==['weekly_minutes']

def test_pip_asks_to_shorten_the_interview_window_on_a_short_roadmap():
    model=Scripted(chats=[{'reply':'Saved.', 'settings':{'target_date':'2030-01-11','interview_date_unsure':True}},
        {'reply':'Noted.', 'settings':{'interview_focus_days':7}},
        {'reply':'Turned it off.', 'settings':{'interview_focus_days':0}}])
    with client_for(model) as client:
        state=chat(client,read(client),'Finish by January 11. My interview is not confirmed.')
        assert state['messages'][-1]['asks']==['interview_focus_days']
        assert 'Choose 3 days or fewer' in state['messages'][-1]['content']
        state=chat(client,state,'Keep seven days.')
        assert state['messages'][-1]['asks']==['interview_focus_days']
        state=chat(client,state,'Turn it off.')
        assert state['planner']['config']['interview_focus_days']==0
        assert state['messages'][-1]['asks']==['weekly_minutes']

def test_pip_offers_an_empty_optional_field_once_and_ignores_fields_the_settings_already_fill():
    model=Scripted(chats=[{'reply':'Saved.','settings':{}},{'reply':'No problem.','settings':{}}])
    with client_for(model) as client:
        state=configure(client,blackouts=[],extra_time=True,interview_date_unsure=True)
        state=chat(client,state,'Anything else?',empty_fields=['weekly_minutes','blackouts'])
        assert state['messages'][-1]['asks']==['blackouts'] and 'can’t study' in state['messages'][-1]['content']
        assert model.contexts[0]['planner_gaps']==['blackouts']
        state=chat(client,state,'None.',empty_fields=['blackouts'])
        assert state['messages'][-1]['asks']==[]
        assert state['messages'][-1]['content']=='No problem.\n\nThat’s everything the planner needs. Review it, then press Generate.'

def test_pip_suggests_goal_skills_when_asking_for_learning_focus_and_saves_chosen_topics():
    model=Scripted(chats=[{'reply':'Saved.','settings':{}},{'reply':'Python it is.','settings':{'learning_topics':['Python']}}])
    sources=Sources()
    with client_for(model,sources) as client:
        state=configure(client,learning_focus=[],interview_date_unsure=True)
        state=chat(client,state,'What next?',empty_fields=['learning_focus'])
        assert state['messages'][-1]['asks']==['learning_focus'] and state['messages'][-1]['content'].startswith('Saved.\n\nWhat would you like to focus on?')
        state=chat(client,state,'Python please.',empty_fields=['learning_focus'])
        assert state['planner']['config']['learning_topics']==['Python'] and state['messages'][-1]['asks']==[]
        assert state['messages'][-1]['content']=='Python it is.\n\nThat’s everything the planner needs. Review it, then press Generate.'

def test_invalid_chat_settings_change_nothing_and_are_explained():
    model=Scripted(chats=[{'reply':'Added your late block.','settings':{'blocks':[{'day':0,'start_time':'23:30','duration_minutes':60}]}}])
    with client_for(model) as client:
        state=configure(client)
        before=state['planner']['config']
        state=chat(client,state,'Add Monday at 23:30 for an hour.')
        assert state['operation']['status']=='succeeded' and state['planner']['config']==before
        assert 'unchanged' in state['messages'][-1]['content']

def test_chat_saves_a_recurring_blackout_and_the_runway_reflects_it():
    rule={'frequency':'weekly','start_date':'2030-01-09','weekdays':[2],'start_time':None,'end_time':None}
    model=Scripted(chats=[{'reply':'Wednesdays are blocked out.','settings':{'blackouts':[rule]}}])
    with client_for(model) as client:
        state=configure(client,blackouts=[],extra_time=True,weekly_minutes=10080)
        before=state['planner']['runway']['study']['usable_minutes']
        wednesdays=lambda state:[w for w in state['planner']['runway']['windows'] if date.fromisoformat(w['date']).weekday()==2]
        assert wednesdays(state)
        state=chat(client,state,'I can never study on Wednesdays.')
        assert state['operation']['status']=='succeeded',state['operation']
        saved=state['planner']['config']['blackouts']
        assert [(r['frequency'],r['weekdays'],r['interval']) for r in saved]==[('weekly',[2],1)]
        assert state['planner']['runway']['study']['usable_minutes']<before and wednesdays(state)==[]

@pytest.mark.parametrize('start_date',['2030-01-09','2030-01-12'])
def test_chat_removes_saved_study_blocks_on_an_ongoing_rest_day(start_date):
    existing={'frequency':'once','start_date':'2030-01-14'}
    saturday={'frequency':'weekly','start_date':start_date,'weekdays':[5]}
    model=Scripted(chats=[{'reply':'Saturday is a rest day.','settings':{'blackouts':[existing,saturday]}},
        {'reply':'Noted.','settings':{}}])
    with client_for(model) as client:
        state=configure(client,extra_time=True,blackouts=[existing])
        before=state['planner']['config']['blocks']
        assert [block['day'] for block in before].count(5)==2
        state=chat(client,state,'Except Saturdays.')
        assert state['operation']['status']=='succeeded',state['operation']
        saved=read(client)['planner']['config']
        assert saved['blocks']==[block for block in before if block['day']!=5]
        assert [(rule['frequency'],rule['weekdays']) for rule in saved['blackouts']]==[('once',[]),('weekly',[5])]
        chat(client,state,'What is my schedule?')
        assert model.contexts[1]['settings']['blocks']==saved['blocks']

@pytest.mark.parametrize('blackout',[
    {'frequency':'once','start_date':'2030-01-12'},
    {'frequency':'weekly','start_date':'2030-01-09','weekdays':[5],'start_time':'10:00','end_time':'12:00'},
    {'frequency':'weekly','start_date':'2030-01-09','weekdays':[5],'interval':2},
    {'frequency':'weekly','start_date':'2030-01-09','weekdays':[5],'end_date':'2030-01-19'},
    {'frequency':'weekly','start_date':'2030-01-19','weekdays':[5]},
])
def test_chat_preserves_recurring_study_blocks_for_blackouts_that_leave_some_saturdays_open(blackout):
    model=Scripted(chats=[{'reply':'Saved your blackout.','settings':{'blackouts':[blackout]}}])
    with client_for(model) as client:
        state=configure(client,extra_time=True)
        before=state['planner']['config']['blocks']
        state=chat(client,state,'Block out the time I mentioned on Saturday.')
        assert state['operation']['status']=='succeeded',state['operation']
        assert state['planner']['config']['blocks']==before

def test_chat_blackout_that_cannot_apply_changes_nothing_and_is_explained():
    rule={'frequency':'weekly','start_date':'2030-01-09','weekdays':[]}
    model=Scripted(chats=[{'reply':'Done.','settings':{'blackouts':[rule]}}])
    with client_for(model) as client:
        state=configure(client)
        before=state['planner']['config']
        state=chat(client,state,'Block out some weeks.')
        assert state['operation']['status']=='succeeded' and state['planner']['config']==before
        assert 'unchanged' in state['messages'][-1]['content']

@pytest.mark.parametrize('extra',[{'buffer_percent':20},{'checkin_day':4},{'checkin_time':'18:00'},{'blackout_dates':['2030-02-01']},{'unknown_setting':True},
    {'allow_overflow':True},{'overflow_start':'08:00'},{'overflow_end':'22:00'}])
def test_new_settings_requests_reject_retired_or_unknown_fields(extra):
    with client_for(Scripted()) as client:
        before=read(client)
        response=client.post('/api/v1/roadmaps/planner/config',headers=H,json={
            'expected_version':before['version'],'mutation_id':str(uuid4()),'config':settings(**extra)})
        assert response.status_code==422
        assert client.post('/api/v1/roadmaps/planner/runway',headers=H,json={'config':settings(**extra)}).status_code==422
        assert read(client)==before

def test_writes_are_rejected_for_stale_versions_and_other_operations():
    with client_for(Scripted()) as client:
        state=configure(client)
        response=client.post('/api/v1/roadmaps/planner/config',headers=H,json={'expected_version':state['version']-1,'mutation_id':str(uuid4()),'config':settings()})
        assert response.status_code==409
        response=client.post('/api/v1/roadmaps/planner/config',headers=H,json={'expected_version':state['version'],'mutation_id':str(uuid4()),'config':{**settings(),'time_zone':'Mars/Olympus'}})
        assert response.status_code==422

def test_saved_roadmap_stays_readable_and_progress_records_during_a_source_outage():
    class Unavailable(Sources):
        unavailable=False
        async def read(self,service,path,token,params=None):
            if self.unavailable and path.endswith('/context'):raise Problem('Source temporarily unavailable.',503,'upstream')
            return await super().read(service,path,token,params)
    sources=Unavailable();model=Scripted([draft()])
    with client_for(model,sources) as client:
        state=accepted(client);session=state['planner']['active']['assignments'][0]
        sources.unavailable=True
        state=read(client)
        assert state['context']['availability']=='unavailable' and state['planner']['active']
        state=post(client,'/assignments/status',state,assignment_id=session['id'],status='completed')
        assert state['planner']['active']['assignments'][0]['status']=='completed'
        response=client.post('/api/v1/roadmaps/messages',headers=H,json={'expected_version':state['version'],'mutation_id':str(uuid4()),'message':'Plan more.','allow_partial_assessment':False})
        assert response.status_code==503

def test_owner_isolation_for_settings_and_plans():
    sources=Sources();model=Scripted([draft()])
    with client_for(model,sources) as client:
        accepted(client)
        sources.owner='22222222-2222-4222-8222-222222222222'
        other=read(client)
        assert other['planner']['active'] is None and other['planner']['config_saved'] is False
        assert other['version']==0

def test_learning_steps_need_an_active_roadmap_and_make_no_upstream_or_model_calls():
    sources=Sources();model=Scripted([])
    with client_for(model,sources) as client:
        assert client.get('/api/v1/roadmaps/learning').status_code==401
        response=client.get('/api/v1/roadmaps/learning',headers=H);assert response.status_code==200,response.text
        assert response.json()=={'has_roadmap':False,'roadmap_id':None,'skills_total':0,'skills_started':0,'skills_done':0,'steps':[],'week_allowance':None}
    assert sources.reads==[] and sources.writes==[] and model.contexts==[]

def test_learning_steps_follow_the_active_roadmap_through_the_api():
    with client_for(Scripted([draft()])) as client:
        state=accepted(client);plan=state['planner']['active'];session=plan['assignments'][0]
        body=client.get('/api/v1/roadmaps/learning',headers=H).json()
        assert (body['has_roadmap'],body['roadmap_id'],body['skills_total'],body['skills_started'])==(True,plan['id'],1,0)
        assert body['steps'][0]['next_session']['id']==session['id'] and body['steps'][0]['state']=='not_started'
        post(client,'/assignments/status',state,assignment_id=session['id'],status='completed')
        body=client.get('/api/v1/roadmaps/learning',headers=H).json()
    step=body['steps'][0]
    assert (body['skills_started'],body['skills_done'],step['state'],step['sessions_completed'],step['next_session'])==(1,1,'done',1,None)

def test_learning_steps_report_each_skills_progress_in_priority_order():
    body=learning_view(learning_plan(),NOW)
    python,sql,rust=body['steps']
    assert [python['name'],sql['name'],rust['name']]==['Python','SQL','Rust']
    assert (body['skills_total'],body['skills_started'],body['skills_done'])==(3,2,0)
    assert (python['state'],python['sessions_total'],python['sessions_completed'],python['completed_minutes'],python['remaining_minutes'])==('in_progress',2,1,60,60)
    assert python['next_session']['task']=='Add a route.' and sql['next_session']['task']=='Write a join.'
    assert python['milestones']==['Build a Python API'] and rust['milestones']==[]
    assert (rust['state'],rust['sessions_total'],rust['next_session'])==('not_scheduled',0,None)
    LearningPlan.model_validate(body)

def test_a_passed_session_is_missed_rather_than_next():
    step=learning_view(learning_plan(),NOW+timedelta(days=30))['steps'][1]
    assert (step['name'],step['sessions_missed'],step['next_session'],step['state'])==('SQL',1,None,'in_progress')

@pytest.mark.parametrize('status',['pending','running'])
def test_a_running_evaluation_stops_generation_at_once(status):
    class Running(Sources):
        async def read(self,service,path,token,params=None):
            if path.endswith('/current'):return {'version':0,'ready':True,'result':None,'operation':{'status':status}}
            return await super().read(service,path,token,params)
    sources=Running();model=Scripted([draft()])
    with client_for(model,sources) as client:
        response=request(client,'/outlines/generate',configure(client))
        assert response.status_code==409 and response.json()['code']=='evaluation_running'
        assert read(client)['operation'] is None
    assert sources.writes==[] and model.contexts==[] and not any(path.endswith('/operation') for path in sources.reads)

def test_the_current_evaluation_is_sent_to_assessment_for_its_closing_plans():
    sources=Sources()
    model=Scripted([draft()])
    with client_for(model,sources) as client:
        state=generate(client,configure(client))
        assert state['operation']['status']=='succeeded'
    assert sources.plan_requests==[{'evaluation_id':'assessment1','evaluation_input_hash':'hash1'}]
    assert not any(path.endswith('/operation') for path in sources.reads)
    assert state['planner']['outline_active']['assessment']['skill_profile']==sources.result['skill_profile']

@pytest.mark.parametrize('kind',['outdated','legacy','unavailable'])
def test_unusable_saved_evaluation_never_starts_assessment_or_plan_model(kind):
    class NotCurrent(Sources):
        async def read(self,service,path,token,params=None):
            value=await super().read(service,path,token,params)
            if path.endswith('/current'):
                if kind=='legacy':value['result'].pop('skill_profile')
                else:value.update(stale=True,evaluation={'freshness':kind})
            return value
    sources=NotCurrent();model=Scripted([draft()])
    with client_for(model,sources) as client:
        response=request(client,'/outlines/generate',configure(client))
        assert response.status_code==409 and response.json()['code']=='assessment_required'
        assert read(client)['operation'] is None
    assert sources.writes==[] and model.contexts==[]

def test_preview_cannot_be_accepted_when_saved_evaluation_needs_an_update(legacy_previews):
    class EvaluationSource(Sources):
        freshness='current'
        async def read(self,service,path,token,params=None):
            value=await super().read(service,path,token,params)
            if path.endswith('/context'):value['evaluation']={'freshness':self.freshness}
            return value
    sources=EvaluationSource()
    with client_for(Scripted([draft(),draft()]),sources) as client:
        before=accepted(client)['planner']['active']
        state=generate(client,read(client))
        assert state['planner']['outline_candidate']
        sources.freshness='outdated'
        response=request(client,'/outlines/'+state['planner']['outline_candidate']['id']+'/accept',state)
        assert response.status_code==409 and response.json()['code']=='assessment_required'
        state=read(client)
        assert state['planner']['outline_candidate'] and state['planner']['active']==before

def test_a_restart_turns_old_blackout_dates_into_rules_without_a_settings_change():
    store=CleanableStore();model=Scripted([draft()])
    with restarted(store,model) as client:
        accepted(client)
    row=store.data[OWNER]
    for section in (row['planner'],row['planner']['active'],row['planner']['outline_active']):
        config=section['config']
        config['blackout_dates']=[rule['start_date'] for rule in config.pop('blackouts')]
    with restarted(store,model) as client:
        assert 'blackout_dates' not in store.data[OWNER]['planner']['config']
        state=read(client)
        assert state['planner']['config']['blackouts'][0]['start_date']=='2030-01-12'
        assert 'settings' not in {s['kind'] for s in state['planner']['signals']}

def learning_plan():
    def session(key,**changes):return {**assignment(key,**changes),'id':key,'status':changes.get('status','scheduled')}
    return {'id':'plan1','config':settings(),'gaps':[gap('sql',name='SQL',priority=2),gap('python'),gap('rust',name='Rust',status='unknown',priority=3)],
        'milestones':[{**milestone(gap_ids=['python','sql']),'id':'m1'}],
        'assignments':[session('a1',status='completed'),session('a2',gap_id='sql',date='2030-01-14',task='Write a join.'),session('a3',gap_id='python',date='2030-01-15',task='Add a route.')]}


def allowance(client):
    return client.get('/api/v1/roadmaps/learning',headers=H).json()['week_allowance']

def test_premium_learning_plan_has_no_week_allowance():
    model=Scripted([long_draft()],weeks=later_weeks())
    with client_for(model,sources=Sources('premium')) as client:
        accepted(client)
        assert allowance(client) is None


def test_free_allowance_tracks_the_open_window_and_next_singapore_month():
    clock=Clock(datetime(2029,12,31,15,59,59,tzinfo=timezone.utc))
    model=Scripted([long_draft()],weeks=later_weeks())
    with client_for(model,sources=Sources('free'),clock=clock) as client:
        assert allowance(client) is None and read(client)['planner']['week_allowance'] is None
        state=accepted(client)
        assert len(model.sent('WeekDraft'))==1
        assert 'free_week_available' not in state['planner']
        expected={'week_tokens':0,'premium_acc_access':None,'next_token_at':'2029-12-31T16:00:00Z','needs_token':False}
        assert state['planner']['week_allowance']==allowance(client)==expected
        clock.now=NOW
        state=read(client)
        expected['next_token_at']='2030-01-31T16:00:00Z'
        assert state['planner']['week_allowance']==allowance(client)==expected
        assert state['planner']['week_planning']['reason']=='starter_week'
        second=next_window(client,clock)
        assert second['operation']['status']=='succeeded',second['operation']
        clock.now=RESET_DAY+timedelta(days=7)
        expected['needs_token']=True
        state=read(client)
        assert state['planner']['week_allowance']==allowance(client)==expected
        denied=request(client,'/weeks/generate',state,week_start='2030-01-21')
        assert denied.status_code==429 and denied.json()['code']=='roadmap_monthly_allowance'
        assert len(model.sent('WeekDraft'))==2


def free_extra_week(sources,later_drafts=1):
    clock=Clock(datetime(2029,12,31,15,59,59,tzinfo=timezone.utc))
    extra=lambda context:week_draft([task('t1','Write a health check'),task('t2','Add request logging'),task('t3','Document the endpoints')],carryover=carry_all('defer')(context))
    model=Scripted([long_draft()],weeks=later_weeks()+[extra]*later_drafts)
    client=client_for(model,sources=sources,clock=clock)
    return client,clock

def before_third_week(client,clock,**config):
    accepted(client,**config);accept_week(client,next_window(client,clock));clock.now=RESET_DAY+timedelta(days=7)
    return read(client)

@pytest.mark.parametrize('balance',[0,2])
def test_free_week_inside_access_is_capped_and_the_remaining_dates_form_the_next_window(balance):
    sources=Sources('free');sources.week_tokens=balance;sources.premium_acc_access='2030-01-26'
    client,clock=free_extra_week(sources)
    with client:
        state=before_third_week(client,clock)
        saved=client.app.state.store.data[OWNER]['planner']
        saved.update(first_outline_month='2030-01',extra_week_month='2030-01')
        assert state['planner']['week_planning']['end_date']=='2030-01-25'
        assert allowance(client)=={'week_tokens':balance,'premium_acc_access':'2030-01-26','next_token_at':'2030-01-31T16:00:00Z','needs_token':False}
        extra=plan_week(client,state,'2030-01-21')
        assert extra['operation']['status']=='succeeded',extra['operation']
        assert sources.spends==[] and WEEK_TOKEN_SPEND not in sources.writes
        block=published_week(extra,'2030-01-21')
        assert (block['start_date'],block['end_exclusive'])==('2030-01-23','2030-01-26')
        assert block['tasks'] and all('2030-01-23'<=slot['date']<'2030-01-26' for t in block['tasks'] for slot in t['schedule'])
        clock.now=RESET_DAY+timedelta(days=10)
        remaining=read(client)['planner']
        assert (remaining['week_planning']['week_start'],remaining['week_planning']['start_date'])==('2030-01-26','2030-01-26')
        assert remaining['week_allowance']['needs_token'] and remaining['week_allowance']['week_tokens']==balance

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

def test_a_week_token_already_spent_elsewhere_fails_with_the_monthly_allowance(legacy_previews):
    sources=Sources('free')
    client,clock=free_extra_week(sources)
    with client:
        state=before_third_week(client,clock)
        sources.week_tokens=1;sources.spend_conflict=True
        assert request(client,'/weeks/generate',state,week_start='2030-01-21',confirm_token=True).status_code==202
        failed=finish(client)
        assert failed['operation']['status']=='failed' and failed['operation']['error']['code']=='roadmap_monthly_allowance'
        assert failed['planner']['week_candidate'] is None and sources.spends==[] and WEEK_TOKEN_SPEND in sources.writes

def test_a_legacy_spend_receipt_cannot_unlock_a_week(legacy_previews):
    sources=Sources('free');sources.week_tokens=1
    client,clock=free_extra_week(sources)
    with client:
        state=before_third_week(client,clock)
        mutation_id=str(uuid4())
        candidate_id=uuid5(NAMESPACE_URL,mutation_id+':week')
        sources.spends.append('roadmap-week:'+str(candidate_id))
        body={'expected_version':state['version'],'mutation_id':mutation_id,'week_start':'2030-01-21','confirm_token':True}
        assert client.post(PREFIX+'/weeks/generate',headers=H,json=body).status_code==202
        failed=finish(client)
        assert failed['operation']['status']=='failed' and failed['operation']['error']['code']=='roadmap_monthly_allowance'
        assert failed['planner']['week_candidate'] is None and failed['planner']['week_blocks']==state['planner']['week_blocks']
        assert sources.week_tokens==1 and sources.writes.count(WEEK_TOKEN_SPEND)==1

def test_retry_after_losing_the_spend_response_can_publish_with_zero_tokens(legacy_previews):
    sources=Sources('free')
    client,clock=free_extra_week(sources,later_drafts=2)
    with client:
        state=before_third_week(client,clock)
        sources.week_tokens=1;sources.lose_spend_response=True
        body={'expected_version':state['version'],'mutation_id':str(uuid4()),'week_start':'2030-01-21','confirm_token':True}
        assert client.post(PREFIX+'/weeks/generate',headers=H,json=body).status_code==202
        failed=finish(client)
        assert failed['operation']['status']=='failed' and failed['planner']['week_candidate'] is None
        assert sources.week_tokens==0
        assert client.post(PREFIX+'/weeks/generate',headers=H,json=body).status_code==202
        retried=finish(client)
        assert retried['operation']['status']=='succeeded',retried['operation']
        assert sources.spends==['roadmap-week:'+retried['planner']['week_candidate']['id']]
        assert sources.writes.count(WEEK_TOKEN_SPEND)==1 and allowance(client)['premium_acc_access']=='2030-01-30'

@pytest.mark.parametrize('plan',['free','premium'])
def test_starter_and_premium_weeks_never_spend_a_bought_week(plan):
    sources=Sources(plan);sources.week_tokens=3
    client,clock=free_extra_week(sources)
    with client:
        accepted(client);accept_week(client,next_window(client,clock))
        if plan=='premium':
            later=next_window(client,clock,RESET_DAY+timedelta(days=7),'2030-01-21')
            assert later['operation']['status']=='succeeded',later['operation']
        assert sources.spends==[] and WEEK_TOKEN_SPEND not in sources.writes
