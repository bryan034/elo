"""The week summary and the week agent's statistics are computed from saved tasks alone: synthetic plans, no provider or database."""
from datetime import datetime, timezone
from planner_fixtures import assignment, closing_plan, gap
from test_planner_flow import Clock, Scripted, accepted, carry_all, client_for, long_draft, next_window, post, read, task as flow_task, week_draft
from app.planning.week_summary import planning_stats, shares, week_summary
from app.schemas.roadmap import PlannerConfig, WeekSummary

NOW=datetime(2030,1,16,0,0,tzinfo=timezone.utc)
START='2030-01-14'
CONFIG=PlannerConfig(weekly_minutes=300,max_daily_minutes=120)

def block(**changes):
    return {'id':'block-1','week_start':START,'start_date':START,'end_exclusive':'2030-01-21','status':'accepted',**changes}
def state(*blocks,brief=None):
    return {'week_blocks':list(blocks),'outline_active':{'weeks':[{'week_start':START,'expected_outcome':brief or 'You can join two tables. Then you aggregate them.'}]}}
def slot(day,minutes=60,start='19:00'):
    return {'date':day,'start_time':start,'duration_minutes':minutes}
def gains(*skills):
    return [{'name':name,'canonical_skill_id':None,'gap_id':gap_id,'points':points} for name,gap_id,points in skills]
def task(ident,*slots,status='not_started',gap_id='python',history=(),category='practice',skill_gains=None,**changes):
    return {'id':ident,'title':'Task '+ident,'status':status,'estimated_minutes':sum(s['duration_minutes'] for s in slots) or 60,'schedule':list(slots),'removed':False,'history':list(history),
        'category':category,'prerequisites':[],'source_assignment':{'kind':'study','gap_id':gap_id},'skill_gains':skill_gains if skill_gains is not None else gains(('Python' if gap_id=='python' else 'SQL',gap_id,0.1)),**changes}
def carried(week,*previous,event='carried'):
    return {'at':'2030-01-13T00:00:00+00:00','event':event,'week_start':week,'reason':'Still needed.','previous_schedule':list(previous)}
def sub_skill(name,weight,level,target,priority):
    return {'name':name,'canonical_skill_id':None,'importance':'essential','weight':weight,'demonstrated_score':level,'required_score':target,'gap_priority':priority}
def plan(*tasks,subs=True):
    sql=[sub_skill('Joins',0.6,3.0,6,1.8),sub_skill('Window functions',0.4,2.0,5,1.2)]
    return {'editable_tasks':list(tasks),'gaps':[gap(),gap('sql',name='SQL',requirement_ref='job:sql',priority=2)],
        'closing_plans':[closing_plan(),closing_plan('job:sql','SQL',priority=2)],
        'assessment':{'job_skill_gaps':[{'ref':'job:sql','sub_skills':sql if subs else []}]}}
def summary(active,*blocks,source=None,**options):
    return week_summary(state(*(blocks or [block()]),**options),CONFIG,active,source or {},NOW)

def test_no_summary_without_an_accepted_week():
    assert summary(plan(task('a',slot('2030-01-15'))),block(status='preview')) is None
    assert week_summary({'week_blocks':[]},CONFIG,plan(),{},NOW) is None
    assert week_summary(state(block()),CONFIG,None,{},NOW) is None

def test_the_latest_accepted_week_is_described_and_matches_the_schema():
    older=block(id='block-0',week_start='2030-01-07',start_date='2030-01-07',end_exclusive='2030-01-14')
    result=summary(plan(task('a',slot('2030-01-15'))),older,block())
    assert (result['block_id'],result['week_start'],result['start_date'],result['end_date'])==('block-1',START,START,'2030-01-20')
    assert result['focus']=='You can join two tables.' and result['budget_minutes']==300 and result['daily_limit_minutes']==120
    assert WeekSummary.model_validate(result).model_dump(mode='json')==result

