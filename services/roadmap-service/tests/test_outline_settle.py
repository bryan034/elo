"""Outline totals and milestone windows are derived from the weekly briefs in code, so milestones never overlap or under-count their weeks."""
from datetime import date
from planner_fixtures import NOW, assignment, closing_plan, draft, milestone, settings
from test_planner_flow import Scripted, client_for, configure, generate, objectives
from app.planning.briefs import milestone_minutes, outside_briefs
from app.planning.capacity import Capacity
from app.planning.outlines import settle_outline, validate_outline
from app.schemas.roadmap import Outline, PlannerConfig

def item(minutes,id='i1'):
    return {'id':id,'title':'Build a tested API endpoint','plan_ref':'job:python','step_id':'s1','task_ids':['t1'],'minutes':minutes,
        'done_when':'One endpoint has a passing test.','deliverable':'Build 1 tested API endpoint','quantity':1}
def week(start,key='m1',items=(),estimated=999):
    return {'week_start':start,'objective':'Advance the API.','expected_outcome':'A passing endpoint test.','estimated_minutes':estimated,
        'milestone_key':key,'gap_ids':['python'],'items':list(items)}
def outline(milestones,weeks,**changes):
    value=draft(milestones=milestones,weeks=weeks,**changes);value.pop('assignments')
    return Outline.model_validate(value)
def capacity(**changes):
    return Capacity(PlannerConfig.model_validate(settings(**changes)),NOW)
def codes(value,cap=None,**options):
    return {e['code'] for e in validate_outline(value,cap or capacity(),[closing_plan()],{'job:python'},require_weeks=True,**options)}

def test_week_and_milestone_minutes_are_the_totals_of_their_brief_items():
    value=outline([milestone(estimated_minutes=5),milestone('m2',estimated_minutes=50000,projected_start='2030-01-21',projected_end='2030-01-27')],
        [week('2030-01-07',items=[item(60),item(45,'i2')]),week('2030-01-14',items=[item(120)]),week('2030-01-21','m2',items=[item(30)],estimated=0)])
    settle_outline(value,capacity())
    assert [w.estimated_minutes for w in value.weeks]==[105,120,30]
    assert {m.key:m.estimated_minutes for m in value.milestones}=={'m1':225,'m2':30}

def test_milestone_effort_includes_saved_work_and_new_routine_occurrences():
    rule={'id':'r1','milestone_key':'m1','activity':'Solve one array problem','weekdays':[0],'duration_minutes':30,'start_date':'2030-01-09','end_date':'2030-01-27'}
    existing={'milestones':[],'editable_tasks':[{'id':'saved','milestone_key':'m1','estimated_minutes':40,'removed':False,
        'schedule':[{'date':'2030-01-09','start_time':'19:00','duration_minutes':60}]}]}
    value=outline([milestone(projected_end='2030-01-27')],[week('2030-01-07',items=[item(60)]),week('2030-01-14',items=[item(60)]),week('2030-01-21',items=[item(60)])],routine_rules=[rule])
    settle_outline(value,capacity(),existing)
    assert value.milestones[0].estimated_minutes==180+60+2*30

def test_milestone_windows_come_from_their_weeks_with_checkpoints_and_routines_inside():
    rule={'id':'r1','milestone_key':'m2','activity':'Solve one array problem','weekdays':[0],'duration_minutes':30,'start_date':'2030-01-09','end_date':'2030-02-10'}
    first=milestone(projected_start='2029-12-01',projected_end='2030-01-27',checkpoints=[{'key':'c1','title':'Endpoint works','date':'2030-01-25'}])
    second=milestone('m2',projected_start='2030-01-09',projected_end='2030-01-10')
    value=outline([first,second],[week('2030-01-07',items=[item(60)]),week('2030-01-14',items=[item(60)]),week('2030-01-21','m2',items=[item(60)])],routine_rules=[rule])
    settle_outline(value,capacity())
    windows={m.key:(m.projected_start,m.projected_end) for m in value.milestones}
    assert windows=={'m1':(date(2030,1,9),date(2030,1,20)),'m2':(date(2030,1,21),date(2030,1,27))}
    assert value.milestones[0].checkpoints[0].date==date(2030,1,20)
    assert (value.routine_rules[0].start_date,value.routine_rules[0].end_date)==(date(2030,1,21),date(2030,1,27))
    assert 'milestone_overlap' not in codes(value)

def test_a_milestone_with_saved_work_keeps_its_start_and_one_without_new_weeks_closes_before_the_plan():
    existing={'milestones':[{'key':'m1','projected_start':'2030-01-02'},{'key':'done','projected_start':'2030-01-01'}],'editable_tasks':[
        {'id':'old','milestone_key':'m1','estimated_minutes':60,'removed':False,'schedule':[{'date':'2030-01-07','start_time':'19:00','duration_minutes':60}]},
        {'id':'finished','milestone_key':'done','estimated_minutes':90,'removed':False,'schedule':[{'date':'2030-01-08','start_time':'19:00','duration_minutes':90}]}]}
    done=milestone('done',projected_start='2030-01-01',projected_end='2030-01-27')
    value=outline([done,milestone(projected_start='2030-01-09')],[week('2030-01-07',items=[item(60)]),week('2030-01-14',items=[item(60)]),week('2030-01-21',items=[item(60)])])
    settle_outline(value,capacity(),existing)
    windows={m.key:(m.projected_start,m.projected_end,m.estimated_minutes) for m in value.milestones}
    assert windows=={'done':(date(2030,1,1),date(2030,1,8),90),'m1':(date(2030,1,2),date(2030,1,27),240)}

