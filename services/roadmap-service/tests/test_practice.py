import asyncio
import copy
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from elo_shared.runtime import MemoryStore, Problem, digest
from elo_shared.skills import normalize, resolve
from planner_fixtures import NOW, OWNER, assessment, assignment, closing_plan, draft
from test_backend_review import saved_task, week_errors
from test_planner_flow import (H, PREFIX, RESET_DAY, Clock, Scripted, Sources, accept_outline, accept_week, accepted, configure, finish, generate,
    learning_plan, long_draft, next_window, objectives, parts, plan_week, post, read, request, task, week_draft)
from app.main import create_app
from app.planning.practice import practice_totals
from app.schemas.weeks import WeekTask

PRACTICE='/internal/v1/assessments/skill-practice'
PYTHON,GIT=resolve('Python'),resolve('Git')
GAINS=[{'skill':'python','points':0.2},{'skill':'Git','points':0.05}]
def total(name,points,completed_tasks=1):
    return {'name':name,'canonical_skill_id':resolve(name),'points':points,'completed_tasks':completed_tasks}
def stored_digest(skills):
    ordered=sorted(skills,key=lambda skill:skill['canonical_skill_id'] or normalize(skill['name']))
    return digest(ordered) if ordered else None

class Assessment(Sources):
    def __init__(self):
        super().__init__();self.practice=[];self.posts=[];self.problem=None;self.lost=None;self.supported=True;self.unavailable=False
    async def read(self,service,path,token,params=None):
        if path.endswith('/context') and self.unavailable:raise Problem('Unavailable.',503,'upstream')
        result=await super().read(service,path,token,params)
        if path.endswith('/context') and self.supported:
            points={skill['name']:skill['points'] for skill in self.practice}
            result['practice_digest']=stored_digest(self.practice) if self.ready else None
            result['skill_levels']=[{'name':name,'canonical_skill_id':resolve(name),'level':level+points.get(name,0),'assessed_level':level,'practice_points':points.get(name,0),
                'next_step':None,'target':target} for name,level,target in (('Python',4.0,7.0),('Git',6.0,None),('Juggling',2.0,None))] if self.ready else None
        return result
    async def write(self,service,path,token,body):
        if path!=PRACTICE:return await super().write(service,path,token,body)
        assert service=='assessment' and set(body)=={'expected_digest','skills'}
        for skill in body['skills']:
            assert set(skill)=={'name','canonical_skill_id','points','completed_tasks'}
            assert isinstance(skill['points'],float) and 0<skill['points']<=1000 and skill['completed_tasks']>=1
        self.posts.append(copy.deepcopy(body))
        if self.problem:raise self.problem
        if body['expected_digest']!=stored_digest(self.practice):raise Problem('The selected inputs changed.',409,'inputs_changed')
        self.practice=copy.deepcopy(body['skills'])
        if self.lost:raise self.lost
        return {'digest':stored_digest(self.practice)}

def harness(sources,*plans,weeks=(),clock=None,store=None):
    model=Scripted(list(plans),weeks=list(weeks))
    return model,TestClient(create_app(store or MemoryStore(),sources,model,clock=clock or (lambda:NOW)))
def gained(points=GAINS,**changes):
    return assignment(skill_gains=points,**changes)
def gains_of(row):
    return [(gain['name'],gain['canonical_skill_id'],gain['points']) for gain in row['skill_gains']]
def saved(state,title=None):
    return next(t for t in state['planner']['active']['editable_tasks'] if title in (None,t['title']))
def tick(client,state,item=None,status='completed'):
    return post(client,'/tasks/status',state,task_id=(item or saved(state))['id'],status=status)

def test_a_generated_task_carries_its_gains_through_publication_and_session_rows():
    sources=Assessment();model,client=harness(sources,draft(assignments=[gained()]))
    expected=[('Python',PYTHON,0.2),('Git',GIT,0.05)]
    with client:
        state=generate(client,configure(client));assert state['operation']['status']=='succeeded',state['operation']
        assert gains_of(saved(state))==expected
        row=state['planner']['active_sessions'][0]
        assert gains_of(row)==expected and [(s['name'],s['gap_id']) for s in row['skills']]==[('Python','python'),('Git',None)]
        assert [(g['level'],g['target'],g['projected_level']) for g in row['skill_gains']]==[(4,7,4.2),(6,None,6.05)]
        assert sources.posts==[]
        sent=model.sent('WeekDraft')[0]
        assert sent['skills']==['Python','Git']
        assert sent['skill_levels']==[{'name':'Python','level':4.0,'target':7.0},{'name':'Git','level':6.0,'target':None}]

