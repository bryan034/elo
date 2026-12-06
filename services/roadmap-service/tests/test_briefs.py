"""Gaps derived from closing plans and the checks on weekly briefs. No provider or database calls."""
from planner_fixtures import closing_plan, draft, milestone
from app.planning.briefs import check_briefs, derived_gaps, gap_ids
from app.planning.week_agent import brief_errors, link_items
from app.schemas.roadmap import Outline
from app.schemas.weeks import WeekDraft
from test_planner_flow import task, week_draft

ROWS=[{'week_start':'2030-01-07','usable_minutes':80},{'week_start':'2030-01-14','usable_minutes':300},{'week_start':'2030-01-21','usable_minutes':0}]

def step(identifier,*tasks):
    return {'id':identifier,'title':'Step '+identifier,'done_when':'Step '+identifier+' is shown working.','diagnostic':False,'level_after':None,'proves_example':None,
        'tasks':[{'id':key,'title':'Task '+key,'detail':None,'est_minutes':minutes} for key,minutes in tasks]}
def two_steps():
    return closing_plan(steps=[step('s1',('t1',60)),step('s2',('t2',60),('t3',30))])
def item(identifier='i1',step_id='s1',task_ids=('t1',),minutes=80,plan_ref='job:python'):
    return {'id':identifier,'title':'Work on '+step_id,'plan_ref':plan_ref,'step_id':step_id,'task_ids':list(task_ids),'minutes':minutes,'done_when':'Shown working.','deliverable':'Build 2 tested API endpoints','quantity':2,'unit':'endpoints'}
def week(start,*items,**changes):
    return {'week_start':start,'objective':'Advance the API','expected_outcome':'A passing test.','estimated_minutes':sum(i['minutes'] for i in items),
        'milestone_key':'m1','gap_ids':['python'],'items':list(items),**changes}
def outline(weeks,**changes):
    value=draft(milestones=[milestone(estimated_minutes=380,projected_end='2030-01-27')],**changes);value.pop('assignments')
    return Outline.model_validate({**value,'weeks':weeks})
def codes(weeks,plans=None,**changes):
    return {e['code'] for e in check_briefs(outline(weeks,**changes),plans or [two_steps()],ROWS)}
def fitting():
    return [week('2030-01-07',item(task_ids=['t1'])),week('2030-01-14',item('i1','s2',['t2','t3'],300)),week('2030-01-21')]

def test_each_closing_plan_becomes_one_gap_with_a_stable_unique_id():
    plans=[closing_plan(),closing_plan('interview:python',kind='interview_preparation',name='Python interview',priority=2,baseline={'level':None,'summary':'Not shown yet.'}),
        closing_plan('job:C++ / Systems',name='C++',priority=3)]
    gaps=derived_gaps(plans)
    assert [g['id'] for g in gaps]==['python','interview-python','c-systems']
    assert gaps[0]=={'id':'python','name':'Python','requirement_ref':'job:python','source':'stated','inference_reason':None,'status':'confirmed_gap','priority':1,
        'plan_impact':'material','resolution':None,'confirmation_question':None,'rationale':'Required by the role and stated as a limitation.'}
    assert (gaps[1]['status'],gaps[1]['resolution'],gaps[1]['requirement_ref'])==('unknown','diagnostic','interview:python')
    assert gap_ids(plans)==gap_ids(plans) and len(gap_ids([closing_plan('job:'+'x'*120)])['job:'+'x'*120])<=80
    assert gap_ids([closing_plan('job:a'),closing_plan('interview:a'),closing_plan('x:a')])=={'job:a':'a','interview:a':'interview-a','x:a':'x-a'}

def test_briefs_that_fill_each_week_and_cover_every_task_in_step_order_pass():
    assert codes(fitting())==set()

def test_brief_minutes_must_be_within_ten_percent_of_the_usable_time():
    weeks=fitting()
    weeks[0]['items'][0]['minutes']=72
    assert codes(weeks)==set()
    weeks[0]['items'][0]['minutes']=71
    assert codes(weeks)=={'brief_minutes'}
    weeks[0]['items'][0]['minutes']=89
    assert codes(weeks)=={'brief_minutes'}
    weeks=fitting();weeks[2]['items']=[item('i9','s2',[],10)]
    assert 'brief_without_capacity' in codes(weeks)
    assert not check_briefs(outline(weeks),[two_steps()],ROWS,check_minutes=False)

def test_every_plan_task_is_scheduled_or_beyond_the_deadline():
    weeks=fitting();weeks[1]['items'][0]['task_ids']=['t2']
    assert codes(weeks)=={'brief_task_uncovered'}
    later={'title':'Python depth later','gap_ids':['python'],'reason':'After the target.','estimated_minutes':30}
    assert codes(weeks,beyond_deadline=[later])==set()
    assert not check_briefs(outline(weeks),[two_steps()],ROWS,excluded={'job:python'})

