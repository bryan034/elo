"""Saved evaluations are reusable only against the exact current evidence and goal."""
import time
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore, Problem
from app.competence import RUBRIC_VERSION
from app.freshness import evaluation_blocker, evaluation_status
from app.main import create_app
from tests.test_assessment import Sources, Interpreter, H, finish


def evaluated(client):
    client.post('/api/v1/assessments',headers=H,json={'expected_version':0,'mutation_id':str(uuid4()),'allow_partial':True})
    state=finish(client)
    assert state['operation']['status']=='succeeded'
    return state


@pytest.mark.parametrize('background', [False, True])
def test_failed_requirement_edit_keeps_the_previous_comparison_and_can_retry(background):
    class Researched(Sources):
        async def read(self, service, path, token, params=None):
            response = await super().read(service, path, token, params)
            if service == 'career':
                response['research'] = {'_id': 'report', 'version': 1, 'research_status': 'no_findings'}
            return response

    class Unavailable(Interpreter):
        offline = False

        async def generate(self, schema, instructions, context):
            if self.offline:
                raise Problem('Unavailable', 502, 'model_provider')
            return await super().generate(schema, instructions, context)

    sources, model = Researched(), Unavailable()
    with TestClient(create_app(MemoryStore(), sources, model)) as client:
        saved = evaluated(client)
        assert saved['evaluation']['completeness'] == 'complete'
        sources.goal['skills'][0].update(version=2, evidence='Python required for automation')
        sources.goal['version'] += 1
        changed = client.get('/api/v1/assessments/current', headers=H).json()
        assert [change['ref'] for change in changed['evaluation']['goal_changes']] == ['job:req1']

        def refresh():
            version = client.get('/api/v1/assessments/operation', headers=H).json()['version']
            if background:
                start = client.post('/api/v1/assessments', headers=H, json={
                    'expected_version': version, 'mutation_id': str(uuid4()), 'allow_partial': True})
                assert start.status_code == 202, start.text
                return finish(client)['operation']['status']
            return client.post('/api/v1/assessments/requirements/refresh', headers=H,
                               json={'expected_version': version}).status_code

        model.offline = True
        assert refresh() == ('failed' if background else 502)
        failed = client.get('/api/v1/assessments/current', headers=H).json()
        assert failed['result'] == saved['result']
        assert failed['evaluation']['goal_changes'] == changed['evaluation']['goal_changes']
        model.offline = False
        assert refresh() == ('succeeded' if background else 200)
        current = client.get('/api/v1/assessments/current', headers=H).json()
        assert current['result']['id'] != saved['result']['id']
        assert [gap['ref'] for gap in current['result']['job_skill_gaps']] == ['job:req1']
        assert current['evaluation']['goal_changes'] == []


def test_status_reuses_saved_result_and_reports_partial_research_without_staleness():
    model=Interpreter()
    with TestClient(create_app(MemoryStore(),Sources(),model)) as client:
        assert client.get('/api/v1/assessments/current',headers=H).json()['evaluation']['freshness']=='missing'
        state=evaluated(client)
        status=state['evaluation']
        assert status=={'freshness':'current','processing':'idle','completeness':'partial','evaluated_at':state['result']['created_at'],'reasons':[],'goal_changes':[]}
        calls=(model.calls,model.skill_calls)
        for route in ('current','context','dashboard-source'):
            assert client.get('/api/v1/assessments/'+route,headers=H).json()['evaluation']==status
        assert (model.calls,model.skill_calls)==calls


@pytest.mark.parametrize('change,reason',[
    ('cv','cv_changed'),('goal','goal_changed'),('level','evidence_changed'),('evidence','evidence_changed')])
def test_cv_goal_and_review_overlay_changes_make_the_saved_evaluation_outdated(change,reason):
    sources=Sources()
    with TestClient(create_app(MemoryStore(),sources,Interpreter())) as client:
        state=evaluated(client)
        if change=='cv':sources.source['cv_version']+=1
        if change=='goal':sources.goal.update(version=2,target_revision=2)
        if change=='level':sources.source['items'][0]['skill_claims'][0]['skill_level']={'level':3}
        if change=='evidence':sources.source['items'][0]['description']='Changed personal evidence.'
        current=client.get('/api/v1/assessments/current',headers=H).json()
        assert current['stale'] and current['result']['id']==state['result']['id']
        assert current['evaluation']['freshness']=='outdated' and reason in current['evaluation']['reasons']


def test_declared_skills_and_profile_edits_never_make_the_saved_evaluation_outdated():
    class Edited(Sources):
        profile={'version':1,'education':None,'onboarding_complete':True}
        async def account(self,token):return {'id':self.owner,'token':token,'profile':self.profile}
    sources=Edited();model=Interpreter()
    with TestClient(create_app(MemoryStore(),sources,model)) as client:
        state=evaluated(client)
        calls=(model.calls,model.skill_calls)
        sources.source['declarations']=[{'id':'manual1','name':'Docker','description':'I containerised my own API.','contributions':[]}]
        sources.source['declarations_version']+=1
        sources.profile={**sources.profile,'version':2,'education':{'degree':'BSc Computing'}}
        current=client.get('/api/v1/assessments/current',headers=H).json()
        assert not current['stale'] and not current['updating'] and current['blocked_by'] is None
        assert current['evaluation']['freshness']=='current' and current['evaluation']['reasons']==[]
        assert current['result']['id']==state['result']['id'] and (model.calls,model.skill_calls)==calls
        context=client.get('/api/v1/assessments/context',headers=H).json()
        assert (context['input_hash'],context['planning_hash'])==(state['result']['input_hash'],state['result']['planning_hash'])
        sources.source['cv_version']+=1
        assert 'cv_changed' in client.get('/api/v1/assessments/current',headers=H).json()['evaluation']['reasons']