def test_session_projections_handle_unrated_skills_and_cap_scores():
    class ProjectionAssessment(Assessment):
        async def read(self,service,path,token,params=None):
            result=await super().read(service,path,token,params)
            if path.endswith('/context') and result.get('skill_levels'):
                result['skill_levels']=[{'name':'Python','canonical_skill_id':PYTHON,'level':9.95,'target':7}]
            return result

    sources=ProjectionAssessment();_,client=harness(sources,draft(assignments=[gained()]))
    with client:
        state=generate(client,configure(client))
        gains=state['planner']['active_sessions'][0]['skill_gains']
        assert [(g['level'],g['projected_level']) for g in gains]==[(9.95,10),(None,1.05)]
        done=tick(client,state)
        assert all(g['projected_level'] is None for g in done['planner']['active_sessions'][0]['skill_gains'])
        sources.unavailable=True
        unavailable=read(client)['planner']['active_sessions'][0]['skill_gains']
        assert all(g['level'] is None and g['projected_level'] is None for g in unavailable)

def test_layered_steps_drive_week_gains_and_confirmed_evidence():
    class LayeredAssessment(Assessment):
        async def read(self,service,path,token,params=None):
            if service=='profile':return {'version':0}
            return await super().read(service,path,token,params)

        async def write(self,service,path,token,body):
            if service=='profile':
                self.evidence.append(body)
                return {'version':1}
            return await super().write(service,path,token,body)

    sources=LayeredAssessment();sources.evidence=[]
    functions={'item_id':'sub-1','ref':'job:python/sub-1','name':'Functions','canonical_skill_id':None,'importance':'essential',
        'weight':0.5,'required_score':6,'demonstrated_score':2.0,'gap_priority':2.0,'profile_skills':[]}
    testing_skill={'item_id':'sub-2','ref':'job:python/sub-2','name':'Testing','canonical_skill_id':resolve('Testing'),'importance':'important',
        'weight':0.3333,'required_score':5,'demonstrated_score':4.0,'gap_priority':0.3333,'profile_skills':[]}
    met={'item_id':'sub-3','ref':'job:python/sub-3','name':'Conditionals','canonical_skill_id':None,'importance':'supporting',
        'weight':0.1667,'required_score':4,'demonstrated_score':4.0,'gap_priority':0.0,'profile_skills':[]}
    assert testing_skill['canonical_skill_id']
    sub_skills=[met,testing_skill,functions]
    sources.result['job_skill_gaps'][0].update(importance_points=3,sub_skills=sub_skills)
    step=sources.plans[0]['steps'][0]
    sources.plans[0]['steps']=[
        {**step,'id':'testing','sub_skill':'Testing','title':'Test a Python command','tasks':[{**step['tasks'][0],'id':'t2'}]},
        {**step,'id':'functions','sub_skill':'Functions','title':'Implement two Python functions'}]

    def outline_with_reversed_briefs(context):
        output=draft()
        output['weeks']=objectives(output,context)
        for brief in output['weeks']:
            brief['items'].reverse()
        return output

    def plan_week_from_brief(context,wrong_gain=False):
        tasks=[]
        for index,item in enumerate(context['brief']['items']):
            name=item['sub_skill']
            gain='Python' if wrong_gain and name=='Functions' else name
            tasks.append(task(f'a{index}',item['title'],item['minutes'],brief_item_id=item['id'],skill_gains=[{'skill':gain,'points':0.2}]))
        return week_draft(tasks)

    model,client=harness(sources,outline_with_reversed_briefs,weeks=[lambda ctx:plan_week_from_brief(ctx,wrong_gain=True),plan_week_from_brief])
    with client:
        state=accepted(client)
        outline=model.sent('OutlineDraft')[0]['closing_plans'][0]
        assert [step['sub_skill'] for step in outline['steps']]==['Functions','Testing']
        assert [skill['name'] for skill in outline['sub_skills']]==['Functions','Testing']
        assert [skill['gap_priority'] for skill in outline['sub_skills']]==[2.0,0.3333]
        first,correction=model.sent('WeekDraft')
        assert [step['sub_skill'] for step in first['closing_plans'][0]['steps']]==['Functions','Testing']
        assert [(item['sub_skill'],item['gap_priority']) for item in first['brief']['items']]==[('Functions',2.0),('Testing',0.3333)]
        assert first['closing_plans'][0]['sub_skills']==outline['sub_skills']
        assert 'Conditionals' in first['skills']
        assert any("must include 'Functions'" in message for message in correction['validation_errors'])

        active=state['planner']['active']
        assert active['assessment']['job_skill_gaps'][0]['sub_skills']==sub_skills
        assert active['closing_plans'][0]['steps'][1]['sub_skill']=='Testing'
        testing_task=saved(state,'Test a Python command')
        assert testing_task['skill_gains']==[{'name':'Testing','canonical_skill_id':testing_skill['canonical_skill_id'],'gap_id':'python','points':0.2}]
        assert saved(state,'Implement two Python functions')['skill_gains']==[{'name':'Functions','canonical_skill_id':None,'gap_id':'python','points':0.2}]
        state=post(client,'/tasks/status',state,task_id=testing_task['id'],status='completed',evidence_note='A passing command test.')
        assert sources.practice==[total('Testing',0.2)]
        proposals=client.get(PREFIX+'/evidence-proposals',headers=H).json()['items']
        assert [proposal['name'] for proposal in proposals]==['Testing']
        assert sources.evidence==[]
        proposal=proposals[0]
        post(client,'/evidence-proposals/'+proposal['id']+'/confirm',state,expected_declarations_version=0,proposal_hash=proposal['proposal_hash'])
        assert [entry['name'] for entry in sources.evidence]==['Testing']

