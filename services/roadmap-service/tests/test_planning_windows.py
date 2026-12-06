"""Planning windows, the daily budget and automatic next-window planning on Premium. All data is synthetic."""
import asyncio
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from app.planning import week_agent
from app.planning.capacity import Capacity, Placer, daily_minutes
from app.planning.placement import week_target
from app.planning.week_agent import resume_next_window
from app.planning.weeks import window_end, windows
from app.schemas.roadmap import PlannerConfig
from planner_fixtures import NOW, OWNER, extra_time_blackouts
from test_planner_flow import RESET_DAY, Clock, Scripted, Sources, accept_week, accepted, carry_all, client_for, long_draft, next_window, post, read, task, week_draft

EVENING={'day':2,'start_time':'19:00','duration_minutes':60}
def config(**changes):
    return PlannerConfig.model_validate({'start_date':'2030-01-09','target_date':'2030-03-31','time_zone':'Asia/Singapore','weekly_minutes':840,
        'blocks':[EVENING],'preferred_session_minutes':60,'break_minutes_per_hour':0,**changes})
def spans(chain):
    return [(window['start'],window['end']) for window in chain]
def placed_minutes(placer,minutes):
    schedule=placer.place(minutes) or []
    return {slot['date']:sum(s['duration_minutes'] for s in schedule if s['date']==slot['date']) for slot in schedule}

def test_the_daily_budget_is_the_daily_limit_or_the_hours_a_day_behind_the_weekly_budget():
    assert daily_minutes(config())==120
    assert daily_minutes(config(weekly_minutes=300))==45
    assert daily_minutes(config(max_daily_minutes=90))==90

def test_a_free_window_is_seven_days_from_its_start():
    first,second=list(windows({},config(plan_day=6),NOW,premium=False))[:2]
    assert (first['start'],first['end'])==(date(2030,1,9),date(2030,1,16))
    assert (second['start'],second['end'])==(date(2030,1,16),date(2030,1,23))

def test_a_premium_window_runs_through_the_first_reset_day_at_least_seven_days_out():
    first=next(windows({},config(plan_day=6),NOW,premium=True))
    assert (first['start'],first['end'])==(date(2030,1,9),date(2030,1,21)) and (first['end']-first['start']).days==12
    assert next(windows({},config(plan_day=1),NOW,premium=True))['end']==date(2030,1,16)
    assert next(windows({},config(plan_day=None,week_start_day=0),NOW,premium=True))['end']==date(2030,1,21)
    for start in range(7):
        for reset in range(7):
            opening=date(2030,1,7)+timedelta(days=start)
            end=window_end(opening,config(plan_day=reset),True)
            assert 7<=(end-opening).days<=14 and (end-timedelta(days=1)).weekday()==reset

def test_each_window_starts_where_the_one_before_ends_and_accepted_weeks_keep_their_dates():
    chain=spans(windows({},config(plan_day=6),NOW,premium=True))
    assert chain[:3]==[(date(2030,1,9),date(2030,1,21)),(date(2030,1,21),date(2030,1,28)),(date(2030,1,28),date(2030,2,4))]
    assert all(previous[1]==following[0] for previous,following in zip(chain,chain[1:])) and chain[-1][1]==date(2030,4,1)
    accepted_week={'week_start':'2030-01-07','start_date':'2030-01-09','end_exclusive':'2030-01-16','status':'accepted'}
    chain=spans(windows({'week_blocks':[accepted_week]},config(plan_day=6),NOW,premium=True))
    assert chain[:2]==[(date(2030,1,9),date(2030,1,16)),(date(2030,1,16),date(2030,1,28))]
    later=datetime(2030,1,20,0,0,tzinfo=timezone.utc)
    assert spans(windows({'week_blocks':[accepted_week]},config(plan_day=6),later,premium=True))[0]==(date(2030,1,20),date(2030,1,28))

def test_only_blackouts_close_open_time_and_days_without_blocks_take_work_the_blocks_cannot_hold():
    open_days=Placer(config(),NOW,[],date(2030,1,14),date(2030,1,21))
    open_days.spread(600)
    placed={slot['date'] for _ in range(10) for slot in open_days.place_spread(60) or []}
    assert '2030-01-16' in placed and {'2030-01-14','2030-01-15','2030-01-17'}<=placed
    closed=config(blackouts=[{'frequency':'once','start_date':'2030-01-15'},*extra_time_blackouts([EVENING])])
    blocked=Placer(closed,NOW,[],date(2030,1,14),date(2030,1,21))
    assert placed_minutes(blocked,60)=={'2030-01-16':60} and blocked.place(60) is None
    assert Capacity(closed,NOW).days[date(2030,1,15)]=={'preferred':[],'overflow':[]}

def test_work_the_blocks_can_hold_stays_in_the_blocks():
    evenings=[{'day':day,'start_time':'19:00','duration_minutes':120} for day in (0,2,4)]
    placer=Placer(config(blocks=evenings),NOW,[],date(2030,1,14),date(2030,1,21))
    placer.spread(300)
    days={slot['date'] for _ in range(5) for slot in placer.place_spread(60)}
    assert days=={'2030-01-14','2030-01-16','2030-01-18'}

