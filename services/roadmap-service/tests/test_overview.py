"""The roadmap overview is computed from saved data alone: synthetic plans, no provider or database."""
from planner_fixtures import closing_plan, gap, milestone
from app.planning.overview import level_at, level_curve, overview_view
from app.schemas.roadmap import PlanOverview, PlannerConfig

def step(step_id,minutes,level_after=None):
    return {'id':step_id,'title':'Step '+step_id,'done_when':'It works.','diagnostic':False,'level_after':level_after,'proves_example':None,
        'tasks':[{'id':step_id+'t','title':'Task '+step_id,'detail':None,'est_minutes':minutes}]}
def plan(ref,name,priority,steps,baseline=3.0,target=6.0):
    return closing_plan(ref,name,priority=priority,baseline={'level':baseline,'summary':'Starts here.'},target={'level':target,'summary':'Needs this.'},steps=steps)
def source(plans,**changes):
    gaps=[gap(p['ref'].split(':')[1],name=p['name'],requirement_ref=p['ref'],priority=p['priority']) for p in plans]
    return {'gaps':gaps,'closing_plans':plans,'milestones':[],'exclusions':[],'beyond_deadline':[],'deadline_outcome':{'summary':'A working API.','achievable_by_target':['A working API'],'fits_in_runway':True},**changes}
def runway(usable,today='2030-01-09',target='2030-02-06',blocked=0):
    return {'study':{'usable_minutes':usable,'shortfall_minutes':blocked},'resolved':{'today':today,'target_date':target}}
def week(start,status='projected',planned_minutes=0,tasks_total=0,**changes):
    return {'week_start':start,'start_date':start,'end_date':start,'objective':'Advance the API','expected_outcome':'An endpoint runs.','estimated_minutes':120,
        'milestone_key':'m1','gap_ids':['python'],'items':[],'status':status,'tasks_total':tasks_total,'tasks_completed':0,'planned_minutes':planned_minutes,**changes}
def overview(src,usable,budget=300,weeks=(),active=None,blocked=0):
    config=PlannerConfig(weekly_minutes=budget)
    return overview_view(active,src,config,runway(usable,blocked=blocked),list(weeks))

PYTHON=[step('a',120,4.0),step('b',120),step('c',120)]
SQL=[step('d',240)]

def test_shortfall_recommends_extra_weekly_time_for_the_skills_that_fall_short():
    value=overview(source([plan('job:python','Python',1,PYTHON),plan('job:sql','SQL',2,SQL,baseline=2.0,target=5.0)]),usable=480)
    time=value['time']
    assert (time['needed_minutes'],time['available_minutes'],time['shortfall_minutes'])==(600,480,120)
    assert time['short_gap_names']==['SQL']
    assert time['extra_minutes_per_week']==75 and time['recommended_minutes_per_week']==375
    assert time['recommendation']=='About 1 hour 15 minutes more a week, 6 hours 15 minutes in all, would let you reach the target in SQL.'
    python,sql=value['expectations']
    assert python['closes'] and python['projected']==python['target']==6.0
    assert not sql['closes'] and sql['coverage']==0.5 and sql['projected']==3.5
    assert 'SQL' in value['summary'] and 'Python' in value['summary']

def test_recommendation_names_every_short_skill():
    value=overview(source([plan('job:python','Python',1,PYTHON),plan('job:sql','SQL',2,SQL),plan('job:git','Git',3,[step('g',120)])]),usable=360)
    assert value['time']['short_gap_names']==['SQL','Git']
    assert 'SQL and Git' in value['time']['recommendation']

def test_no_shortfall_gives_no_recommendation():
    value=overview(source([plan('job:python','Python',1,PYTHON)]),usable=1000)
    time=value['time']
    assert time['shortfall_minutes']==0 and time['recommended_minutes_per_week'] is None and time['recommendation'] is None
    assert value['expectations'][0]['closes'] and 'on track' in value['summary']