def test_one_operation_creation_saves_the_gains():
    sources=Assessment();_,client=harness(sources,draft(assignments=[gained()]))
    with client:
        response=request(client,'/outlines/generate',configure(client),auto_accept=True);assert response.status_code==202,response.text
        state=finish(client);assert state['operation']['status']=='succeeded',state['operation']
        assert gains_of(saved(state))==[('Python',PYTHON,0.2),('Git',GIT,0.05)]

def test_a_task_split_into_sessions_shows_its_total_on_each_and_counts_once():
    sources=Assessment();_,client=harness(sources,draft(assignments=[gained(duration_minutes=40),assignment('a2',title='Read the docs',task='Read.',duration_minutes=30,skill_gains=[{'skill':'Python','points':0.1}])]))
    with client:
        state=accepted(client,preferred_session_minutes=40,break_minutes_per_hour=0)
        state=post(client,'/tasks/edit',state,task_id=saved(state,'Write one tested endpoint')['id'],changes={'estimated_minutes':80,'schedule':[
            {'date':'2030-01-10','start_time':'19:00','duration_minutes':40},{'date':'2030-01-11','start_time':'19:00','duration_minutes':40}]})
        rows=[row for row in state['planner']['active_sessions'] if row['title']=='Write one tested endpoint']
        assert len(rows)==2 and all(gains_of(row)==[('Python',PYTHON,0.2),('Git',GIT,0.05)] for row in rows)
        tick(client,state)
        assert sources.practice==sorted([total('Python',0.2),total('Git',0.05)],key=lambda s:s['canonical_skill_id'])

def test_completing_posts_the_totals_and_unticking_removes_them():
    sources=Assessment();_,client=harness(sources,draft(assignments=[gained()]))
    with client:
        state=accepted(client)
        state=tick(client,state)
        expected=sorted([total('Python',0.2),total('Git',0.05)],key=lambda s:s['canonical_skill_id'])
        assert sources.posts==[{'expected_digest':None,'skills':expected}] and sources.practice==expected
        assert state['context']['practice_digest']==stored_digest(expected)
        assert state['context']['skill_levels'][0]['level']==4.2
        state=tick(client,state,status='in_progress')
        assert sources.posts[1:]==[{'expected_digest':stored_digest(expected),'skills':[]}] and sources.practice==[]
        assert state['context']['skill_levels'][0]['level']==4.0
        read(client);assert len(sources.posts)==2