def test_no_date_holds_more_than_the_daily_hours_and_no_week_more_than_its_hours():
    placer=Placer(config(blocks=[],weekly_minutes=420),NOW,[],date(2030,1,14),date(2030,1,21))
    used={}
    while (schedule:=placer.place(30)):
        for slot in schedule:used[slot['date']]=used.get(slot['date'],0)+slot['duration_minutes']
    assert max(used.values())<=60 and sum(used.values())==420
    capped=Placer(config(blocks=[],max_daily_minutes=180,weekly_minutes=300),NOW,[],date(2030,1,14),date(2030,1,21))
    total=0
    while (schedule:=capped.place(60)):total+=sum(slot['duration_minutes'] for slot in schedule)
    assert total==300

def test_the_window_target_is_the_daily_hours_on_each_date_and_what_does_not_fit_is_a_shortfall():
    target=week_target(config(),NOW,[],date(2030,1,9),date(2030,1,16))
    assert (target['budget_minutes'],target['target_minutes'],target['shortfall_minutes'])==(840,840,0)
    only_block=config(blackouts=extra_time_blackouts([EVENING]))
    target=week_target(only_block,NOW,[],date(2030,1,9),date(2030,1,16))
    assert (target['budget_minutes'],target['target_minutes'],target['shortfall_minutes'])==(840,60,780)
    assert [r['code'] for r in target['reasons']]==['limited_time']

def automatic(sources,clock):
    model=Scripted([long_draft()],weeks=[week_draft([task('a1','Write one tested endpoint')]),
        week_draft([task('b1','Add a second endpoint'),task('b2','Validate request bodies'),task('b3','Return clear errors'),task('b4','Tidy the README',30)]),
        lambda context:week_draft([task('c1','Write a health check'),task('c2','Add request logging'),task('c3','Document the endpoints')],carryover=carry_all('defer')(context))])
    return model,client_for(model,sources,clock)

def test_premium_plans_the_next_window_by_itself_once_on_its_reset_day():
    clock=Clock();model,client=automatic(Sources(),clock)
    with client:
        state=accepted(client)
        clock.now=RESET_DAY-timedelta(days=1)
        assert read(client)['planner']['week_candidate'] is None and len(model.sent('WeekDraft'))==1
        state=next_window(client,clock)
        preview=state['planner']['week_candidate']
        assert state['operation']['status']=='succeeded' and (preview['week_start'],preview['start_date'],preview['end_exclusive'])==('2030-01-14','2030-01-16','2030-01-23')
        assert len(model.sent('WeekDraft'))==2 and state['planner']['week_planning']['action']=='review'
        state=post(client,'/weeks/'+preview['id']+'/discard',read(client))
        for _ in range(3):assert read(client)['operation']['status']=='succeeded'
        assert len(model.sent('WeekDraft'))==2 and read(client)['planner']['week_candidate'] is None
        planning=read(client)['planner']['week_planning']
        assert (planning['action'],planning['week_start'],planning['available'])==('plan_next','2030-01-14',True)

def test_an_accepted_automatic_window_leads_to_the_next_one_on_its_own_reset_day():
    clock=Clock();model,client=automatic(Sources(),clock)
    with client:
        accepted(client)
        state=accept_week(client,next_window(client,clock))
        clock.now=RESET_DAY+timedelta(days=6)
        assert read(client)['planner']['week_candidate'] is None
        state=next_window(client,clock,RESET_DAY+timedelta(days=7))
        assert state['planner']['week_candidate']['week_start']=='2030-01-21' and len(model.sent('WeekDraft'))==3

def test_free_accounts_never_plan_the_next_window_by_themselves():
    clock=Clock();model,client=automatic(Sources('free'),clock)
    with client:
        accepted(client)
        clock.now=RESET_DAY
        for _ in range(3):state=read(client)
        assert state['planner']['week_candidate'] is None and len(model.sent('WeekDraft'))==1
        assert client.get('/api/v1/roadmaps/progress',headers={'Authorization':'Bearer synthetic'}).status_code==200
        assert len(model.sent('WeekDraft'))==1

def test_concurrent_reads_start_the_next_window_only_once(monkeypatch):
    clock=Clock();_,client=automatic(Sources(),clock)
    with client:
        accepted(client);store=client.app.state.store
    row=store.load(OWNER);launched=[]
    monkeypatch.setattr(week_agent,'launch',lambda app,owner,token,worker:launched.append(owner))
    app=SimpleNamespace(state=SimpleNamespace(store=store,clock=lambda:RESET_DAY))
    account={'id':OWNER,'token':'synthetic','account_type':'premium'}
    async def both():
        return await asyncio.gather(resume_next_window(app,account,row,None),resume_next_window(app,account,row,None))
    first,second=asyncio.run(both())
    saved=store.load(OWNER)
    assert launched==[OWNER] and saved['version']==row['version']+1 and first['version']==second['version']==saved['version']
    assert saved['pending']['body']['week_start']=='2030-01-14' and saved['planner']['next_window']['week_start']=='2030-01-14'
    assert asyncio.run(resume_next_window(app,account,saved,None)) is saved and launched==[OWNER]