def test_research_expiring_and_a_new_day_never_make_the_saved_evaluation_outdated():
    from datetime import datetime, timedelta, timezone
    class Researched(Sources):
        def __init__(self):
            super().__init__()
            self.source['items'][0]['ongoing']=True
            self.goal['non_skill_requirements']=[{'requirement_id':'n1','description':'Available to start in January'}]
            self.expires=datetime.now(timezone.utc)+timedelta(hours=1)
        async def read(self,service,path,token,params=None):
            if service!='career':return await super().read(service,path,token,params)
            interview={'status':'completed','expires_at':self.expires.isoformat(),
                'findings':[{'finding_id':'q1','field':'interview_questions','value':'Explain a Python project'}]}
            research={'_id':'research1','version':1,'research_status':'succeeded',
                'intelligence':{'expires_at':self.expires.isoformat(),'categories':{'interview_intelligence':interview}}}
            return {'ready':True,'goal':self.goal,'selection_version':1,'research':research}
    sources=Researched();model=Interpreter()
    with TestClient(create_app(MemoryStore(),sources,model)) as client:
        saved=evaluated(client)
        calls=model.calls
        sources.expires=datetime.now(timezone.utc)-timedelta(days=30)
        current=client.get('/api/v1/assessments/current',headers=H).json()
        context=client.get('/api/v1/assessments/context',headers=H).json()
        assert current['evaluation']['freshness']=='current' and not current['stale'] and not current['updating']
        assert current['result']['id']==saved['result']['id'] and model.calls==calls
        assert context['research_coverage']=='available' and context['inputs']['as_of_date'] is None
        assert any(gap['ref']=='interview:q1' for gap in current['result']['interview_prep_gaps'])


def test_source_outage_retains_result_but_never_reports_current():
    class Unavailable(Sources):
        unavailable=False
        async def read(self,*args,**kwargs):
            if self.unavailable:raise Problem('Synthetic upstream unavailable.',503,'upstream')
            return await super().read(*args,**kwargs)
    sources=Unavailable()
    with TestClient(create_app(MemoryStore(),sources,Interpreter())) as client:
        saved=evaluated(client)
        sources.unavailable=True
        current=client.get('/api/v1/assessments/current',headers=H).json()
        assert current['stale'] and not current['ready'] and current['result']['id']==saved['result']['id']
        assert current['evaluation']['freshness']=='unavailable'
        assert current['blocked_by']=='sources_unavailable' and not current['updating']


def test_outdated_and_evaluating_are_independent_and_old_scoring_is_not_reused():
    snapshot={'ready':True,'inputs':{'goal_version':2},'input_hash':'new'}
    row={'result':{'inputs':{'goal_version':1},'input_hash':'old','skill_profile':{'status':'evaluated','rubric_version':'old'}},'pending':{'status':'running'}}
    status=evaluation_status(row,snapshot)
    assert status['freshness']=='outdated' and status['processing']=='evaluating'
    assert set(status['reasons'])=={'goal_changed','evaluation_update_required'}


def test_review_rating_change_during_evaluation_cannot_publish_an_old_snapshot():
    sources=Sources()
    class ChangedReview(Interpreter):
        async def generate(self,schema,instructions,context):
            value=await super().generate(schema,instructions,context)
            sources.source['items'][0]['skill_claims'][0]['skill_level']={'level':2}
            return value
    with TestClient(create_app(MemoryStore(),sources,ChangedReview())) as client:
        client.post('/api/v1/assessments',headers=H,json={'expected_version':0,'mutation_id':str(uuid4()),'allow_partial':True})
        state=finish(client)
    assert state['result'] is None and state['operation']['error']['code']=='inputs_changed'


def test_a_new_as_of_date_alone_is_a_date_change_not_an_evidence_change():
    inputs={'evidence_hash':'e','declarations_version':1,'profile_version':1,'as_of_date':'2026-12-04'}
    row={'result':{'inputs':inputs,'input_hash':'old','skill_profile':{'status':'evaluated','rubric_version':RUBRIC_VERSION}}}
    snapshot={'ready':True,'inputs':{**inputs,'as_of_date':'2026-12-05'},'input_hash':'new'}
    assert evaluation_status(row,snapshot)['reasons']==['date_changed']


def test_setup_blocker_is_suppressed_while_a_skill_refresh_claim_is_unexpired():
    snapshot={'ready':True,'inputs':{},'input_hash':'new'}
    claimed={'skill_refresh':{'name':'Python','token':'t','until':time.time()+60}}
    assert evaluation_blocker(claimed,snapshot,False) is None
    expired={'skill_refresh':{'name':'Python','token':'t','until':time.time()-1}}
    assert evaluation_blocker(expired,snapshot,False)=='model_unavailable'
