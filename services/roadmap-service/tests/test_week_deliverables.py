"""Weekly deliverables: the outline writes quantified deliverables sized to the week's hours, and the week agent receives them with per-day limits and study slots."""
import time
from datetime import date, timedelta
import pytest
from planner_fixtures import NOW, settings
from test_briefs import ROWS, fitting, item, outline, step, two_steps, week
from test_planner_flow import H, Scripted, client_for, configure, generate, long_draft
from app.planning.briefs import check_briefs, deliverable_of, settle_quantity
from app.planning.capacity import Capacity, to_minute
from app.planning.week_agent import WEEK_INSTRUCTIONS, availability, window_brief
from app.planning.outlines import OUTLINE_INSTRUCTIONS
from app.planning.weeks import arrange
from app.schemas.roadmap import BriefItem, PlannerConfig

def progress(client):
    client.get('/api/v1/roadmaps/progress',headers=H);time.sleep(.01)

def codes(weeks):
    return {error['code'] for error in check_briefs(outline(weeks),[two_steps()],ROWS)}

def with_deliverable(weeks,**changes):
    weeks[0]['items'][0].update(changes);return weeks

def test_quantified_deliverables_sized_to_the_week_are_accepted():
    assert codes(with_deliverable(fitting(),deliverable='Solve 12 LeetCode easy array problems',quantity=12))==set()
    assert codes(with_deliverable(fitting(),deliverable='Build a command-line calculator in Python with tests',quantity=None))==set()

@pytest.mark.parametrize('text',['Study arrays','Review SQL joins and indexes','Practise Python','Learn'])
def test_a_vague_deliverable_is_rejected_with_an_example(text):
    errors=check_briefs(outline(with_deliverable(fitting(),deliverable=text,quantity=None)),[two_steps()],ROWS)
    vague=[e for e in errors if e['code']=='brief_deliverable_vague']
    assert len(vague)==1 and 'Solve 12 LeetCode easy array problems' in vague[0]['message']

def test_a_missing_deliverable_is_rejected():
    weeks=fitting();del weeks[0]['items'][0]['deliverable']
    assert codes(weeks)=={'brief_deliverable_missing'}

@pytest.mark.parametrize('text,quantity,kept',[('Solve 12 array problems',12,12),('Solve twelve array problems',12,None),('Complete a 30-minute coding diagnostic',2,None),('Solve 120 problems',12,None)])
def test_a_quantity_the_deliverable_does_not_state_is_cleared_instead_of_rejected(text,quantity,kept):
    parsed=BriefItem.model_validate({**item(),'deliverable':text,'quantity':quantity})
    settle_quantity(parsed)
    assert parsed.quantity==kept
    assert codes(with_deliverable(fitting(),deliverable=text,quantity=quantity))<={'brief_deliverable_vague'}

def test_an_item_saved_with_a_unit_still_loads_without_it():
    parsed=BriefItem.model_validate({**item(),'unit':'endpoints'})
    assert 'unit' not in parsed.model_dump() and parsed.quantity==2

def test_deliverable_minutes_over_the_weeks_usable_minutes_are_rejected():
    weeks=fitting();weeks[0]['items'][0]['minutes']=85
    errors=check_briefs(outline(weeks),[two_steps()],ROWS)
    assert [e['code'] for e in errors]==['brief_minutes'] and 'above its 80 usable minutes' in errors[0]['message']

def test_deliverables_are_not_required_when_minutes_are_not_checked():
    weeks=fitting();del weeks[0]['items'][0]['deliverable']
    assert check_briefs(outline(weeks),[two_steps()],ROWS,check_minutes=False)==[]

def test_an_outline_saved_without_deliverables_still_loads_and_reads_as_its_title():
    saved=item();del saved['deliverable'];del saved['quantity']
    parsed=BriefItem.model_validate(saved)
    assert parsed.deliverable is None and deliverable_of(parsed)==parsed.title
    assert deliverable_of(saved)==saved['title']
    assert outline([week('2030-01-07',saved),week('2030-01-14',item('i1','s2',['t2','t3'],300)),week('2030-01-21')]).weeks[0].items[0].deliverable is None

def test_the_prompts_ask_for_deliverables_sized_to_hours_and_slots():
    assert 'deliverable' in OUTLINE_INSTRUCTIONS and 'Solve 12 LeetCode easy array' in OUTLINE_INSTRUCTIONS and 'usable_minutes' in OUTLINE_INSTRUCTIONS
    assert 'deliverable' in WEEK_INSTRUCTIONS and 'daily_limit_minutes' in WEEK_INSTRUCTIONS and 'slots' in WEEK_INSTRUCTIONS

def test_a_window_brief_gives_every_item_a_deliverable():
    saved=item();del saved['deliverable']
    brief=week('2030-01-07',saved)
    merged=window_brief([brief],date(2030,1,7),date(2030,1,14),80)
    assert merged['items'][0]['deliverable']==saved['title']

def test_the_week_agent_input_has_deliverables_daily_limit_and_slots():
    model=Scripted([long_draft()])
    with client_for(model) as client:
        state=generate(client,configure(client))
        assert state['operation']['status']=='succeeded',state['operation']
        for _ in range(300):
            if model.sent('WeekDraft'):break
            progress(client)
        sent=model.sent('WeekDraft')[0]
    assert sent['brief']['items'] and all(entry['deliverable'] for entry in sent['brief']['items'])
    assert sent['daily_limit_minutes']==120
    assert sent['availability'] and all(day['slots'] and day['free_minutes']<=sent['daily_limit_minutes'] for day in sent['availability'])

def test_availability_lists_each_dates_slots_within_the_daily_limit():
    config=PlannerConfig.model_validate(settings(blocks=[{'day':1,'start_time':'18:00','duration_minutes':45},{'day':3,'start_time':'18:00','duration_minutes':90}],weekly_minutes=420))
    days=availability(config,NOW+timedelta(days=5),[],date(2030,1,15),date(2030,1,22))
    assert days
    for day in days:
        assert day['free_minutes']<=60 and day['slots']
        assert all(slot['kind'] in ('preferred','overflow') and to_minute(slot['start'])<to_minute(slot['end']) for slot in day['slots'])
    assert days[0]['date']=='2030-01-15' and days[0]['slots'][0]=={'start':'18:00','end':'18:45','kind':'preferred'}

def test_placed_tasks_never_exceed_a_days_limit():
    config=PlannerConfig.model_validate(settings(weekly_minutes=630))
    tasks=[{'id':f't{n}','generated_key':f't{n}','estimated_minutes':45,'prerequisites':[],'schedule':[]} for n in range(10)]
    placed,_=arrange(config,NOW+timedelta(days=5),None,date(2030,1,15),date(2030,1,22),[],[],tasks)
    perday={}
    for entry in placed:
        slot=entry['schedule'][0];perday[slot['date']]=perday.get(slot['date'],0)+slot['duration_minutes']
    assert placed and all(minutes<=90 for minutes in perday.values())
    capacity=Capacity(config,NOW+timedelta(days=5))
    assert all(capacity.fits(date.fromisoformat(e['schedule'][0]['date']),to_minute(e['schedule'][0]['start_time']),to_minute(e['schedule'][0]['start_time'])+45) for e in placed)
