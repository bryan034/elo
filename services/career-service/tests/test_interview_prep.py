"""AI fills for empty interview slots: gap detection, provenance limits, persistence and routes (synthetic data)."""
import asyncio
import json
from types import SimpleNamespace as NS
import pytest
from app.ai.errors import AIError
from app.ai.interview_prep import PREP_PROMPT,PrepSuggestions,prep_schema
from app.repositories.goals import GoalError
from app.workflows import interview_prep as prep


def finding(field,value,round_number=None,round_name=None,scope='exact',finding_id='f'+'0'*16,source_ids=('s1',)):
    return NS(finding_id=finding_id,field=field,value=value,evidence_type='candidate_reported',scope=scope,round_number=round_number,round_name=round_name,source_ids=list(source_ids))


def record(findings=None,research_id='r1',skill_levels=()):
    if findings is None:
        findings=[finding('round_format','Online assessment',1,'Online assessment'),finding('interview_questions','Explain a SQL join',1),
                  finding('round_format','Panel',2,'Final panel'),finding('preparation_topics','Review past projects',2)]
    return NS(id=research_id,sources=[],intelligence=NS(categories={'interview_intelligence':NS(findings=findings)},skill_levels=list(skill_levels)))


def skill(name,priority='required',**extra):
    return NS(name=name,priority=priority,category='Data',required_proficiency=extra.get('proficiency'),required_experience_months=extra.get('months'),context=extra.get('context'))


def goal(version=3,skills=None,responsibilities=('Build dashboards',)):
    return NS(id='a'*24,version=version,target_revision=1,target_type='specific_job',role='Analyst',company='Example',field='Data',location='Singapore',seniority_level=None,
              employment_type='internship',responsibilities=list(responsibilities),skills=[skill('SQL')] if skills is None else skills,
              non_skill_requirements=[NS(description='Singapore citizen or PR')])


class Collection:
    def __init__(self):self.rows={}
    def replace_one(self,query,row,upsert=False):self.rows[query['_id']]=row
    def find_one(self,query):return self.rows.get(query['_id'])


def request(output,saved=None):
    calls=[]
    async def generate(req,operation,**kwargs):
        calls.append(req)
        kwargs['validate_output'](output)
        return NS(data=output)
    saved=saved or goal()
    store=NS(current=lambda owner:{'goal':saved},goals=NS(database={'interview_prep_suggestions':Collection()}))
    return NS(app=NS(state=NS(ai=NS(generate=generate,context_enabled=True),goal_store=store))),calls


def question(text,basis='jd_skill',ref='SQL',how='Practise **joins** on a sample schema'):
    return {'question':text,'prep':how,'basis':basis,'ref':ref}


def fills(*items):
    return PrepSuggestions.model_validate({'fills':[{'round_number':n,'field':f,**({'questions':v} if f=='interview_questions' else {'items':v})} for n,f,v in items]})


def round_two_questions(*extra):
    return [question('Why this team?','jd_duty','d1'),question('How do you join two tables?'),question('Walk through a dashboard you built','jd_duty','d1'),*extra]


def good():
    return fills((1,'preparation_topics',['Practise timed SQL problems','Practise timed SQL problems']),
                 (2,'interview_questions',round_two_questions()))


def run(coro):return asyncio.run(coro)


def test_gaps_are_the_empty_slots_of_each_sourced_round():
    gaps=prep.find_gaps(record().intelligence.categories['interview_intelligence'].findings)
    assert [(g.round_number,g.round_name,g.field,g.needed) for g in gaps]==[(None,None,'recruitment_stages',1),(None,None,'application_timeline',1),(None,None,'difficulty',1),
        (1,'Online assessment','interview_questions',2),(1,'Online assessment','preparation_topics',1),(1,'Online assessment','round_duration',1),
        (1,'Online assessment','round_gap',1),(2,'Final panel','interview_questions',3),(2,'Final panel','round_duration',1)]