def test_projected_level_never_exceeds_the_target_and_never_drops_below_the_baseline():
    for usable in (0,60,240,360,10000):
        for row in overview(source([plan('job:python','Python',1,[step('a',120,9.0),step('b',120,2.0)])]),usable)['expectations']:
            assert row['baseline']<=row['projected']<=row['target']

def test_projected_level_follows_the_steps_levels_between_known_anchors():
    curve=level_curve(plan('job:python','Python',1,[step('a',100,4.0),step('b',100),step('c',200)]))
    assert [(m,round(level,2)) for m,level in curve]==[(0,3.0),(100,4.0),(200,4.67),(400,6.0)]
    assert level_at(curve,50)==3.5 and round(level_at(curve,300),2)==5.33 and level_at(curve,9999)==6.0

def test_unknown_levels_give_no_projection_but_still_report_coverage():
    row=overview(source([plan('job:python','Python',1,PYTHON,baseline=None,target=None)]),usable=180)['expectations'][0]
    assert row['projected'] is None and row['coverage']==0.5 and not row['closes']

def test_work_beyond_the_deadline_never_closes_even_with_time_to_spare():
    beyond=[{'title':'Advanced SQL','gap_ids':['sql'],'reason':'Too large for the runway.','estimated_minutes':120}]
    value=overview(source([plan('job:python','Python',1,PYTHON),plan('job:sql','SQL',2,SQL)],beyond_deadline=beyond),usable=5000)
    assert [r['closes'] for r in value['expectations']]==[True,False]
    assert value['time']['shortfall_minutes']==120 and value['time']['short_gap_names']==['SQL']
    assert value['beyond_deadline']==[{'title':'Advanced SQL','reason':'Too large for the runway.','gap_names':['SQL'],'estimated_minutes':120}]

def test_finished_work_counts_towards_the_plan():
    done=[{'id':'t1','status':'completed','plan_ref':'job:python','estimated_minutes':240,'origin':'generated','removed':False}]
    user=[{'id':'t2','status':'completed','plan_ref':'job:python','estimated_minutes':120,'origin':'user','removed':False}]
    base=source([plan('job:python','Python',1,PYTHON)])
    value=overview(base,usable=120,active={**base,'editable_tasks':done+user})
    row=value['expectations'][0]
    assert row['needed_minutes']==120 and row['closes'] and row['coverage']==1.0

def test_excluded_requirements_are_left_out():
    value=overview(source([plan('job:python','Python',1,PYTHON),plan('job:sql','SQL',2,SQL)],exclusions=[{'requirement_ref':'job:sql','reason':'x','quote':'y'}]),usable=1000)
    assert [r['name'] for r in value['expectations']]==['Python']

def test_weeks_list_the_objective_outcome_minutes_and_whether_the_week_is_planned():
    rows=[week('2030-01-07','planned',planned_minutes=90,tasks_total=2),week('2030-01-14'),week('2030-01-21',estimated_minutes=0)]
    base=source([plan('job:python','Python',1,PYTHON)],milestones=[milestone('m1')])
    value=overview(base,usable=1000,weeks=rows)
    assert [(w['week_start'],w['planned'],w['minutes'],w['milestone_name'],w['gap_names']) for w in value['weeks']]==[
        ('2030-01-07',True,90,'Build a Python API',['Python']),('2030-01-14',False,120,'Build a Python API',['Python']),('2030-01-21',False,0,'Build a Python API',['Python'])]
    assert value['weeks'][0]['objective']=='Advance the API' and value['weeks'][0]['expected_outcome']=='An endpoint runs.'

