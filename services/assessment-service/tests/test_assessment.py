import asyncio
import copy
import time
from uuid import uuid4
import httpx
import pytest
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore, Problem, Upstream, Model, begin
from elo_shared.skills import resolve
from app.domain import aggregate, validate_batch
from app.schemas import Batch, Generate, SkillBatch, SkillRelevanceBatch
from app.main import create_app
from app.inputs import capture

OWNER='11111111-1111-4111-8111-111111111111'
H={'Authorization':'Bearer synthetic'}
class Sources:
    def __init__(self):
        self.owner=OWNER;self.reviewed=True
        self.goal={'_id':'012345678901234567890123','version':1,'role':'Developer','target_type':'specific_job','job_dates':[],
            'skills':[{'item_id':'req1','name':'Python','category':'Technical','priority':'required','origin':'employer','evidence':'Python required','group_operator':'all'}],'non_skill_requirements':[]}
        evidence=[{'id':'e1','excerpt':'I used Python in my project. I have not used SQL.','location':'answer'}]
        self.source={'cv_id':'cv1','cv_version':1,'effective_version':1,'extraction_version':1,'selection_version':1,'declarations_version':0,'skills':[],'declarations':[],
            'items':[{'id':'item1','kind':'project','title':'Synthetic project','description':'I used Python in my project.', 'provenance':'user_clarified','evidence':evidence,'removed':False,
                'skill_claims':[{'name':'Python','attribution':'personal','assistance':'independent','proficiency':None,'experience_months':None,'support_uncertain':False,'evidence_type':'user_clarified','evidence':evidence}]}]}
    async def account(self,token):return {'id':self.owner,'token':token,'profile':{'version':1,'education':None,'onboarding_complete':True}}
    async def read(self,service,path,token,params=None):
        if service=='career':return {'ready':True,'goal':self.goal,'selection_version':1,'research':None}
        if path=='/api/v1/cv':return {'selection':{'cv_id':'cv1','version':1}}
        if path=='/api/v1/profile/capabilities':return {'version':0,'declarations':[]}
        if path.endswith('/assessment-input'):return copy.deepcopy(self.source)
        return {'id':'cv1','version':self.source['cv_version'],'status':'ready','file_name':'synthetic.docx',
            'effective_version':self.source['effective_version'],'profile_reviewed_effective_version':self.source['effective_version'] if self.reviewed else None}
def judge(context):
    """A deterministic per-skill judgement citing each skill's first source."""
    return SkillBatch(skills=[{'skill_key':skill['key'],'category':'Technical coding','subcategory':'Languages','relevance':'high',
        'competence_score':6,'required_score':7,'explanation':'Used independently in a project.','evidence_refs':[skill['sources'][0]['ref']],
        'requirement_refs':[r['ref'] for r in context['goal']['requirements']][:1]} for skill in context['skills']])
def link(context):
    """A deterministic goal link tying each kept skill to the first goal requirement."""
    return SkillRelevanceBatch(skills=[{'skill_key':skill['key'],'relevance':'medium',
        'requirement_refs':[r['ref'] for r in context['goal']['requirements']][:1]} for skill in context['skills']])
class Interpreter:
    configured=True
    def __init__(self,sources=None):self.calls=0;self.skill_calls=0;self.link_calls=0;self.sources=sources
    async def generate(self,schema,instructions,context):
        if issubclass(schema, SkillBatch):
            self.skill_calls+=1;return judge(context)
        if issubclass(schema, SkillRelevanceBatch):
            self.link_calls+=1;return link(context)
        self.calls+=1
        if self.sources:self.sources.source['cv_version']+=1
        return Batch(outcomes=[{'requirement_ref':r['ref'],'components':[{'dimension':'capability','status':'supported','explanation':'Declared personal project use.','evidence_refs':['cv:item1:claim:0']}],
            'recommendation':'Practise explaining your project decisions.','mapping_method':'canonical','mapping_reason':'Same Python identity.'} for r in context['requirements']])
def workspace_version(client):
    """The workspace version from a read that never starts an evaluation."""
    return client.get('/api/v1/assessments/operation',headers=H).json()['version']
def until(client,condition):
    for _ in range(200):
        state=client.get('/api/v1/assessments/current',headers=H).json()
        if condition(state):return state
        time.sleep(.01)
    raise AssertionError('the evaluation state did not change')
def finish(client):
    for _ in range(100):
        response=client.get('/api/v1/assessments/current',headers=H);assert response.status_code==200,response.text
        state=response.json()
        if (state['operation'] or {}).get('status') in ('succeeded','failed'):return state
        time.sleep(.01)
    raise AssertionError('operation did not finish')