def test_the_compatible_session_status_route_posts_too():
    sources=Assessment();_,client=harness(sources,draft(assignments=[gained([{'skill':'Python','points':0.2}])]))
    with client:
        state=accepted(client)
        post(client,'/assignments/status',state,assignment_id=state['planner']['active_sessions'][0]['id'],status='completed')
        assert sources.practice==[total('Python',0.2)]

def test_points_of_several_tasks_add_up_for_each_skill():
    items=[gained([{'skill':'Python','points':0.1},{'skill':'Git','points':0.07}],key='a1',title='First',duration_minutes=40),
        gained([{'skill':'Python','points':0.2}],key='a2',title='Second',duration_minutes=40)]
    sources=Assessment();_,client=harness(sources,draft(assignments=items))
    with client:
        state=accepted(client,break_minutes_per_hour=0)
        state=tick(client,state,saved(state,'First'));state=tick(client,state,saved(state,'Second'))
        assert {s['name']:(s['points'],s['completed_tasks']) for s in sources.practice}=={'Python':(0.3,2),'Git':(0.07,1)}
        assert sources.posts[-1]['skills']==sorted(sources.practice,key=lambda s:s['canonical_skill_id'])

@pytest.mark.parametrize('problem',[Problem('Unavailable.',503,'upstream'),Problem('Changed.',409,'inputs_changed')])
def test_a_failed_sync_keeps_the_tick_and_heals_on_the_next_read(problem):
    sources=Assessment();_,client=harness(sources,draft(assignments=[gained([{'skill':'Python','points':0.2}])]))
    with client:
        state=accepted(client);sources.problem=problem
        state=tick(client,state)
        assert saved(state)['status']=='completed' and sources.practice==[] and len(sources.posts)==1
        state=read(client)
        assert saved(state)['status']=='completed' and len(sources.posts)==2
        sources.problem=None
        state=read(client)
        assert sources.practice==[total('Python',0.2)] and state['context']['skill_levels'][0]['level']==4.2
        read(client);assert len(sources.posts)==3

def test_a_stored_write_whose_response_was_lost_is_not_repeated():
    sources=Assessment();_,client=harness(sources,draft(assignments=[gained([{'skill':'Python','points':0.2}])]))
    with client:
        state=accepted(client);sources.lost=Problem('Unavailable.',503,'upstream')
        tick(client,state)
        assert sources.practice==[total('Python',0.2)]
        sources.lost=None;state=read(client)
        assert len(sources.posts)==1 and state['context']['skill_levels'][0]['level']==4.2

@pytest.mark.parametrize('first_writer_wins',[True,False])
def test_overlapping_completions_converge_without_losing_either_task(first_writer_wins):
    items=[gained([{'skill':'Python','points':0.1}],key='a1',title='First',duration_minutes=40),
        gained([{'skill':'Python','points':0.2}],key='a2',title='Second',duration_minutes=40)]
    sources=Assessment();store=MemoryStore();_,client=harness(sources,draft(assignments=items),store=store)
    reached=[Event(),Event()];release=[Event(),Event()];write=sources.write

    async def delayed(service,path,token,body):
        if path==PRACTICE and not all(event.is_set() for event in reached):
            index=body['skills'][0]['completed_tasks']-1
            reached[index].set()
            assert await asyncio.to_thread(release[index].wait,5)
        return await write(service,path,token,body)
    sources.write=delayed

    with client,ThreadPoolExecutor(max_workers=2) as pool:
        state=accepted(client,break_minutes_per_hour=0)
        first=pool.submit(tick,client,state,saved(state,'First'))
        assert reached[0].wait(5)
        committed=store.load(OWNER)
        assert committed['planner']['active']['editable_tasks'][0]['status']=='completed'
        second=pool.submit(tick,client,committed,saved(state,'Second'))
        assert reached[1].wait(5)
        winner,loser=(0,1) if first_writer_wins else (1,0)
        pending=[first,second]
        release[winner].set();pending[winner].result(timeout=5)
        release[loser].set();pending[loser].result(timeout=5)
        assert sources.practice==([total('Python',0.1)] if first_writer_wins else [total('Python',0.3,2)])
        current=read(client)
        assert all(t['status']=='completed' for t in current['planner']['active']['editable_tasks'])
        assert current['context']['skill_levels'][0]['level']==4.3
        assert sources.practice==[total('Python',0.3,2)]
        assert len(sources.posts)==(3 if first_writer_wins else 2)


