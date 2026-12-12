"""Bite-sized weekly tasks: each fits one study slot, steps fit the task, prerequisites come first, and nothing repeats or leaves the study windows."""
from datetime import date, timedelta
from planner_fixtures import NOW, settings
from test_planner_flow import task, week_draft
from test_week_task_fields import detailed
from app.planning.capacity import OVERRUN_MINUTES, Capacity, Placer, daily_minutes, to_minute
from app.planning.placement import slot_limit
from app.planning.week_tasks import duplicate_errors, in_dependency_order, length_errors, schedule_order_errors, step_errors
from app.planning.weeks import arrange
from app.schemas.roadmap import PlannerConfig
from test_planner_flow import DetailedWeek

START,END=date(2030,1,15),date(2030,1,22)
CONFIG=PlannerConfig.model_validate(settings(break_minutes_per_hour=10))

def drafted(*tasks):
    return DetailedWeek.model_validate({**week_draft(),'tasks':[item if 'steps' in item or 'category' in item else week_draft([item])['tasks'][0] for item in tasks]})

def record(key,minutes,prerequisites=()):
    return {'id':key,'generated_key':key,'estimated_minutes':minutes,'prerequisites':list(prerequisites),'schedule':[]}

def start_of(slot):
    return date.fromisoformat(slot['date']),to_minute(slot['start_time'])

def test_steps_that_add_up_to_more_than_the_task_are_rejected():
    long_steps=[{'text':'Read the chapter.','minutes':75},{'text':'Solve the exercises.','minutes':90},{'text':'Check the answers.','minutes':90}]
    errors=step_errors(drafted(detailed('t','Read and solve',60,steps=long_steps)))
    assert len(errors)==1 and 'steps totalling 255 minutes, more than its duration_minutes 60' in errors[0]

def test_steps_that_fit_the_task_pass_and_a_small_difference_is_tolerated():
    assert step_errors(drafted(detailed('t','Read and solve',60)))==[]
    close=[{'text':'Read the chapter.','minutes':20},{'text':'Solve the exercises.','minutes':43}]
    assert step_errors(drafted(detailed('t','Read and solve',60,steps=close)))==[]
    short=[{'text':'Read the chapter.','minutes':10}]
    assert 'less than' in step_errors(drafted(detailed('t','Read and solve',60,steps=short)))[0]

def test_a_task_longer_than_the_longest_slot_is_rejected_with_the_part_instruction():
    errors=length_errors(drafted(task('a','Build the report',90),task('b','Read the notes',60)),60,25)
    assert len(errors)==1 and "'a'" in errors[0] and 'at most 60' in errors[0] and 'Part 1 of N' in errors[0]

def test_a_task_shorter_than_the_shortest_session_is_rejected():
    errors=length_errors(drafted(task('a','Glance at the notes',15)),60,25)
    assert len(errors)==1 and 'at least 25' in errors[0]

def test_the_task_limit_is_the_longest_window_within_the_session_length():
    blocks=[{'day':1,'start_time':'18:00','duration_minutes':45},{'day':3,'start_time':'18:00','duration_minutes':45}]
    config=PlannerConfig.model_validate(settings(blocks=blocks,preferred_session_minutes=90))
    assert slot_limit(config,NOW+timedelta(days=5),[],START,END)==45
    config=PlannerConfig.model_validate(settings(blocks=blocks,preferred_session_minutes=30))
    assert slot_limit(config,NOW+timedelta(days=5),[],START,END)==30

def test_two_tasks_with_the_same_title_are_rejected_even_under_different_milestones():
    errors=duplicate_errors(drafted(task('a','Build the report'),task('b','  build  the REPORT ',milestone_key='m2')))
    assert len(errors)==1 and "'a' and 'b' have the same title" in errors[0]

def test_parts_of_one_task_are_distinct_but_each_later_part_needs_the_one_before():
    parts=[task('p1','Build the report (Part 1 of 3)'),task('p2','Build the report (Part 2 of 3)',prerequisites=['p1']),task('p3','Build the report (Part 3 of 3)',prerequisites=['p2'])]
    assert duplicate_errors(drafted(*parts))==[]
    parts[2]['prerequisites']=[]
    errors=duplicate_errors(drafted(*parts))
    assert len(errors)==1 and "'p3' is part 3" in errors[0] and "'p2'" in errors[0]