def test_new_and_carried_work_are_split_by_day_and_counted():
    last=slot('2030-01-09',45)
    tasks=[task('c',slot('2030-01-15',40),history=[carried(START,last)],category='review'),
        task('n1',slot('2030-01-15',90),category='practice'),task('n2',slot('2030-01-17',60),category='practice'),task('n3',slot('2030-01-17',30,'21:00'),category='learn'),
        task('other',slot('2030-01-19',20),gap_id=None,category=None,skill_gains=[])]
    result=summary(plan(*tasks))
    by_day={day['date']:(day['new_minutes'],day['carried_minutes']) for day in result['days']}
    assert len(result['days'])==7 and by_day['2030-01-15']==(90,40) and by_day['2030-01-17']==(90,0) and by_day['2030-01-19']==(20,0) and by_day['2030-01-14']==(0,0)
    assert (result['planned_minutes'],result['tasks_total'],result['study_days'],result['rest_days'])==(240,5,3,4)
    assert result['carried']=={'minutes':40,'tasks':[{'task_id':'c','title':'Task c'}]}
    assert result['added']=={'tasks':4,'minutes':200,'categories':[{'category':'practice','tasks':2},{'category':'learn','tasks':1},{'category':'other','tasks':1}]}

def test_a_task_carried_into_an_earlier_week_or_moved_out_of_this_one_is_not_carried_in():
    tasks=[task('old',slot('2030-01-15'),history=[carried('2030-01-07',slot('2030-01-03'))]),task('gone',slot('2030-01-22'),history=[carried(START,slot('2030-01-09'))])]
    result=summary(plan(*tasks))
    assert result['carried']['tasks']==[] and result['added']['tasks']==1

def test_carried_tasks_list_prerequisites_before_the_tasks_that_need_them():
    last=slot('2030-01-09')
    tasks=[task('third',slot('2030-01-15',start='08:00'),history=[carried(START,last)],prerequisites=['second']),
        task('second',slot('2030-01-16'),history=[carried(START,last,event='split')],prerequisites=['first']),
        task('first',slot('2030-01-18'),history=[carried(START,last)]),
        task('free',slot('2030-01-14',start='07:00'),history=[carried(START,last)])]
    assert [item['task_id'] for item in summary(plan(*tasks))['carried']['tasks']]==['free','first','second','third']

def test_last_week_shares_count_completed_rescheduled_and_not_done_tasks_with_the_week_before():
    done=lambda ident,day,**c:task(ident,slot(day),status='completed',**c)
    last=[done('a','2030-01-08'),done('b','2030-01-09'),done('c','2030-01-10',skill_gains=gains(('Python','python',0.4))),
        task('d',slot('2030-01-15'),history=[carried(START,slot('2030-01-10'))]),
        task('e',slot('2030-01-11')),task('f',slot('2030-01-12'),removed=True),task('g',slot('2030-01-13'),status='in_progress')]
    before=[done('x','2030-01-01'),task('y',slot('2030-01-02')),done('z','2030-01-03')]
    result=summary(plan(task('now',slot('2030-01-15')),*last,*before))['last_week']
    assert result['tasks_completed_rate']=={'value':0.43,'previous':0.67}
    assert result['rescheduled_rate']=={'value':0.14,'previous':0.0}
    assert result['minutes_completed']=={'value':180,'previous':120}
    assert result['skill_points']=={'value':0.6,'previous':0.2}

def test_last_week_is_null_without_task_history_and_has_no_previous_without_an_earlier_week():
    assert summary(plan(task('now',slot('2030-01-15'))))['last_week'] is None
    result=summary(plan(task('a',slot('2030-01-09'),status='completed'),task('now',slot('2030-01-15'))))['last_week']
    assert result['tasks_completed_rate']=={'value':1.0,'previous':None} and result['skill_points']['previous'] is None

