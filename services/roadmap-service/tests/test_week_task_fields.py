"""The week agent's task categories, outcomes, steps, prerequisites and repeats, the feel rating and task re-planning."""
from datetime import timedelta
from uuid import uuid4
import pytest
from pydantic import ValidationError
from planner_fixtures import assignment
from app.schemas.weeks import WeekTask
from test_planner_flow import (H, PREFIX, RESET_DAY, Clock, Scripted, Sources, accept_week, accepted, carry_all, client_for, finish, free_extra_week, long_draft, next_window, plan_third_week,
    plan_week, post, read, request, task, week_draft)

STEPS=[{'text':'Open the exercise and read what it asks.','minutes':10},{'text':'Write the solution and run its tests.','minutes':35},{'text':'Compare your result with the expected output.','minutes':15}]

def detailed(key,title,minutes=60,**changes):
    item=week_draft([task(key,title,minutes)])['tasks'][0]
    steps=[{**step,'minutes':max(1,round(step['minutes']*minutes/60))} for step in STEPS]
    steps[-1]['minutes']+=minutes-sum(step['minutes'] for step in steps)
    return {**item,'category':'practice','outcome':f'By the end you have {title.lower()} working.','steps':steps,
        'check_questions':['What did the tests check?'],**changes}

def second_week(*changes,carry=True):
    """The next week's draft: four tasks, with `changes` applied to the task at the same position."""
    def build(context):
        tasks=[detailed('b1','Add a second endpoint'),detailed('b2','Validate request bodies'),detailed('b3','Return clear errors'),detailed('b4','Tidy the README',30)]
        if not carry:tasks.append(detailed('b5','Document the endpoints'))
        for item,extra in zip(tasks,changes):item.update(extra(context) if callable(extra) else extra)
        return {**week_draft(),'tasks':tasks,'carryover':carry_all()(context) if carry else []}
    return build

def earlier_id(context):
    return context['other_weeks']['earlier'][0]['task_id']

def run(weeks,*,clock=None):
    clock=clock or Clock();model=Scripted([long_draft()],weeks=[week_draft([assignment()]),*weeks])
    return model,clock

def session_rows(state,key='active_sessions'):
    return {row['title']:row for row in state['planner'][key]}

def test_a_category_outside_the_five_kinds_is_not_a_task():
    for category in ('practice','learn','review','project','interview_prep'):
        assert WeekTask.model_validate(detailed('a','Add one thing',category=category)).category==category
    for bad in ('cooking','','Practice'):
        with pytest.raises(ValidationError):WeekTask.model_validate(detailed('a','Add one thing',category=bad))
    with pytest.raises(ValidationError):WeekTask.model_validate(detailed('a','Add one thing',steps=[{'text':'Do it','minutes':0}]))
    with pytest.raises(ValidationError):WeekTask.model_validate(detailed('a','Add one thing',check_questions=['a?','b?','c?','d?']))

def test_new_task_fields_reach_the_preview_the_accepted_task_and_its_session_rows():
    clock=Clock()
    weeks=[second_week(lambda context:{'prerequisites':[earlier_id(context)],'category':'learn'},{'prerequisites':['b1'],'category':'project','check_questions':[]})]
    model,clock=run(weeks,clock=clock)
    with client_for(model,clock=clock) as client:
        state=accepted(client);first=state['planner']['active']['editable_tasks'][0]
        assert first['category'] is None and first['steps'] is None and first['check_questions']==[] and first['prerequisites']==[]
        state=next_window(client,clock)
        assert state['operation']['status']=='succeeded',state['operation']
        preview={t['generated_key']:t for t in state['planner']['week_candidate']['tasks']}
        assert (preview['b1']['category'],preview['b2']['category'],preview['b3']['category'])==('learn','project','practice')
        assert preview['b1']['outcome']=='By the end you have add a second endpoint working.'
        assert preview['b1']['steps']==[{'text':step['text'],'minutes':step['minutes']} for step in detailed('b1','Add a second endpoint')['steps']]
        assert preview['b1']['check_questions']==['What did the tests check?'] and preview['b2']['check_questions']==[]
        assert preview['b1']['prerequisites']==[first['id']] and preview['b2']['prerequisites']==[preview['b1']['id']]
        assert preview['b1']['repeat_of'] is None
        rows=session_rows(state,'preview_sessions')
        assert rows['Validate request bodies']['prerequisites']==[{'task_id':preview['b1']['id'],'title':'Add a second endpoint','done':False,'session_id':rows['Add a second endpoint']['id']}]
        state=accept_week(client,state);saved={t['generated_key']:t for t in state['planner']['active']['editable_tasks'] if t.get('generated_key')}
        assert saved['b2']['prerequisites']==[saved['b1']['id']] and saved['b1']['prerequisites']==[first['id']]
        assert (saved['b2']['category'],saved['b2']['outcome'])==('project','By the end you have validate request bodies working.')
        assert sum(step['minutes'] for step in saved['b4']['steps'])==30
        rows=session_rows(state)
        row=rows['Add a second endpoint']
        assert (row['category'],row['outcome'],row['check_questions'],row['repeat_of'],row['feel'])==('learn','By the end you have add a second endpoint working.',['What did the tests check?'],None,None)
        assert [step['text'] for step in row['steps']]==[step['text'] for step in STEPS]
        assert row['prerequisites']==[{'task_id':first['id'],'title':first['title'],'done':False,'session_id':first['schedule'] and rows[first['title']]['id']}]
        old=rows[first['title']]
        assert (old['category'],old['outcome'],old['steps'],old['check_questions'],old['prerequisites'],old['repeat_of'])==(None,None,None,[],[],None)
        state=post(client,'/tasks/status',state,task_id=first['id'],status='completed')
        assert session_rows(state)['Add a second endpoint']['prerequisites'][0]['done'] is True