def test_without_rounds_the_whole_process_is_filled():
    assert [g.field for g in prep.find_gaps([])]==['recruitment_stages','application_timeline','difficulty','interview_questions','preparation_topics']
    general=[*(finding('interview_questions',q) for q in ('Tell me about yourself','Why us?','Explain a join')),
             finding('difficulty','Moderate'),finding('recruitment_stages','Two stages'),finding('application_timeline','Four weeks')]
    assert [(g.round_number,g.field) for g in prep.find_gaps(general)]==[(None,'preparation_topics')]
    assert [(g.field,g.needed) for g in prep.find_gaps(general[1:])][:1]==[('interview_questions',1)]


def test_suggestions_fill_only_gaps_and_drop_duplicates():
    req,calls=request(good())
    result=run(prep.generate(req,'owner',goal(),record()))
    assert [(s.round_number,s.field,s.value) for s in result.items]==[(1,'preparation_topics','Practise timed SQL problems'),(2,'interview_questions','Why this team?'),
        (2,'interview_questions','How do you join two tables?'),(2,'interview_questions','Walk through a dashboard you built')]
    assert calls[0].stage=='interview_prep'
    sent=json.loads(calls[0].context)
    assert 'owner' not in calls[0].context and len(sent['gaps'])==9 and sent['rounds'][0]['found_questions']==['Explain a SQL join']


def test_unrequested_slots_and_multi_value_headlines_are_rejected():
    for output,issue in ((fills((None,'interview_questions',round_two_questions())),'unrequested_gap'),
                         (fills((None,'difficulty',['Likely moderate','Likely hard'])),'one_item_expected'),
                         (fills((1,'round_duration',['Likely **45 min**','Likely **1 hour**'])),'one_item_expected'),
                         (fills((1,'round_gap',[])),'items_expected'),
                         (fills((2,'interview_questions',round_two_questions()[:2])),'too_few_questions'),
                         (fills((2,'interview_questions',round_two_questions(question('Invented?','jd_skill','Python')))),'unknown_ref'),
                         (fills((2,'interview_questions',round_two_questions(question('Wrong basis?','jd_duty','SQL')))),'unknown_ref'),
                         (fills((2,'interview_questions',round_two_questions(question('Unknown report?','similar_interview','f'+'1'*16)))),'unknown_ref')):
        req,_=request(output)
        with pytest.raises(AIError) as error:run(prep.generate(req,'owner',goal(),record()))
        assert error.value.violations[0]['issue']==issue


def test_no_gaps_skips_the_model_and_saves_per_goal_version_and_research():
    complete=[*(finding('interview_questions',q,1) for q in ('Q1','Q2','Q3')),finding('preparation_topics','P',1),finding('round_format','Video call, 30 minutes',1),
              *(finding(f,'Known') for f in ('recruitment_stages','application_timeline','difficulty'))]
    req,calls=request(good())
    result=run(prep.generate(req,'owner',goal(),record(complete)))
    assert result.items==[] and not calls
    assert run(prep.read_saved(req,'owner',goal(),record(complete))) is not None
    assert run(prep.read_saved(req,'owner',goal(4),record(complete))) is None
    assert run(prep.read_saved(req,'owner',goal(),record(complete,'r2'))) is None
    req.app.state.goal_store.goals.database['interview_prep_suggestions'].rows[f'owner:{"a"*24}']['prompt_version']='interview-prep-1'
    assert run(prep.read_saved(req,'owner',goal(),record(complete))) is None


def test_provider_schema_binds_rounds_and_fields_to_the_gaps():
    schema=prep_schema({'gaps':[{'round_number':2,'field':'interview_questions'}]})
    fill=schema['$defs']['GapFill']['properties']
    assert fill['round_number']=={'anyOf':[{'type':'integer','enum':[2]}]} and fill['field']['enum']==['interview_questions']
    general=prep_schema({'gaps':[{'round_number':None,'field':'preparation_topics'}]})
    assert general['$defs']['GapFill']['properties']['round_number']=={'anyOf':[{'type':'null'}]}