@pytest.mark.parametrize('values,operator,expected',[
    (['supported','uncertain'],'all','partial'),(['confirmed_shortfall','uncertain'],'all','confirmed_shortfall'),
    (['supported','uncertain'],'any','supported'),(['confirmed_shortfall','uncertain'],'any','uncertain'),
    (['confirmed_shortfall','confirmed_shortfall'],'any','confirmed_shortfall'),(['uncertain'],'all','uncertain')])
def test_decision_table(values,operator,expected):assert aggregate(values,operator)==expected


def test_consistent_snapshot_pins_current_source_versions_and_personal_evidence():
    sources=Sources()
    result=asyncio.run(capture(sources,asyncio.run(sources.account('synthetic'))))
    assert result['inputs']['cv_version']==result['inputs']['profile_version']==1
    assert result['research_coverage']=='unavailable'
    assert result['requirements'][0]['canonical_skill_id']=='language.python'
    assert result['evidence']['cv:item1:claim:0']['attribution']=='personal'


def test_explicit_partial_analysis_retry_replay_history_and_owner_isolation():
    sources=Sources();store=MemoryStore();model=Interpreter()
    with TestClient(create_app(store,sources,model)) as client:
        body={'expected_version':0,'mutation_id':str(uuid4()),'allow_partial':False}
        assert client.post('/api/v1/assessments',json=body,headers=H).status_code==202
        failed=finish(client);assert failed['operation']['error']['code']=='research_partial' and failed['result'] is None
        body={'expected_version':failed['version'],'mutation_id':str(uuid4()),'allow_partial':True}
        client.post('/api/v1/assessments',json=body,headers=H);state=finish(client)
        assert state['operation']['status']=='succeeded' and state['result']['analysis_status']=='partial'
        identifier=state['result']['id'];assert model.calls==1
        assert client.post('/api/v1/assessments',json=body,headers=H).status_code==202
        assert finish(client)['result']['id']==identifier and model.calls==1
        assert client.get('/api/v1/assessments/'+identifier,headers=H).status_code==200
        sources.owner='22222222-2222-4222-8222-222222222222'
        assert client.get('/api/v1/assessments/'+identifier,headers=H).status_code==404

def test_changed_inputs_cannot_publish():
    sources=Sources()
    with TestClient(create_app(MemoryStore(),sources,Interpreter(sources))) as client:
        client.post('/api/v1/assessments',json={'expected_version':0,'mutation_id':str(uuid4()),'allow_partial':True},headers=H)
        state=finish(client);assert state['result'] is None and state['operation']['error']['code']=='inputs_changed'

def outcome(status='confirmed_shortfall',quote='I have not used SQL.'):
    return Batch(outcomes=[{'requirement_ref':'sql','components':[{'dimension':'capability','status':status,'explanation':'Declared evidence.','evidence_refs':['a'],'limitation_quote':quote}],
        'recommendation':None,'mapping_method':'semantic','mapping_reason':'Explicit SQL wording.'}])

def test_forged_refs_missing_requirement_coverage_and_team_support_are_rejected():
    with pytest.raises(Problem):validate_batch(outcome('supported',None),[{'ref':'sql'}],{'a':{'text':'Team did this.','attribution':'team'}})
    with pytest.raises(Problem):validate_batch(outcome('supported',None),[{'ref':'sql'}],{})
    with pytest.raises(Problem):validate_batch(outcome('supported',None),[{'ref':'sql'},{'ref':'python'}],{'a':{'text':'Use'}})


def test_http_auth_and_model_error_privacy(monkeypatch):
    def handler(request):
        if request.url.path.endswith('/auth/session'):return httpx.Response(200,json={'id':OWNER,'email_verified':True})
        if request.method=='GET':return httpx.Response(200,json={'version':1,'onboarding_complete':True})
        return httpx.Response(401,json={'error':'private provider prose'})
    monkeypatch.setenv('ASSESSMENT_LLM_API_KEY','synthetic')
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            assert (await Upstream(client).account('Bearer synthetic'))['id']==OWNER
            with pytest.raises(Problem) as error:await Model(client,'ASSESSMENT').generate(Batch,'Assess.',{})
            assert 'private' not in error.value.detail
    asyncio.run(run())