def test_milestones_are_dated_and_carry_their_status():
    first=milestone('m1',projected_start='2030-01-09',projected_end='2030-01-20')
    second=milestone('m2',title='Query data',gap_ids=['sql'],projected_start='2030-01-21',projected_end='2030-02-03')
    third=milestone('m3',title='Ship it',projected_start='2030-02-04',projected_end='2030-02-06')
    tasks=[{'id':'t1','status':'completed','milestone_key':'m1','estimated_minutes':240,'removed':False,'origin':'generated'},
        {'id':'t2','status':'in_progress','milestone_key':'m2','estimated_minutes':60,'removed':False,'origin':'generated'}]
    base=source([plan('job:python','Python',1,PYTHON),plan('job:sql','SQL',2,SQL)],milestones=[third,second,first])
    value=overview(base,usable=1000,active={**base,'editable_tasks':tasks})
    assert [(m['key'],m['target_date'],m['status'],m['gap_names']) for m in value['milestones']]==[
        ('m1','2030-01-20','completed',['Python']),('m2','2030-02-03','in_progress',['SQL']),('m3','2030-02-06','upcoming',['Python'])]
    late=overview_view(None,base,PlannerConfig(weekly_minutes=300),runway(1000,today='2030-02-04'),[])
    assert [m['status'] for m in late['milestones']]==['overdue','overdue','upcoming']

def test_no_closing_plans_leaves_expectations_empty_and_the_summary_from_the_outline():
    value=overview(source([]),usable=300)
    assert value['expectations']==[] and value['summary']=='A working API.' and value['time']['recommendation'] is None

def test_no_budget_or_no_time_cannot_recommend_a_figure():
    base=source([plan('job:python','Python',1,PYTHON)])
    assert overview(base,usable=0)['time']['recommended_minutes_per_week'] is None
    assert overview(base,usable=100,budget=0)['time']['recommended_minutes_per_week'] is None
    assert overview(base,usable=0)['time']['shortfall_minutes']==360

def test_missing_roadmap_has_no_overview():
    assert overview_view(None,None,PlannerConfig(),runway(0),[]) is None

def test_the_overview_matches_its_response_schema():
    base=source([plan('job:python','Python',1,PYTHON),plan('job:sql','SQL',2,SQL)],milestones=[milestone('m1')])
    PlanOverview.model_validate(overview(base,usable=300,weeks=[week('2030-01-07')]))

def test_the_planner_workspace_carries_the_overview_after_the_first_week():
    from test_planner_flow import Scripted, client_for, configure, generate, long_draft
    with client_for(Scripted([long_draft()])) as client:
        state=generate(client,configure(client))
        overview_data=state['planner']['overview']
        assert state['planner']['first_week']['status']=='planned'
        assert [m['key'] for m in overview_data['milestones']]==['m1']
        assert [w['week_start'] for w in overview_data['weeks']]==['2030-01-07','2030-01-14','2030-01-21']
        assert [w['planned'] for w in overview_data['weeks']]==[True,False,False]
        assert [e['name'] for e in overview_data['expectations']]==['Python']
        assert overview_data['expectations'][0]['projected']<=overview_data['expectations'][0]['target']
        assert overview_data['time']['budget_minutes_per_week']==300

def test_the_time_block_reports_the_daily_hours_that_blocked_out_time_leaves_no_room_for():
    plans=source([plan('job:python','Python',1,PYTHON),plan('job:sql','SQL',2,SQL,baseline=2.0,target=5.0)])
    assert overview(plans,usable=480)['time']['blocked_minutes']==0
    time=overview(plans,usable=480,blocked=300)['time']
    assert (time['available_minutes'],time['blocked_minutes'],time['shortfall_minutes'])==(480,300,120)
    assert PlanOverview.model_validate(overview(plans,usable=480,blocked=300))

def test_readiness_is_the_share_of_the_plan_the_study_time_covers():
    base=source([plan('job:python','Python',1,PYTHON),plan('job:sql','SQL',2,SQL)])
    assert overview(base,usable=480)['readiness']==0.8
    assert overview(base,usable=180)['readiness']==0.3
    assert overview(base,usable=5000)['readiness']==1.0
    assert overview(base,usable=0)['readiness']==0.0

def test_readiness_counts_finished_work_and_is_full_without_plan_work():
    done=[{'id':'t1','status':'completed','plan_ref':'job:python','estimated_minutes':180,'origin':'generated','removed':False}]
    base=source([plan('job:python','Python',1,PYTHON)])
    assert overview(base,usable=0,active={**base,'editable_tasks':done})['readiness']==0.5
    assert overview(source([]),usable=0)['readiness']==1.0