def test_retrying_a_completed_mutation_reconciles_an_unsent_update():
    sources=Assessment();_,client=harness(sources,draft(assignments=[gained([{'skill':'Python','points':0.2}])]))
    with client:
        state=accepted(client);sources.problem=Problem('Unavailable.',503,'upstream')
        payload={'expected_version':state['version'],'mutation_id':str(uuid4()),'task_id':saved(state)['id'],'status':'completed'}
        first=client.post(PREFIX+'/tasks/status',headers=H,json=payload)
        assert first.status_code==200 and sources.practice==[]
        sources.problem=None
        retry=client.post(PREFIX+'/tasks/status',headers=H,json=payload)
        assert retry.status_code==200 and retry.json()['version']==first.json()['version']
        assert retry.json()['context']['skill_levels'][0]['level']==4.2
        assert sources.practice==[total('Python',0.2)]


def test_a_revoked_session_is_reported_after_the_tick_is_saved():
    sources=Assessment();_,client=harness(sources,draft(assignments=[gained()]))
    with client:
        state=accepted(client);sources.problem=Problem('Sign in.',401,'session')
        assert request(client,'/tasks/status',state,task_id=saved(state)['id'],status='completed').status_code==401
        sources.problem=None
        assert saved(read(client))['status']=='completed' and sources.practice

@pytest.mark.parametrize('condition',['older_assessment','not_ready','unavailable'])
def test_nothing_is_written_until_assessment_reports_a_digest_for_ready_inputs(condition):
    sources=Assessment();_,client=harness(sources,draft(assignments=[gained()]))
    with client:
        state=accepted(client)
        if condition=='older_assessment':sources.supported=False
        elif condition=='not_ready':sources.ready=False
        else:sources.unavailable=True
        assert saved(tick(client,state))['status']=='completed'
        read(client)
        assert sources.posts==[]
        sources.supported=True;sources.ready=True;sources.unavailable=False
        read(client);assert len(sources.posts)==1 and sources.practice

def test_a_stored_set_without_a_roadmap_is_cleared():
    sources=Assessment();sources.practice=[total('Python',0.2)];_,client=harness(sources)
    with client:
        read(client);assert sources.practice==[] and len(sources.posts)==1

@pytest.mark.parametrize('minutes,points',[(60,0.1),(45,0.08),(10,0.05),(400,0.5)])
def test_a_users_own_task_adds_default_points_to_its_chosen_skills(minutes,points):
    sources=Assessment();_,client=harness(sources,draft(assignments=[gained()]))
    with client:
        state=post(client,'/sessions/add',accepted(client),session={'title':'Practise Git','date':'2030-01-13','start_time':None,'duration_minutes':minutes,'skills':['Git']})
        row=next(r for r in state['planner']['active_sessions'] if r['origin']=='user')
        assert gains_of(row)==[('Git',GIT,points)]
        tick(client,state,saved(state,'Practise Git'))
        assert sources.practice==[total('Git',points)]

def test_a_task_without_planned_gains_uses_its_linked_skill_and_keeps_it_when_anytime_removed_or_replanned():
    sources=Assessment();store=MemoryStore();_,client=harness(sources,long_draft(assignments=[gained()]),draft(assignments=[]),store=store)
    with client:
        state=accepted(client)
        item=store.data[OWNER]['planner']['active']['editable_tasks'][0]
        item.pop('skill_gains');item['source_assignment']['gap_id']='python'
        state=read(client)
        assert gains_of(state['planner']['active_sessions'][0])==[('Python',PYTHON,0.1)]
        state=post(client,'/sessions/save',state,session_id=state['planner']['active_sessions'][0]['id'],changes={'start_time':None})
        assert gains_of(state['planner']['active_sessions'][0])==[('Python',PYTHON,0.1)]
        state=tick(client,state);assert sources.practice==[total('Python',0.1)]
        state=post(client,'/tasks/remove',state,task_id=saved(state)['id'])
        assert sources.practice==[total('Python',0.1)]
        sources.hash='hash2';sources.result=assessment('hash2');sources.result['id']='assessment2'
        state=accept_outline(client,generate(client,state))
        assert state['planner']['active']['assessment_hash']=='hash2' and sources.practice==[total('Python',0.1)]

