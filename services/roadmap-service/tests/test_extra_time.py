"""Extra time: the fixed 09:00–23:00 window around study blocks, offered for moving a session but never planned into, and never inside a blackout."""
from datetime import date, datetime, timezone

from app.planning.capacity import Capacity, Placer, to_minute
from app.planning.placement import week_target
from app.planning.sessions import day_options, free_times
from app.schemas.roadmap import PlannerConfig

NOW=datetime(2030,1,14,0,0,tzinfo=timezone.utc)
WEEK=(date(2030,1,14),date(2030,1,21))
LUNCH={'frequency':'daily','start_date':'2030-01-14','start_time':'12:00','end_time':'14:00'}
TUESDAY={'frequency':'once','start_date':'2030-01-15'}
def config(**changes):
    return PlannerConfig.model_validate({'start_date':'2030-01-14','target_date':'2030-01-20','time_zone':'Asia/Singapore','weekly_minutes':4200,
        'blocks':[],'blackouts':[LUNCH,TUESDAY],'preferred_session_minutes':60,'break_minutes_per_hour':0,**changes})
def spans(schedule):
    return [(date.fromisoformat(s['date']),to_minute(s['start_time']),to_minute(s['start_time'])+s['duration_minutes']) for s in schedule]
def saved(start_time,day='2030-01-14',minutes=60):
    return {'id':'t1','title':'Write an endpoint','instructions':'Implement it.','completion_outcome':'Test passes.','estimated_minutes':minutes,
        'milestone_key':None,'schedule':[{'date':day,'start_time':start_time,'duration_minutes':minutes}],'status':'not_started','removed':False,
        'origin':'generated','prerequisites':[],'requirement_refs':[]}

def test_without_study_blocks_nothing_is_planned_and_extra_time_stays_open_outside_every_blackout():
    hourly=config(weekly_minutes=420)
    capacity=Capacity(hourly,NOW)
    report=capacity.report()
    assert [i['code'] for i in report['issues']]==['no_blocks','no_usable_time']
    assert report['study']=={'preferred_minutes':0,'overflow_minutes':0,'usable_minutes':0,'budget_minutes':420,'shortfall_minutes':420}
    assert capacity.days[date(2030,1,15)]=={'preferred':[],'overflow':[]}
    assert capacity.days[date(2030,1,16)]['overflow']==[(540,720),(840,1380)]
    assert Placer(hourly,NOW,[],*WEEK).place(60) is None

def test_a_week_with_every_hour_blocked_out_has_no_extra_time():
    closed=config(blackouts=[{'frequency':'daily','start_date':'2030-01-14','start_time':'09:00','end_time':'23:00'}])
    assert Placer(closed,NOW,[],*WEEK).place(15) is None
    assert week_target(closed,NOW,[],*WEEK)['target_minutes']==0
    assert Capacity(closed,NOW).report()['study']['usable_minutes']==0

def test_planning_stops_when_the_study_blocks_are_full():
    blocks=[{'day':0,'start_time':'18:00','duration_minutes':120},{'day':2,'start_time':'18:00','duration_minutes':120}]
    planned=config(blocks=blocks)
    placer=Placer(planned,NOW,[],*WEEK)
    assert [spans(placer.place(60))[0] for _ in range(4)]==[(date(2030,1,14),1080,1140),(date(2030,1,14),1140,1200),(date(2030,1,16),1080,1140),(date(2030,1,16),1140,1200)]
    assert placer.place(60) is None
    assert week_target(planned,NOW,[],*WEEK)['target_minutes']==240

def test_a_session_can_be_moved_into_extra_time_that_skips_blackouts():
    evening=[{'day':0,'start_time':'18:00','duration_minutes':60}]
    late={'frequency':'daily','start_date':'2030-01-14','start_time':'21:00','end_time':'22:00'}
    planned=config(blocks=evening,blackouts=[late,TUESDAY])
    plan={'config':planned.model_dump(mode='json'),'editable_tasks':[saved('18:00')]}
    capacity=Capacity(planned,NOW)
    monday=day_options(plan,capacity,date(2030,1,14),60)
    assert monday['kind']=='after_block' and not monday['rest_day']
    assert monday['starts'] and all(1140<=start and (start+60<=1260 or start>=1320) and start+60<=1380 for start in monday['starts'])
    assert day_options(plan,capacity,date(2030,1,15),60)=={'rest_day':True,'kind':'none','starts':[]}
    days={day['date']:day for day in free_times(plan,NOW,60)['days']}
    assert days['2030-01-14']['starts'][0]=='19:00' and '21:00' not in days['2030-01-14']['starts']
    assert days['2030-01-16']['kind']=='rest_day' and days['2030-01-16']['starts'][0]=='09:00' and days['2030-01-16']['starts'][-1]=='22:00'
    assert all(not '20:05'<=start<'22:00' for start in days['2030-01-16']['starts'])
    assert Placer(planned,NOW,[plan['editable_tasks'][0]['schedule'][0]],*WEEK).place(60) is None