def test_related_reports_do_not_fill_slots_but_durations_and_waits_do():
    related=[finding('interview_questions',f'Related {n}?',1,'Technical',scope='related_role') for n in range(3)]
    found=[finding('round_format','Technical interview of **45 minutes**',1,'Technical'),finding('round_gap','About a week',1),
           finding('preparation_topics','Review SQL',1,scope='related_location'),finding('recruitment_stages','Final interview',2,'Final')]
    gaps=prep.find_gaps(related+found)
    assert [(g.round_number,g.field,g.needed) for g in gaps if g.round_number]==[(1,'interview_questions',3),(1,'preparation_topics',1),
        (2,'interview_questions',3),(2,'preparation_topics',1),(2,'round_duration',1)]
    staged=[finding('recruitment_stages','Online test, 1-2 hours',1),finding('round_format','Panel',2)]
    assert [(g.round_number,g.field) for g in prep.find_gaps(staged) if g.field in ('round_duration','round_gap')]==[(1,'round_gap'),(2,'round_duration')]


def test_context_carries_the_job_description_and_similar_interviews_without_the_owner():
    similar=finding('interview_questions','Asked to **design** a KPI',1,'Online assessment',scope='related_role',finding_id='f'+'a'*16,source_ids=('s2','s3'))
    level=NS(skill='SQL',tier='core',expectation=NS(depth='Writes multi-table joins',examples=[NS(name='Window functions'),NS(name='CTEs')]))
    target=goal(skills=[skill('SQL',proficiency='intermediate',months=6,context='Query **product** data'),skill('sql'),skill('Excel','preferred')])
    context=prep.prep_context(target,record([similar],skill_levels=[level]),[similar],prep.find_gaps([similar]))
    assert context['goal']=={'role':'Analyst','company':'Example','field':'Data','location':'Singapore','seniority_level':None,'employment_type':'internship'}
    assert context['responsibilities']==[{'ref':'d1','text':'Build dashboards'}]
    assert context['skills'][0]=={'name':'SQL','priority':'required','required_proficiency':'intermediate','required_experience_months':6,'context':'Query product data'}
    assert [s['name'] for s in context['skills']]==['SQL','Excel'] and context['requirements']==['Singapore citizen or PR']
    assert context['skill_expectations']==[{'skill':'SQL','tier':'core','depth':'Writes multi-table joins','examples':['Window functions','CTEs']}]
    assert context['similar_interviews']==[{'id':'f'+'a'*16,'field':'interview_questions','value':'Asked to design a KPI','scope':'related_role','round_number':1,'source_ids':['s2','s3']}]
    assert context['rounds']==[{'round_number':1,'round_name':'Online assessment','format':[],'found_questions':[]}]
    assert [g['field'] for g in context['gaps'] if g['round_number']==1]==['interview_questions','preparation_topics','round_duration']


def test_provider_schema_binds_each_question_basis_to_refs_in_context():
    context={'gaps':[{'round_number':1,'field':'interview_questions','needed':3}],'skills':[{'name':'SQL'},{'name':'Excel'}],
             'responsibilities':[{'ref':'d1','text':'Build dashboards'}],'similar_interviews':[]}
    questions=prep_schema(context)['$defs']['GapFill']['properties']['questions']
    variants={v['properties']['basis']['enum'][0]:v['properties']['ref']['enum'] for v in questions['items']['anyOf']}
    assert variants=={'jd_skill':['Excel','SQL'],'jd_duty':['d1']} and questions['maxItems']==5
    no_questions=prep_schema({**context,'gaps':[{'round_number':1,'field':'round_duration'}]})
    assert no_questions['$defs']['GapFill']['properties']['questions']['maxItems']==0 and 'PredictedQuestion' not in no_questions['$defs']
    assert 'json' in PREP_PROMPT.lower()