def test_saved_plans_from_before_editable_tasks_use_the_default_for_finished_sessions():
    plan={**learning_plan(),'assessment_id':'assessment1','assessment_hash':'hash1'};plan['assignments'][0]['gap_id']='python'
    for gap_item in plan['gaps']:gap_item['requirement_ref']='job:'+gap_item['id']
    before=copy.deepcopy(plan)
    assert practice_totals(plan)==[total('Python',0.1)] and plan==before

def test_only_confirmed_completions_count():
    plan={**learning_plan(),'editable_tasks':[saved_task(skills=[{'name':'Python','canonical_skill_id':PYTHON,'gap_id':None}],**changes) for changes in (
        {'status':'completed'},{'status':'completed','definition_review_required':True},{'status':'in_progress'},{'status':'completed','removed':True},
        {'status':'completed','source_assignment':{'kind':'diagnostic'}})]}
    assert practice_totals(plan)==[total('Python',0.2,2)]
    assert practice_totals(None)==[]

def test_editing_skills_keeps_planned_points_and_gives_new_skills_the_default():
    sources=Assessment();sources.plans=[closing_plan(),closing_plan('job:sql','SQL',priority=2)]
    later={'title':'SQL joins','gap_ids':['sql'],'reason':'After the target.','estimated_minutes':60}
    _,client=harness(sources,draft(beyond_deadline=[later],assignments=[gained()]))
    with client:
        state=accepted(client);row=state['planner']['active_sessions'][0]
        state=post(client,'/sessions/save',state,session_id=row['id'],changes={'skills':['Python','SQL']})
        assert gains_of(state['planner']['active_sessions'][0])==[('Python',PYTHON,0.2),('SQL',resolve('SQL'),0.1)]
        state=post(client,'/sessions/save',state,session_id=row['id'],changes={'skills':['Git']})
        assert gains_of(state['planner']['active_sessions'][0])==[('Git',GIT,0.05)]
        state=tick(client,state);assert sources.practice==[total('Git',0.05)]
        state=post(client,'/sessions/save',state,session_id=row['id'],changes={'skills':[]})
        assert state['planner']['active_sessions'][0]['skill_gains']==[] and sources.practice==[]

def test_an_unchanged_skill_selection_is_not_an_edit():
    sources=Assessment();_,client=harness(sources,draft(assignments=[gained()]))
    with client:
        state=accepted(client)
        state=post(client,'/sessions/save',state,session_id=state['planner']['active_sessions'][0]['id'],changes={'skills':['Python','Git']})
        assert saved(state)['skills'] is None and saved(state)['overrides']==[]

def test_changing_what_done_means_holds_the_points_until_it_is_confirmed_again():
    sources=Assessment();_,client=harness(sources,draft(assignments=[gained([{'skill':'Python','points':0.2}])]))
    with client:
        state=tick(client,accepted(client));assert sources.practice==[total('Python',0.2)]
        state=post(client,'/tasks/edit',state,task_id=saved(state)['id'],changes={'completion_outcome':'Two endpoint tests pass.'})
        assert sources.practice==[]
        tick(client,state);assert sources.practice==[total('Python',0.2)]

