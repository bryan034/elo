from datetime import date, timedelta
from planner_fixtures import NOW, closing_plan, settings
from test_planner_flow import Scripted, Sources, client_for, configure, draft, generate
from app.planning.briefs import planning_ranks, selected_refs
from app.planning.outlines import OUTLINE_INSTRUCTIONS
from app.planning.overview import expectations_for
from app.planning.week_agent import WEEK_INSTRUCTIONS, prioritized_brief
from app.planning.weeks import arrange
from app.schemas.roadmap import PlannerConfig

def job(ref,points,priority=1):
    return closing_plan(f'job:{ref}',ref.title(),priority=priority),{'ref':f'job:{ref}','importance_points':points}

def ranked(plans,gaps,topics):
    ranks=planning_ranks(plans,{'job_skill_gaps':gaps},topics)
    return [ref for ref,_ in sorted(ranks.items(),key=lambda entry:entry[1]['planning_rank'])]

def test_selected_skills_come_first_by_tier_then_the_rest_by_tier():
    rows=[job('ui',1,priority=1),job('api',2,priority=1),job('sql',3,priority=9),job('cloud',1,priority=2),job('go',2,priority=3),job('java',3,priority=4)]
    plans=[plan for plan,_ in rows];gaps=[gap for _,gap in rows]
    interview=closing_plan('interview:behavioural','Behavioural answers',kind='interview_preparation',priority=1)
    order=ranked([*plans,interview],gaps,['Cloud','Go','java'])
    assert order==['job:java','job:go','job:cloud','job:sql','job:api','job:ui','interview:behavioural']

def test_ties_inside_a_tier_follow_assessment_priority_then_name():
    rows=[job('beta',3,priority=2),job('alpha',3,priority=2),job('gamma',3,priority=1)]
    assert ranked([plan for plan,_ in rows],[gap for _,gap in rows],[])==['job:gamma','job:alpha','job:beta']

def test_a_topic_selects_a_plan_by_trimmed_case_insensitive_name_or_canonical_id():
    plans=[closing_plan('job:sql','SQL databases',canonical_skill_id='language.sql'),closing_plan('job:python','Python'),closing_plan('job:git','Git')]
    assert selected_refs(plans,['  python ','Structured Query Language'])=={'job:sql','job:python'}
    assert selected_refs(plans,[])==set()

def test_ranks_report_selection_and_importance():
    plan,gap=job('sql',2)
    assert planning_ranks([plan],{'job_skill_gaps':[gap]},['SQL'])=={'job:sql':{'planning_rank':1,'selected':True,'importance':'important'}}

def test_the_outline_model_receives_plans_and_gaps_in_planning_order():
    sources=Sources()
    sources.plans=[closing_plan('job:python','Python',priority=1),closing_plan('job:git','Git',priority=2),closing_plan('job:sql','SQL',priority=3)]
    points={'job:python':2,'job:git':3,'job:sql':1}
    for gap in sources.result['job_skill_gaps']:gap['importance_points']=points[gap['ref']]
    model=Scripted([draft()])
    with client_for(model,sources) as client:
        generate(client,configure(client,learning_topics=[' sql']))
    sent=model.contexts[0]
    assert [(p['ref'],p['planning_rank'],p['selected'],p['importance']) for p in sent['closing_plans']]==[
        ('job:sql',1,True,'supporting'),('job:git',2,False,'essential'),('job:python',3,False,'important')]
    assert [(g['requirement_ref'],g['planning_rank'],g['selected']) for g in sent['gaps']]==[('job:sql',1,True),('job:git',2,False),('job:python',3,False)]
    assert 'Planning order.' in model.instructions[0] and 'Skills to prioritise: sql' in model.instructions[0]

def test_outline_and_week_instructions_state_the_order_and_keep_the_interview_rules():
    assert 'selected skills first, essential before important before supporting; then the skills the user did not select' in OUTLINE_INSTRUCTIONS
    assert 'reach 100% of its target level' in OUTLINE_INSTRUCTIONS and 'lowest-ranked work is what goes to beyond_deadline' in OUTLINE_INSTRUCTIONS
    assert 'Interview-preparation plans keep the interview rules' in OUTLINE_INSTRUCTIONS
    assert 'shrink the lowest-ranked items first' in WEEK_INSTRUCTIONS

def test_brief_items_put_diagnostics_first_then_follow_planning_rank():
    def plan(ref,rank,steps):
        return {'ref':ref,'planning_rank':rank,'sub_skills':[],'steps':steps}
    plans=[plan('job:low',2,[{'id':'s1','diagnostic':False}]),plan('job:high',1,[{'id':'s1','diagnostic':False},{'id':'d1','diagnostic':True}])]
    items=[{'id':'a','plan_ref':'job:low','step_id':'s1'},{'id':'b','plan_ref':'job:high','step_id':'s1'},{'id':'c','plan_ref':'job:low','step_id':'s1'},{'id':'d','plan_ref':'job:high','step_id':'d1'}]
    assert [item['id'] for item in prioritized_brief({'items':items},plans)['items']]==['d','b','a','c']

def test_when_the_week_runs_out_the_lowest_ranked_work_is_left_unplaced():
    config=PlannerConfig.model_validate(settings(break_minutes_per_hour=10))
    tasks=[{'id':f'{ref}-{n}','generated_key':f'{ref}-{n}','plan_ref':f'job:{ref}','estimated_minutes':60,'prerequisites':[],'schedule':[]}
        for ref in ('low','high') for n in range(3)]
    placed,unplaced=arrange(config,NOW+timedelta(days=5),None,date(2030,1,15),date(2030,1,22),[],[],tasks,ranks={'job:high':1,'job:low':2})
    assert unplaced and {task['plan_ref'] for task in unplaced}=={'job:low'}
    assert sum(task['plan_ref']=='job:high' for task in placed)==3

def test_the_overview_gives_study_time_in_planning_order():
    plans=[closing_plan('job:python','Python',priority=1),closing_plan('job:sql','SQL',priority=2)]
    source={'closing_plans':plans,'gaps':[{'id':'python','requirement_ref':'job:python'},{'id':'sql','requirement_ref':'job:sql'}],
        'assessment':{'job_skill_gaps':[{'ref':'job:python','importance_points':3},{'ref':'job:sql','importance_points':1}]}}
    rows=expectations_for(source,[],60,['SQL'])
    assert [(row['name'],row['closes']) for row in rows]==[('SQL',True),('Python',False)]