def test_a_prerequisite_session_is_its_first_open_session_else_its_first():
    from app.planning.sessions import prerequisite_views
    first={'id':'first','title':'Read','status':'in_progress','schedule':[{'date':'2030-01-09','start_time':'09:00','duration_minutes':30,'id':'one'},{'date':'2030-01-10','start_time':'09:00','duration_minutes':30,'id':'two'}],
        'completed_sessions':['one'],'removed':False}
    dependant={'prerequisites':['first','missing','gone']}
    gone={'id':'gone','title':'Gone','status':'not_started','schedule':[],'removed':True}
    assert prerequisite_views(dependant,{'first':first,'gone':gone})==[{'task_id':'first','title':'Read','done':False,'session_id':'two'}]
    finished={**first,'status':'completed','completed_sessions':[]}
    assert prerequisite_views(dependant,{'first':finished})==[{'task_id':'first','title':'Read','done':True,'session_id':'one'}]
    anytime={'id':'any','title':'Any','status':'not_started','schedule':[],'anytime_date':'2030-01-09','removed':False}
    assert prerequisite_views({'prerequisites':['any']},{'any':anytime})[0]['session_id']=='any'
    assert prerequisite_views({'prerequisites':['bare']},{'bare':{'id':'bare','title':'Bare','status':'not_started','schedule':[],'removed':False}})[0]['session_id'] is None

def test_prerequisites_are_put_before_the_tasks_that_need_them():
    weeks=[second_week({'prerequisites':['b3']},{},{})]
    model,clock=run(weeks)
    with client_for(model,clock=clock) as client:
        accepted(client);state=next_window(client,clock)
        assert state['operation']['status']=='succeeded',state['operation']
        keys=[t['generated_key'] for t in state['planner']['week_candidate']['tasks']]
        assert keys.index('b3')<keys.index('b1') and sorted(keys)==['b1','b2','b3','b4']

INVALID=[
    ('unknown_prerequisite',{'prerequisites':['nothing']},"lists prerequisite 'nothing'"),
    ('a_task_is_its_own_prerequisite',{'prerequisites':['b1']},'distinct'),
    ('a_cycle',[{'prerequisites':['b2']},{'prerequisites':['b1']}],'cycle'),
    ('a_repeat_without_a_reason',{'repeat_of':'x'},'without a repeat_reason'),
    ('a_reason_without_a_repeat',{'repeat_reason':'It went badly.'},'repeat_reason without repeat_of'),
    ('an_unknown_repeat',{'repeat_of':'nothing','repeat_reason':'It went badly.'},"not a saved task"),
    ('steps_that_do_not_add_up',{'steps':[{'text':'Do all of it.','minutes':5}]},'steps totalling 5 minutes'),
    ('a_duplicate_of_an_earlier_task',{'title':'Write one tested endpoint'},'repeats saved, unfinished or removed work'),
]

@pytest.mark.parametrize('name,change,message',INVALID,ids=[case[0] for case in INVALID])
def test_a_week_with_invalid_links_is_sent_back_with_the_reason_and_then_accepted(name,change,message):
    changes=change if isinstance(change,list) else [change]
    model,clock=run([second_week(*changes),second_week()])
    with client_for(model,clock=clock) as client:
        accepted(client);state=next_window(client,clock)
        assert state['operation']['status']=='succeeded',state['operation']
        sent=model.sent('WeekDraft')
        assert len(sent)==3 and sent[-2]['validation_errors']==[] and any(message in error for error in sent[-1]['validation_errors']),sent[-1]['validation_errors']
        assert state['planner']['week_candidate']['generation']['attempts']==2