def test_interleaved_weeks_overlap_and_are_rejected():
    value=outline([milestone(),milestone('m2')],[week('2030-01-07',items=[item(60)]),week('2030-01-14','m2',items=[item(60)]),week('2030-01-21',items=[item(60)])])
    settle_outline(value,capacity())
    assert 'milestone_overlap' in codes(value)

def test_more_milestones_than_one_every_two_weeks_are_rejected():
    weeks=[week('2030-01-07',items=[item(60)]),week('2030-01-14','m2',items=[item(60)]),week('2030-01-21','m3',items=[item(60)])]
    value=outline([milestone(),milestone('m2'),milestone('m3')],weeks)
    settle_outline(value,capacity())
    assert 'too_many_milestones' in codes(value)
    value=outline([milestone(),milestone('m2')],[*weeks[:2],{**weeks[2],'milestone_key':'m2'}])
    settle_outline(value,capacity())
    assert 'too_many_milestones' not in codes(value)

def test_the_milestone_minutes_helper_reads_saved_outlines_and_keeps_effort_outside_the_briefs():
    milestones=[{'key':'m1','estimated_minutes':300},{'key':'m2','estimated_minutes':40}]
    weeks=[{'milestone_key':'m1','estimated_minutes':500,'items':[{'minutes':120},{'minutes':60}]},{'milestone_key':'m2','estimated_minutes':40,'items':[]}]
    outside=outside_briefs(milestones,weeks)
    assert outside=={'m1':120,'m2':0}
    replaced=[weeks[0],{'milestone_key':'m1','estimated_minutes':0,'items':[{'minutes':90}]}]
    assert milestone_minutes(milestones,replaced,outside)=={'m1':120+180+90,'m2':0}

def interleaved(context):
    """Milestones whose weeks interleave, beside a copy that holds no week: two plans merged into one."""
    value=draft(milestones=[milestone(projected_end='2030-01-27'),milestone('m2',projected_end='2030-01-27',demonstrable_outcome='A deployed API with a passing smoke test.'),
        milestone('copy',projected_end='2030-01-27')])
    value['weeks']=objectives(value,context)
    for row,key in zip(value['weeks'],('m1','m2','m1')):row['milestone_key']=key
    return value

def test_salvage_saves_milestones_that_never_overlap():
    model=Scripted([interleaved,interleaved])
    with client_for(model) as client:
        state=generate(client,configure(client))
    assert state['operation']['status']=='succeeded',state['operation']
    assert {'milestone_overlap','milestone_effort_missing'}<={e['code'] for e in model.sent('OutlineDraft')[1]['validation_errors']}
    saved=state['planner']['outline_active']
    windows=sorted((m['projected_start'],m['projected_end'],m['key']) for m in saved['milestones'])
    assert [key for *_,key in windows]==['m1','m2'] and windows[0][1]<windows[1][0]
    assert [w['milestone_key'] for w in saved['weeks']]==['m1','m2','m2']
    assert ('milestone','copy') in {(i['kind'],i['id']) for i in saved['partial_review']['omitted_items']}
    assert not {'milestone_overlap','too_many_milestones'}&{e['code'] for e in saved['partial_review']['unresolved']}
    for m in saved['milestones']:
        assert m['estimated_minutes']==sum(w['estimated_minutes'] for w in saved['weeks'] if w['milestone_key']==m['key'])

def test_regeneration_revises_the_current_outline_and_never_saves_both_plans():
    replacement=draft(milestones=[milestone('n1',projected_end='2030-01-20'),milestone('n2',projected_start='2030-01-21',projected_end='2030-01-27',demonstrable_outcome='A deployed API with a passing smoke test.')],
        assignments=[assignment(milestone_key='n1')])
    def combined(context):
        """The current milestone returned beside the milestones that replace it."""
        current=[{k:v for k,v in m.items() if k not in ('id','outcome')} for m in context['current_outline']['milestones']]
        value=draft(milestones=[*current,*replacement['milestones']])
        value['weeks']=objectives({**value,'milestones':replacement['milestones']},context)
        return value
    model=Scripted([draft(),combined,replacement])
    with client_for(model) as client:
        state=generate(client,configure(client))
        assert [m['key'] for m in state['planner']['outline_active']['milestones']]==['m1']
        state=generate(client,state)
    assert state['operation']['status']=='succeeded',state['operation']
    revision=model.sent('OutlineDraft')[1]
    assert [m['key'] for m in revision['current_outline']['milestones']]==['m1']
    assert [(e['code'],"'m1'" in e['message']) for e in model.sent('OutlineDraft')[2]['validation_errors']]==[('milestone_effort_missing',True)]
    instructions=model.instructions[model.schemas.index('OutlineDraft')]
    assert 'one complete replacement outline' in instructions and 'Never return a current milestone beside the milestone that replaces it' in instructions
    saved=state['planner']['outline_active']
    assert saved['revision']==2 and [m['key'] for m in saved['milestones']]==['n1','n2'] and not saved.get('partial_review')