def test_question_refs_resolve_to_server_labels_and_sources():
    similar=finding('interview_questions','Asked to estimate '+'x'*200,2,'Final panel',scope='related_role',finding_id='f'+'b'*16,source_ids=('s4',))
    findings=[*record().intelligence.categories['interview_intelligence'].findings,similar]
    long_duty='Own '+'reporting '*30
    output=fills((2,'interview_questions',[question('Why this team?','jd_duty','d1'),question('How do you join two tables?'),
        question('How would you estimate demand?','similar_interview','f'+'b'*16,'Practise **market sizing** aloud')]))
    req,_=request(output)
    result=run(prep.generate(req,'owner',goal(responsibilities=[long_duty]),record(findings)))
    duty,sql,estimate=result.items
    assert (duty.basis,len(duty.ref_label),duty.ref_label.endswith('…'),duty.source_ids)==('jd_duty',120,True,[])
    assert (sql.basis,sql.ref_label,sql.prep,sql.source_ids)==('jd_skill','SQL','Practise **joins** on a sample schema',[])
    assert estimate.basis=='similar_interview' and estimate.ref_label.startswith('Asked to estimate x') and len(estimate.ref_label)==120 and estimate.source_ids==['s4']
    assert result.gaps[-2].needed==3


def test_question_slots_are_skipped_when_nothing_can_ground_them():
    req,calls=request(fills((1,'preparation_topics',['Practise timed SQL problems'])))
    result=run(prep.generate(req,'owner',goal(skills=[],responsibilities=()),record()))
    assert 'interview_questions' not in {g.field for g in result.gaps} and len(calls)==1


def client(output,job):
    from fastapi import FastAPI
    from fastapi.responses import JSONResponse
    from fastapi.testclient import TestClient
    from app.api.v1.dependencies import owner
    from app.api.v1.interview_prep import router
    req,calls=request(output)
    req.app.state.opportunities=NS(store=NS(latest=lambda *a:job,research=NS(records=NS(get_research=lambda i:record()))))
    app=FastAPI();app.include_router(router);app.state=req.app.state
    app.dependency_overrides[owner]=lambda:'owner'
    @app.exception_handler(GoalError)
    async def goal_error(request,error):return JSONResponse({'detail':error.message},error.status)
    return TestClient(app),calls


PATH=f'/api/v1/career/goals/{"a"*24}/interview-prep'


def test_estimates_with_numbers_are_allowed_because_they_are_labelled_ai_made():
    req,_=request(fills((None,'application_timeline',['Typically 3 to 6 weeks from application to offer']),(2,'interview_questions',round_two_questions())))
    result=run(prep.generate(req,'owner',goal(),record()))
    assert result.items[0].value.startswith('Typically 3')


def test_route_generates_once_then_serves_the_saved_suggestions():
    http,calls=client(good(),{'research_id':'r1','finished':True})
    assert http.get(PATH).json()=={'status':'missing','suggestions':None}
    first=http.post(PATH,json={'expected_version':3})
    assert first.status_code==200 and first.json()['suggestions']['research_id']=='r1'
    assert http.post(PATH,json={'expected_version':3}).json()['status']=='ready' and len(calls)==1
    http.post(PATH,json={'expected_version':3,'refresh':True})
    assert len(calls)==2 and http.get(PATH).json()['status']=='ready'


def test_route_waits_for_research_and_refuses_stale_versions():
    http,calls=client(good(),{'research_id':'r1','finished':False})
    assert http.get(PATH).json()['status']=='researching'
    assert http.post(PATH,json={'expected_version':3}).status_code==409 and not calls
    http,calls=client(good(),{'research_id':'r1','finished':True})
    assert http.post(PATH,json={'expected_version':2}).status_code==409 and not calls


def test_generated_items_are_capped_tighter_than_saved_suggestions():
    from pydantic import ValidationError
    from app.schemas.interview_prep import Suggestion
    with pytest.raises(ValidationError):fills((1,'preparation_topics',['x'*161]))
    with pytest.raises(ValidationError):fills((1,'interview_questions',[question('x'*161)]))
    assert fills((1,'preparation_topics',['x'*160])).fills[0].items==['x'*160]
    assert Suggestion(round_number=1,field='interview_questions',value='x'*200).value=='x'*200


def test_generated_items_keep_reasonable_bold_and_dedupe_on_plain_text():
    out=fills((1,'preparation_topics',['Practise **window functions**','Practise window functions','Bad **bold** **a** **b** **c** x']))
    assert out.fills[0].items[0]=='Practise **window functions**' and '*' not in out.fills[0].items[2]
    assert prep.similar_catalogue([finding('interview_questions','Explain a **SQL join**',scope='general')])[0]['value']=='Explain a SQL join'