def test_a_repeat_is_allowed_only_when_progress_shows_the_earlier_task_was_not_done_properly():
    clock=Clock();repeat=lambda context:{'repeat_of':earlier_id(context),'repeat_reason':'You rated it too hard, so it comes back in smaller steps.','title':'Write one tested endpoint'}
    model,clock=run([second_week(repeat,carry=False),second_week(repeat,carry=False),second_week(repeat,carry=False)],clock=clock)
    with client_for(model,clock=clock) as client:
        state=accepted(client);first=state['planner']['active']['editable_tasks'][0];session=state['planner']['active_sessions'][0]
        state=post(client,'/tasks/status',state,task_id=first['id'],status='completed',evidence_note='Tests pass.')
        state=post(client,'/sessions/save',state,session_id=session['id'],changes={'confidence':9,'feel':'right'})
        clock.now=RESET_DAY
        done_well=plan_week(client,state,'2030-01-14')
        errors=model.sent('WeekDraft')[-1]['validation_errors']
        assert any('was done properly' in error for error in errors),errors
        candidate=done_well['planner']['week_candidate']
        assert done_well['operation']['status']=='succeeded' and 'b1' not in {t.get('generated_key') for t in candidate['tasks']}
        assert any(reason['code']=='partial_plan' for reason in candidate['target']['reasons'])
        state=post(client,'/weeks/'+candidate['id']+'/discard',done_well)
        state=post(client,'/sessions/save',state,session_id=session['id'],changes={'feel':'too_hard'})
        repeated=plan_week(client,state,'2030-01-14')
        assert repeated['operation']['status']=='succeeded',repeated['operation']
        preview={t['generated_key']:t for t in repeated['planner']['week_candidate']['tasks']}
        assert preview['b1']['repeat_of']==first['id'] and preview['b1']['repeat_reason'].startswith('You rated it too hard')
        state=accept_week(client,repeated)
        row=session_rows(state)['Write one tested endpoint']
        assert row['id']!=session['id'] and row['repeat_of']=={'task_id':first['id'],'title':'Write one tested endpoint','reason':'You rated it too hard, so it comes back in smaller steps.'}
        earlier=next(r for r in state['planner']['active_sessions'] if r['id']==session['id'])
        assert earlier['repeat_of'] is None and earlier['feel']=='too_hard'

def test_the_agent_is_told_about_other_weeks_and_how_each_task_felt():
    model,clock=run([second_week(),second_week()])
    with client_for(model,clock=clock) as client:
        state=accepted(client);first=state['planner']['active']['editable_tasks'][0]
        state=post(client,'/sessions/save',state,session_id=state['planner']['active_sessions'][0]['id'],changes={'confidence':3,'feel':'too_hard'})
        clock.now=RESET_DAY
        state=accept_week(client,plan_week(client,state,'2030-01-14'))
        sent=model.sent('WeekDraft')
        assert [t['task_id'] for t in sent[0]['other_weeks']['earlier']]==[] and sent[0]['replan_request'] is None
        entry=sent[1]['other_weeks']['earlier'][0]
        assert (entry['task_id'],entry['title'],entry['week_start'],entry['status'],entry['feel'],entry['confidence'],entry['has_evidence'],entry['prerequisites'])==(first['id'],first['title'],'2030-01-07','not_started','too_hard',3,False,[])
        assert sent[1]['other_weeks']['this_week']==[] and sent[1]['other_weeks']['later']==[]
        assert [(t['task_id'],t['feel']) for t in sent[1]['progress']['unfinished']]==[(first['id'],'too_hard')]
        clock.now=RESET_DAY-timedelta(days=7)
        assert request(client,'/weeks/generate',read(client),week_start='2030-01-07',revision=True).status_code==202
        finish(client)
        later=model.sent('WeekDraft')[-1]['other_weeks']
        assert [t['title'] for t in later['later']]==['Add a second endpoint','Validate request bodies','Return clear errors','Tidy the README']
        assert [(t['task_id'],t['feel']) for t in later['this_week']]==[(first['id'],'too_hard')] and later['earlier']==[]

def test_how_it_felt_is_saved_cleared_and_checked():
    model,clock=run([])
    with client_for(model,clock=clock) as client:
        state=accepted(client);session=state['planner']['active_sessions'][0];task_id=session['task_id']
        assert session['feel'] is None
        for feel in ('too_easy','right','too_hard'):
            state=post(client,'/sessions/save',state,session_id=session['id'],changes={'feel':feel})
            assert state['planner']['active_sessions'][0]['feel']==feel
            assert next(t for t in state['planner']['active']['editable_tasks'] if t['id']==task_id)['self_rating']['feel']==feel
        state=post(client,'/sessions/save',state,session_id=session['id'],changes={'confidence':7})
        assert (state['planner']['active_sessions'][0]['feel'],state['planner']['active_sessions'][0]['confidence'])==('too_hard',7)
        state=post(client,'/sessions/save',state,session_id=session['id'],changes={'feel':None,'confidence':None})
        assert state['planner']['active_sessions'][0]['feel'] is None
        assert next(t for t in state['planner']['active']['editable_tasks'] if t['id']==task_id)['self_rating'] is None
        assert request(client,'/sessions/save',state,session_id=session['id'],changes={'feel':'fine'}).status_code==422