def test_a_prerequisite_written_after_its_task_is_reordered_first():
    draft=drafted(task('late','Write the report'),task('early','Collect the data'))
    ids={'late':'late','early':'early'}
    in_dependency_order(draft,{'late':['early'],'early':[]},ids)
    assert [item.key for item in draft.tasks]==['early','late']

def test_placement_puts_every_prerequisite_in_an_earlier_slot_than_its_task():
    tasks=[record('plan',55),record('data',60,['plan']),record('report',60,['data']),record('extra',60)]
    placed,unplaced=arrange(CONFIG,NOW+timedelta(days=5),None,START,END,[],[],tasks)
    assert unplaced==[]
    by_id={item['id']:item['schedule'][0] for item in placed}
    assert len(placed)==4 and all(len(item['schedule'])==1 for item in placed)
    assert start_of(by_id['plan'])<start_of(by_id['data'])<start_of(by_id['report'])
    assert schedule_order_errors(placed)==[]

def test_a_task_is_unplaced_when_no_slot_after_its_prerequisite_can_hold_it():
    tasks=[record(key,60,[previous]) for key,previous in (('b','a'),('c','b'),('d','c'),('e','d'),('f','e'),('g','f'))]
    tasks.insert(0,record('a',60))
    placed,unplaced=arrange(CONFIG,NOW+timedelta(days=5),None,START,END,[],[],tasks)
    assert unplaced and all(item['schedule']==[] for item in unplaced)
    assert len(placed)+len(unplaced)==len(tasks)

def test_scheduling_a_prerequisite_late_is_reported():
    first={**record('first',60),'schedule':[{'date':'2030-01-16','start_time':'19:00','duration_minutes':60}]}
    second={**record('second',60,['first']),'schedule':[{'date':'2030-01-16','start_time':'19:00','duration_minutes':60}]}
    assert schedule_order_errors([first,second])==["Task 'second' is scheduled before its prerequisite 'first'."]
    second['schedule'][0]['start_time']='20:10'
    assert schedule_order_errors([first,second])==[]

def test_placed_tasks_stay_inside_the_study_windows_with_breaks_and_daily_limits():
    config=PlannerConfig.model_validate(settings(break_minutes_per_hour=10))
    capacity=Capacity(config,NOW+timedelta(days=5))
    tasks=[record(f't{index}',minutes) for index,minutes in enumerate((60,55,50,45,40,30,25,25),1)]
    placed,_=arrange(config,NOW+timedelta(days=5),None,START,END,[],[],tasks)
    assert placed
    for item in placed:
        slot=item['schedule'][0];begin=to_minute(slot['start_time']);day=date.fromisoformat(slot['date'])
        assert slot['duration_minutes']==item['estimated_minutes']
        assert capacity.fits(day,begin,begin+slot['duration_minutes'])
        assert slot['duration_minutes']<=config.preferred_session_minutes
    perday={}
    for item in placed:perday[item['schedule'][0]['date']]=perday.get(item['schedule'][0]['date'],0)+item['estimated_minutes']
    assert all(minutes<=daily_minutes(config)+OVERRUN_MINUTES for minutes in perday.values())

def test_a_whole_task_is_never_split_across_sessions():
    placer=Placer(CONFIG,NOW+timedelta(days=5),[],START,END)
    assert len(placer.place_whole(60))==1
    assert placer.place_whole(CONFIG.preferred_session_minutes+5) is None
    assert placer.place_whole(10) is None

def test_a_day_takes_up_to_fifteen_minutes_past_its_hours_only_when_the_work_needs_it():
    config=PlannerConfig.model_validate(settings(weekly_minutes=420,break_minutes_per_hour=10))
    day=date(2030,1,9);place=lambda *minutes:arrange(config,NOW,None,day,day+timedelta(days=1),[],[],[record(f't{n}',m) for n,m in enumerate(minutes)])
    assert daily_minutes(config)==60
    placed,unplaced=place(30,30)
    assert len(placed)==2 and not unplaced
    placed,unplaced=place(45,30)
    assert len(placed)==2 and not unplaced and sum(t['estimated_minutes'] for t in placed)==60+OVERRUN_MINUTES
    placed,unplaced=place(45,35)
    assert [t['estimated_minutes'] for t in placed]==[45] and [t['estimated_minutes'] for t in unplaced]==[35]
