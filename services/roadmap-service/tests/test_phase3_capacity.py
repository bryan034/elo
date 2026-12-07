from datetime import datetime,timezone,date
from app.schemas.roadmap import PlannerConfig
from app.planning.capacity import Capacity,week_of

def test_only_study_blocks_count_as_capacity_and_blackouts_are_never_used():
    config=PlannerConfig(start_date='2030-01-07',target_date='2030-01-13',weekly_minutes=4200,
        time_zone='UTC',blocks=[{'day':0,'start_time':'19:00','duration_minutes':120},{'day':1,'start_time':'19:00','duration_minutes':120}],
        blackouts=[{'frequency':'daily','start_date':'2030-01-07','start_time':'20:00','end_time':'21:00'}, {'frequency':'once','start_date':'2030-01-08'}])
    capacity=Capacity(config,datetime(2030,1,7,7,tzinfo=timezone.utc))
    report=capacity.report()
    assert report['study']=={'preferred_minutes':60,'overflow_minutes':0,'usable_minutes':60,'budget_minutes':4200,'shortfall_minutes':4140} and report['notices']==[]
    assert capacity.windows_for_week(date(2030,1,7))==[{'date':'2030-01-07','start_time':'19:00','end_time':'20:00','kind':'preferred','minutes':60}]