def test_trackers_compare_this_week_with_last_and_count_days_over_the_limit():
    this=[task('a',slot('2030-01-15',90),slot('2030-01-15',60,'21:00')),task('b',slot('2030-01-16',130)),task('c',slot('2030-01-17',120)),task('d',slot('2030-01-18',45))]
    last=[task('e',slot('2030-01-08',150)),task('f',slot('2030-01-09',50),slot('2030-01-09',50,'21:00'),slot('2030-01-09',50,'22:00')),task('g',slot('2030-01-10',60),history=[carried('2030-01-07',slot('2030-01-02'))])]
    trackers=summary(plan(*this,*last))['trackers']
    assert trackers['longest_session_minutes']=={'value':130,'previous':150}
    assert trackers['days_over_limit']=={'value':2,'previous':2}
    assert trackers['new_tasks']=={'value':4,'previous':2}
    assert summary(plan(*this))['trackers']['days_over_limit']=={'value':2,'previous':None}

def test_history_lists_recent_weeks_with_tasks_oldest_first_ending_with_this_week():
    weeks=[task(f'w{n}',slot(day),status='completed' if n%2 else 'not_started') for n,day in enumerate(['2029-11-01','2029-12-20','2030-01-02','2030-01-09','2030-01-10'])]
    rows=summary(plan(*weeks,task('a',slot('2030-01-15'),status='completed'),task('b',slot('2030-01-17'))))['history']
    assert [row['week_start'] for row in rows]==['2029-10-29','2029-12-17','2029-12-31','2030-01-07','2030-01-14']
    assert [row['current'] for row in rows]==[False]*(len(rows)-1)+[True]
    assert rows[-1]=={'week_start':START,'tasks':2,'completed':0.5,'rescheduled':0.0,'not_done':0.0,'to_do':0.5,'current':True}
    assert all(round(row['completed']+row['rescheduled']+row['not_done']+row['to_do'],2)==1 for row in rows)
    assert rows[-2]['to_do']==0.0 and rows[-2]['tasks']==2 and rows[-2]['completed']==0.5 and rows[-2]['not_done']==0.5

def test_history_keeps_at_most_eight_weeks():
    tasks=[task(f'h{n}',slot(f'2029-{month:02d}-{day:02d}')) for n,(month,day) in enumerate([(5,1),(6,1),(7,1),(8,1),(9,1),(10,1),(11,1),(12,1),(12,10)])]
    rows=summary(plan(*tasks,task('a',slot('2030-01-15'))))['history']
    assert len(rows)==8 and rows[-1]['current'] and rows[0]['week_start']>'2029-06-01'

def test_a_dropped_task_is_not_done_even_in_the_current_week():
    rows=summary(plan(task('a',slot('2030-01-15'),removed=True),task('b',slot('2030-01-17'),status='completed')))
    assert rows['history'][-1]['not_done']==0.5 and rows['tasks_total']==1

def test_sub_skill_gains_roll_up_to_their_skill_by_weight_with_levels_from_the_read_context():
    tasks=[task('a',slot('2030-01-15'),gap_id='sql',skill_gains=gains(('Joins','sql',0.5))),
        task('b',slot('2030-01-16'),gap_id='sql',skill_gains=gains(('Window functions','sql',0.5),('SQL','sql',0.1))),
        task('c',slot('2030-01-17'),skill_gains=gains(('Python','python',0.3)))]
    levels=[{'name':'SQL','canonical_skill_id':None,'level':3.5,'target':7.0},{'name':'Joins','canonical_skill_id':None,'level':4.0,'target':None}]
    result=summary(plan(*tasks),source={'skill_levels':levels})
    assert result['skills']==['Python','SQL']
    python,sql=result['skills_projection']
    assert (python['gap_id'],python['gain'],python['level'],python['sub_skills'])==('python',0.3,None,[])
    assert (sql['name'],sql['level'],sql['target'],sql['gain'])==('SQL',3.5,7.0,0.6)
    assert sql['sub_skills']==[{'name':'Joins','canonical_skill_id':None,'level':4.0,'gain':0.5,'target':6},{'name':'Window functions','canonical_skill_id':None,'level':2.0,'gain':0.5,'target':5}]
    assert [(row['name'],row['kind'],row['priority'],row['new_minutes'],row['carried_minutes']) for row in result['priorities']]==[('Python','job_skill',1,60,0),('SQL','job_skill',2,120,0)]