def test_a_plan_begins_its_steps_in_order():
    weeks=[week('2030-01-07',item('i1','s2',['t2','t3'])),week('2030-01-14',item('i1','s1',['t1'],300)),week('2030-01-21')]
    assert codes(weeks)=={'brief_step_order'}
    together=[week('2030-01-07',item('i1','s1',['t1'],40),item('i2','s2',['t2'],40)),week('2030-01-14',item('i1','s2',['t3'],300)),week('2030-01-21')]
    assert codes(together)==set()

def test_every_brief_reference_resolves_to_its_plan_week_and_milestone():
    def broken(**changes):
        weeks=fitting();weeks[0]['items'][0].update(changes);return weeks
    assert 'brief_unknown_plan' in codes(broken(plan_ref='job:sql'))
    assert 'brief_unknown_step' in codes(broken(step_id='s9'))
    assert 'brief_unknown_task' in codes(broken(task_ids=['t2']))
    weeks=fitting();weeks[0]['gap_ids']=[]
    assert 'brief_gap_missing' in codes(weeks)
    weeks=fitting()
    value=draft(milestones=[milestone(gap_ids=[],estimated_minutes=380,projected_end='2030-01-27')]);value.pop('assignments')
    errors=check_briefs(Outline.model_validate({**value,'weeks':weeks}),[two_steps()],ROWS)
    assert 'brief_gap_outside_milestone' in {e['code'] for e in errors}
    weeks=fitting();weeks[1]['items'].append(item('i1','s2',[],0))
    assert 'brief_item_repeated' in codes(weeks)

def brief(*items):
    return {'week_start':'2030-01-14','items':[item(*i) if isinstance(i,tuple) else i for i in items]}
def week_outline():
    return {'closing_plans':[two_steps()],'milestones':[{'key':'m1','gap_ids':['python']}],'gaps':[]}
def errors_for(output,the_brief,pending=(),room=300):
    draft_week=WeekDraft.model_validate(output)
    return brief_errors(draft_week,the_brief,week_outline(),list(pending),room)

def test_every_task_names_an_item_of_this_weeks_brief_and_every_item_is_worked_on():
    the_brief=brief(item('i1','s2',['t2'],200),item('i2','s2',['t3'],100))
    done=week_draft([task('a','Build the second endpoint',200,brief_item_id='i1'),task('b','Write its tests',100,brief_item_id='i2')])
    assert errors_for(done,the_brief)==[]
    unknown=week_draft([task('a','Build the second endpoint',200,brief_item_id='i7'),task('b','Write its tests',100,brief_item_id='i2')])
    assert any("names brief item 'i7'" in e for e in errors_for(unknown,the_brief))
    skipped=week_draft([task('a','Build the second endpoint',300,brief_item_id='i1')])
    assert any("Brief item 'i2' has no task" in e for e in errors_for(skipped,the_brief))

def test_an_item_may_be_carried_or_moved_to_a_later_week_instead():
    the_brief=brief(item('i1','s2',['t2'],200),item('i2','s2',['t3'],100))
    later={'week_start':'2030-01-21','objective':'Finish the tests','expected_outcome':'All tests pass.','estimated_minutes':100,'milestone_key':'m1','gap_ids':['python'],
        'items':[item('i2','s2',['t3'],100)],'reason':'Carried work used this week.'}
    moved=week_draft([task('a','Build the second endpoint',200,brief_item_id='i1')],objective_changes=[later])
    assert errors_for(moved,the_brief,room=200)==[]
    pending=[{'id':'old','brief_item_id':'i2'}]
    carried=week_draft([task('a','Build the second endpoint',200,brief_item_id='i1')],carryover=[{'task_id':'old','action':'carry','reason':'Finish it.'}])
    assert errors_for(carried,the_brief,pending,room=200)==[]

def test_an_items_tasks_fit_its_share_of_the_time_left_for_new_work():
    the_brief=brief(item('i1','s2',['t2'],200),item('i2','s2',['t3'],100))
    short=week_draft([task('a','Build the second endpoint',140,brief_item_id='i1'),task('b','Write its tests',100,brief_item_id='i2')])
    assert any("brief item 'i1' total 140 minutes" in e for e in errors_for(short,the_brief))
    scaled=week_draft([task('a','Build the second endpoint',100,brief_item_id='i1'),task('b','Write its tests',50,brief_item_id='i2')])
    assert errors_for(scaled,the_brief,room=150)==[]

def test_changed_later_briefs_must_point_at_real_plan_steps():
    change={'week_start':'2030-01-21','objective':'Review','expected_outcome':'Reviewed.','estimated_minutes':60,'milestone_key':'m1','gap_ids':['python'],
        'items':[item('i1','s9',[],60)],'reason':'Adapt.'}
    output=week_draft([task('a','Build the second endpoint',300,brief_item_id='i1')],objective_changes=[change])
    assert any("step 's9'" in e for e in errors_for(output,brief(item('i1','s2',['t2','t3'],300))))

def test_each_task_takes_the_gap_of_its_brief_item():
    output=WeekDraft.model_validate(week_draft([task('a','Build the second endpoint',300,brief_item_id='i1',gap_id='other')]))
    link_items(output,brief(item('i1','s2',['t2'],300)),week_outline())
    assert output.tasks[0].gap_id=='python'