class FailingRequirements:
    """Synthetic model whose requirement comparison still fails after its automatic retry when `fails(refs)` holds."""
    configured=True
    def __init__(self,fails,error=('The adviser could not produce a valid response.',502,'model_output')):
        self.fails=fails;self.error=error;self.calls=[]
    async def generate(self,schema,instructions,context):
        if issubclass(schema, SkillBatch):return judge(context)
        refs=[r['ref'] for r in context['requirements']];self.calls.append(refs)
        if self.fails(refs,len(self.calls)):raise Problem(*self.error)
        return Batch(outcomes=[{'requirement_ref':ref,'components':[{'dimension':'capability','status':'uncertain','explanation':'No relevant evidence.','evidence_refs':[]}],
            'recommendation':None,'mapping_method':'unresolved','mapping_reason':'Unmapped synthetic skill.'} for ref in refs])


def nine_skills():
    sources=Sources()
    sources.goal['skills']=[{**sources.goal['skills'][0],'item_id':'req'+str(i),'name':'Synthetic skill '+str(i)} for i in range(9)]
    return sources


def start(client):
    client.post('/api/v1/assessments',json={'expected_version':0,'mutation_id':str(uuid4()),'allow_partial':True},headers=H)
    return finish(client)


PATH='/api/v1/assessments/dashboard-source'


def create_result(client):
    response=client.post('/api/v1/assessments',headers=H,json={
        'expected_version':0,'mutation_id':str(uuid4()),'allow_partial':True})
    assert response.status_code==202
    state=finish(client)
    assert state['result']
    return state


def test_manual_only_assessment_publishes_a_versioned_result_without_cv():
    class ManualSources(Sources):
        async def read(self,service,path,token,params=None):
            if path=='/api/v1/cv':return {'selection':{'cv_id':None,'version':1}}
            if path=='/api/v1/profile/capabilities':return {'version':2,'declarations':[{'id':'m','name':'Python','description':'I used Python myself.','contributions':[]}]}
            return await super().read(service,path,token,params)
    class ManualModel(Interpreter):
        async def generate(self,schema,instructions,context):
            output=await super().generate(schema,instructions,context)
            if issubclass(schema, SkillBatch):return output
            for outcome in output.outcomes:
                outcome.components[0].evidence_refs=['declaration:m']
            return output
    with TestClient(create_app(MemoryStore(),ManualSources(),ManualModel())) as client:
        response=client.post('/api/v1/assessments',headers=H,json={'expected_version':0,'mutation_id':str(uuid4()),'allow_partial':True})
        assert response.status_code==202
        state=finish(client)
        assert state['operation']['status']=='succeeded',state
        assert not state['stale']
        assert state['result']['inputs']['cv_id'] is None
        python=state['result']['job_skill_gaps'][0]
        assert python['scoring_rubric_version']=='evidence-role-v6' and python['competence_score']==10
        assert python['profile_skills'][0]['name']=='Python'


def test_people_can_rate_a_skill_elo_could_not_rate():
    store=MemoryStore()
    with TestClient(create_app(store,Sources(),Interpreter())) as client:
        empty=client.get('/api/v1/assessments/skill-ratings',headers=H).json()
        assert empty=={'version':0,'ratings':[]}
        saved=client.post('/api/v1/assessments/skill-ratings',headers=H,json={'expected_version':0,'name':'FastAPI','canonical_skill_id':None,'score':7}).json()
        assert saved['version']==1 and saved['ratings'][0]|{'updated_at':None}=={'key':'fastapi','name':'FastAPI','canonical_skill_id':None,'score':7,'updated_at':None}
        assert client.post('/api/v1/assessments/skill-ratings',headers=H,json={'expected_version':0,'name':'FastAPI','score':8}).status_code==409
        assert client.post('/api/v1/assessments/skill-ratings',headers=H,json={'expected_version':1,'name':'FastAPI','score':11}).status_code==422
        changed=client.post('/api/v1/assessments/skill-ratings',headers=H,json={'expected_version':1,'name':'FastAPI','score':8}).json()
        assert [r['score'] for r in changed['ratings']]==[8]
        cleared=client.post('/api/v1/assessments/skill-ratings',headers=H,json={'expected_version':2,'name':'FastAPI','score':None}).json()
        assert cleared['ratings']==[]
        begin(store,OWNER,Generate(expected_version=3,mutation_id=uuid4(),allow_partial=True),'assessment')
        blocked=client.post('/api/v1/assessments/skill-ratings',headers=H,json={'expected_version':4,'name':'FastAPI','score':5})
        assert blocked.status_code==409 and blocked.json().get('code','operation_pending')