def test_priorities_split_a_skills_minutes_into_new_and_carried():
    tasks=[task('a',slot('2030-01-15',45)),task('b',slot('2030-01-16',30),history=[carried(START,slot('2030-01-09'))])]
    assert summary(plan(*tasks))['priorities']==[{'name':'Python','kind':'job_skill','priority':1,'new_minutes':45,'carried_minutes':30}]

def test_shares_sum_to_one():
    for counts in ({'a':1,'b':1,'c':1,'d':0},{'a':3,'b':3,'c':1,'d':0},{'a':2,'b':5,'c':7,'d':11}):
        assert round(sum(shares(counts).values()),2)==1.0
    assert shares({'a':0,'b':0})=={'a':0.0,'b':0.0}

def test_planning_stats_describe_the_week_before_the_one_planned():
    tasks=[task('a',slot('2030-01-08',150),status='completed',skill_gains=gains(('Python','python',0.3),('SQL','sql',0.1))),
        task('b',slot('2030-01-09'),history=[carried('2030-01-07',slot('2030-01-02'))]),task('c',slot('2030-01-10'))]
    stats=planning_stats(plan(*tasks),CONFIG,NOW,datetime(2030,1,14).date())
    assert stats['tasks_completed_rate']=={'value':0.33,'previous':0.0} and stats['rescheduled_rate']=={'value':0.0,'previous':1.0}
    assert stats['minutes_completed']=={'value':150,'previous':0}
    assert stats['skill_points_by_skill']==[{'name':'Python','points':0.3},{'name':'SQL','points':0.1}]
    assert stats['carried_over_tasks']==[{'task_id':'b','title':'Task b','minutes':60,'status':'not_started'}]
    assert stats['days_over_daily_limit']=={'value':1,'previous':0} and stats['longest_session_minutes']['value']==150
    assert stats['history'][-1]=={'week_start':'2030-01-07','tasks':3,'completed':0.33,'rescheduled':0.0,'not_done':0.67}
    assert planning_stats(plan(task('x',slot('2030-01-20'))),CONFIG,NOW,datetime(2030,1,14).date()) is None and planning_stats(None,CONFIG,NOW,datetime(2030,1,14).date()) is None

def test_the_week_agent_is_handed_the_week_statistics_and_told_to_use_them():
    clock=Clock()
    next_week=lambda context:week_draft([flow_task('b1','Add a second endpoint'),flow_task('b2','Validate request bodies'),flow_task('b3','Return clear errors'),flow_task('b4','Tidy the README',30)],carryover=carry_all()(context))
    model=Scripted([long_draft()],weeks=[week_draft([assignment()]),next_week])
    with client_for(model,clock=clock) as client:
        accepted(client)
        state=next_window(client,clock)
        assert state['operation']['status']=='succeeded',state['operation']
        sent=model.sent('WeekDraft')[-1]
        assert sent['week_stats']['tasks_completed_rate']=={'value':0.0,'previous':None}
        assert sent['week_stats']['history'][-1]['not_done']==1.0 and sent['week_stats']['days_over_daily_limit']=={'value':0,'previous':None}
        assert set(sent['last_week'])=={'tasks_planned','tasks_completed','minutes_planned','minutes_completed','average_difficulty','average_confidence'}
        assert 'week_stats' in model.instructions[-1]
        assert state['planner']['week_candidate']['generation']['prompt_version']=='roadmap-week-v8'
        post(client,'/weeks/'+state['planner']['week_candidate']['id']+'/accept',state)
        summary_view=read(client)['planner']['week_summary']
        assert summary_view['week_start']=='2030-01-14' and summary_view['carried']['tasks'] and summary_view['last_week']['rescheduled_rate']['value']==1.0