def replan(client,state,**body):
    return client.post(PREFIX+'/tasks/replan',headers=H,json={'expected_version':state['version'],'mutation_id':str(uuid4()),**body})

@pytest.mark.parametrize('body',[{},{'reasons':[]},{'reasons':[],'note':'   '},{'reasons':['too_long','too_long']},{'reasons':['sleepy']},
    {'reasons':['too_long','too_hard','no_time','missing_prerequisite','other','other']},{'reasons':['other'],'note':'x'*501}])
def test_a_replan_request_needs_a_reason_or_a_note(body):
    model,clock=run([])
    with client_for(model,clock=clock) as client:
        state=accepted(client);first=state['planner']['active']['editable_tasks'][0]
        response=replan(client,state,task_id=first['id'],**body)
        assert response.status_code==422,response.text
        assert read(client)['version']==state['version'] and model.sent('WeekDraft')==model.sent('WeekDraft')[:1]

def test_a_replan_reshapes_one_task_by_revising_its_week():
    reshaped=lambda context:{**week_draft(),'tasks':[detailed('r1','Write a smaller endpoint',30),detailed('r2','Read the routing guide',30,category='learn')]}
    model,clock=run([reshaped])
    with client_for(model,clock=clock) as client:
        state=accepted(client);first=state['planner']['active']['editable_tasks'][0];session=state['planner']['active_sessions'][0]
        assert replan(client,state,task_id='nothing',reasons=['too_long']).status_code==404
        assert replan(client,state,task_id=first['id'],session_id='nothing',reasons=['too_long']).status_code==404
        response=replan(client,state,task_id=first['id'],session_id=session['id'],reasons=['too_long','missing_prerequisite'],note='  I have not met routing yet.  ')
        assert response.status_code==202,response.text
        state=finish(client)
        assert state['operation']['status']=='succeeded',state['operation']
        sent=model.sent('WeekDraft')[-1]
        assert sent['replan_request']=={'task_id':first['id'],'title':first['title'],'reasons':['too_long','missing_prerequisite'],'note':'I have not met routing yet.'}
        preview=state['planner']['week_candidate']
        assert preview['week_start']=='2030-01-07' and preview['replaces_block_id'] and preview['replaced_task_ids']==[first['id']]
        saved=next(t for t in state['planner']['active']['editable_tasks'] if t['id']==first['id'])
        assert [(event['event'],event['reasons'],event['note']) for event in saved['history']]==[('replan_requested',['too_long','missing_prerequisite'],'I have not met routing yet.')]
        assert replan(client,state,task_id=first['id'],reasons=['other']).status_code==409
        state=accept_week(client,state)
        assert [t['generated_key'] for t in state['planner']['active']['editable_tasks']]==['r1','r2']
        assert [r['title'] for r in state['planner']['active_sessions']]==['Write a smaller endpoint','Read the routing guide']

def test_a_replan_is_refused_for_a_finished_task_a_busy_workspace_and_a_stale_version():
    model,clock=run([week_draft([assignment()])])
    with client_for(model,clock=clock) as client:
        state=accepted(client);first=state['planner']['active']['editable_tasks'][0]
        stale=replan(client,state,task_id=first['id'],reasons=['other']).status_code
        assert stale==202;finish(client)
        state=read(client);assert state['planner']['week_candidate']
        after=post(client,'/weeks/'+state['planner']['week_candidate']['id']+'/discard',state)
        done=post(client,'/tasks/status',after,task_id=first['id'],status='completed')
        response=replan(client,done,task_id=first['id'],reasons=['other'])
        assert response.status_code==409 and response.json()['code']=='session_completed'
        assert replan(client,{**done,'version':done['version']-1},task_id=first['id'],reasons=['other']).status_code in (404,409)

def test_a_replan_follows_the_free_week_allowance_and_records_nothing_when_refused():
    client,clock=free_extra_week(Sources('free'))
    with client:
        state=accept_week(client,plan_third_week(client,clock))
        third=next(t for t in state['planner']['active']['editable_tasks'] if t.get('generated_key')=='r1')
        response=replan(client,state,task_id=third['id'],reasons=['no_time'])
        assert response.status_code==429 and response.json()['code']=='roadmap_monthly_allowance'
        after=read(client)
        assert after['version']==state['version']
        assert not next(t for t in after['planner']['active']['editable_tasks'] if t['id']==third['id'])['history']
