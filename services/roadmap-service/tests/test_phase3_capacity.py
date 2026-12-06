from datetime import datetime,timezone,date
from app.schemas.roadmap import PlannerConfig
from app.planning.capacity import Capacity,week_of

def test_overflow_fills_capacity_and_never_uses_blackouts():
    config=PlannerConfig(start_date='2030-01-07',target_date='2030-01-13',weekly_minutes=600,max_daily_minutes=600,
        time_zone='UTC',blocks=[{'day':0,'start_time':'19:00','duration_minutes':60}],
        blackouts=[{'frequency':'daily','start_date':'2030-01-07','start_time':'20:00','end_time':'21:00'}, {'frequency':'once','start_date':'2030-01-08'}])
    capacity=Capacity(config,datetime(2030,1,7,7,tzinfo=timezone.utc))
    report=capacity.report()
    assert report['study']['usable_minutes']==600 and report['study']['preferred_minutes']==60
    windows=capacity.windows_for_week(date(2030,1,7))
    assert windows[0]['kind']=='preferred'
    assert not any(window['date']=='2030-01-08' for window in windows)
    assert all(window['end_time']<='20:00' or window['start_time']>='21:00' for window in windows)
    assert all('09:00'<=window['start_time']<window['end_time']<='23:00' for window in windows)

def test_blocks_that_hold_less_than_the_weekly_hours_are_topped_up_with_extra_time():
    config=PlannerConfig(start_date='2030-01-07',target_date='2030-01-13',weekly_minutes=600,max_daily_minutes=600,time_zone='UTC',blocks=[{'day':0,'start_time':'19:00','duration_minutes':60}])
    report=Capacity(config,datetime(2030,1,7,tzinfo=timezone.utc)).report()
    assert report['study']=={'preferred_minutes':60,'overflow_minutes':540,'usable_minutes':600,'budget_minutes':600,'shortfall_minutes':0} and report['notices']==[]