def test_each_skill_is_on_track_at_risk_or_behind_and_keeps_its_plan_kind():
    interview=plan('interview:system','System design',3,[step('i',200)])
    interview['kind']='interview_preparation'
    base=source([plan('job:python','Python',1,PYTHON),plan('job:sql','SQL',2,SQL),interview])
    rows={r['name']:r for r in overview(base,usable=560)['expectations']}
    assert [(r['status'],r['kind'],r['planned_minutes']) for r in rows.values()]==[('on_track','job_skill',360),('at_risk','job_skill',200),('behind','interview_preparation',0)]
    assert rows['SQL']['coverage']==0.833 and rows['System design']['coverage']==0.0

def test_status_boundary_is_sixty_percent_coverage():
    base=source([plan('job:sql','SQL',1,[step('d',100)])])
    assert overview(base,usable=60)['expectations'][0]['status']=='at_risk'
    assert overview(base,usable=59)['expectations'][0]['status']=='behind'

def test_daily_minutes_invert_the_hours_a_day_the_settings_save_as_a_weekly_budget():
    base=source([plan('job:python','Python',1,PYTHON),plan('job:sql','SQL',2,SQL,baseline=2.0,target=5.0)])
    time=overview(base,usable=480,budget=420)['time']
    assert time['budget_minutes_per_day']==60
    assert time['recommended_minutes_per_week']==525 and time['recommended_minutes_per_day']==75
    assert overview(base,usable=480)['time']['recommended_minutes_per_day']==55
    assert overview(base,usable=480,budget=0)['time']['budget_minutes_per_day']==0
    none=overview(source([plan('job:python','Python',1,PYTHON)]),usable=1000)['time']
    assert none['recommended_minutes_per_week'] is None and none['recommended_minutes_per_day'] is None

def test_each_week_has_a_topic_from_its_label_its_first_gap_or_its_objective():
    base=source([plan('job:python','Python',1,PYTHON),plan('job:sql','SQL',2,SQL)],milestones=[milestone('m1')])
    rows=[week('2030-01-07',topic='Java + data structures'),week('2030-01-14',gap_ids=['sql','python']),
        week('2030-01-21',gap_ids=[],objective='Build and deploy the whole capstone service with tests')]
    topics=[w['topic'] for w in overview(base,usable=1000,weeks=rows)['weeks']]
    assert topics==['Java + data structures','SQL','Build and deploy the whole capst']
    assert len(topics[2])<=32

def test_the_syllabus_spans_the_weeks_each_gap_is_worked_on_in_first_week_then_priority_order():
    interview=plan('interview:system','System design',3,[step('i',200)]);interview['kind']='interview_preparation'
    base=source([plan('job:python','Python',1,PYTHON),plan('job:sql','SQL',2,SQL),interview])
    rows=[week('2030-01-07',gap_ids=['python']),week('2030-01-14',gap_ids=['sql','python']),week('2030-01-21',gap_ids=['system']),week('2030-01-28',gap_ids=['sql','unknown'])]
    value=overview(base,usable=480,weeks=rows)
    assert value['syllabus']==[
        {'gap_id':'python','name':'Python','kind':'job_skill','first_week':0,'last_week':1,'status':'on_track'},
        {'gap_id':'sql','name':'SQL','kind':'job_skill','first_week':1,'last_week':3,'status':'behind'},
        {'gap_id':'system','name':'System design','kind':'interview_preparation','first_week':2,'last_week':2,'status':'behind'}]
    assert overview(base,usable=480)['syllabus']==[]

def test_the_overview_reports_the_effective_interview_date():
    base=source([plan('job:python','Python',1,PYTHON)])
    config=PlannerConfig(weekly_minutes=300)
    resolved={**runway(1000),'resolved':{**runway(1000)['resolved'],'interview_date':'2030-01-20'}}
    assert overview_view(None,base,config,resolved,[])['interview_date']=='2030-01-20'
    assert overview(base,usable=1000)['interview_date'] is None