def test_a_split_task_divides_its_planned_points_by_minutes(legacy_previews):
    clock=Clock();first=gained([{'skill':'Python','points':0.3},{'skill':'Git','points':0.01}],duration_minutes=60)
    split=lambda context:week_draft([*parts('b1','Add a second endpoint',260)],carryover=[{'task_id':context['progress']['unfinished'][0]['task_id'],'action':'split','minutes':25,'reason':'Finish the first part.'}])
    sources=Assessment();_,client=harness(sources,long_draft(assignments=[first]),weeks=[week_draft([first]),split],clock=clock)
    with client:
        accepted(client);state=next_window(client,clock);assert state['operation']['status']=='succeeded',state['operation']
        preview=[row for row in state['planner']['preview_sessions'] if row['title']==first['title']]
        assert [gains_of(row) for row in preview]==[[('Python',PYTHON,0.12)]]
        state=accept_week(client,state)
        pieces=sorted((t for t in state['planner']['active']['editable_tasks'] if t['title']==first['title']),key=lambda t:t['estimated_minutes'])
        assert [(t['estimated_minutes'],gains_of(t)) for t in pieces]==[(25,[('Python',PYTHON,0.12),('Git',GIT,0)]),(35,[('Python',PYTHON,0.18),('Git',GIT,0.01)])]
        state=tick(client,state,pieces[0])
        assert {s['name']:s['points'] for s in sources.practice}=={'Python':0.12}
        tick(client,state,pieces[1])
        assert {s['name']:s['points'] for s in sources.practice}=={'Python':0.3,'Git':0.01}

def test_a_revised_week_replaces_untouched_tasks_with_the_new_gains():
    clock=Clock();sources=Assessment()
    weeks=[week_draft([assignment()]),lambda context:week_draft([*parts('b1','Add validation',220,skill_gains=GAINS)],carryover=[{'task_id':t['task_id'],'action':'carry','reason':'Continue.'} for t in context['progress']['unfinished']]),
        week_draft([*parts('c1','Write request validation',220,skill_gains=[{'skill':'Git','points':0.4}])])]
    _,client=harness(sources,long_draft(),weeks=weeks,clock=clock)
    with client:
        accepted(client);state=accept_week(client,next_window(client,clock))
        assert gains_of(saved(state,'Add validation (Part 1 of 4)'))==[('Python',PYTHON,0.2),('Git',GIT,0.05)]
        state=plan_week(client,state,'2030-01-14',revision=True);assert state['operation']['status']=='succeeded',state['operation']
        state=accept_week(client,state)
        assert gains_of(saved(state,'Write request validation (Part 1 of 4)'))==[('Git',GIT,0.4)]
        assert all(not t['title'].startswith('Add validation') for t in state['planner']['active']['editable_tasks'])

def drafted(gains,**changes):
    return week_draft([task('a','Build the expense API',280,skill_gains=gains,**changes)])

@pytest.mark.parametrize('output,message',[
    (drafted([]),"Task 'a' needs skill_gains"),
    (drafted([{'skill':'Juggling','points':0.1}]),"names the skill 'Juggling' in skill_gains, which is not in skills"),
    (drafted([{'skill':'Python','points':0.1},{'skill':'  PYTHON ','points':0.2}]),'more than once in skill_gains'),
    (drafted([{'skill':'Python','points':0.1}],kind='diagnostic',gap_id='python'),'is a diagnostic, which adds no points'),
])
def test_week_validation_explains_unusable_gains(output,message):
    errors=week_errors(output)
    assert sum(message in error for error in errors)==1,errors

def test_valid_gains_and_diagnostics_without_gains_pass_validation():
    assert week_errors(drafted([{'skill':'python','points':1.0}]))==[]
    assert not any('skill_gains' in error for error in week_errors(drafted([],kind='diagnostic',gap_id='python')))

def test_a_rejected_week_is_sent_back_with_the_skill_errors_until_they_are_fixed():
    sources=Assessment();model,client=harness(sources,draft(),weeks=[week_draft([assignment(skill_gains=[])]),week_draft([gained()])])
    with client:
        state=generate(client,configure(client));assert state['operation']['status']=='succeeded',state['operation']
        assert 'needs skill_gains' in model.sent('WeekDraft')[1]['validation_errors'][0]
        assert len(saved(state)['skill_gains'])==2

@pytest.mark.parametrize('gains',[[{'skill':'Python','points':0}],[{'skill':'Python','points':1.01}],[{'skill':'Python','points':'0.1'}],[{'skill':'Python','points':True}],
    [{'skill':name,'points':0.1} for name in 'abcde']])
def test_drafted_gains_are_bounded(gains):
    with pytest.raises(ValidationError):WeekTask.model_validate(drafted(gains)['tasks'][0])
