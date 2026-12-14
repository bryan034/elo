"""Real Assessment/Roadmap HTTP + disposable MongoDB smoke, synthetic upstreams/models.

Run with the service dependencies installed and an explicit MONGODB_TEST_URI.
No environment files or application databases are read. All temporary databases
start with elo_planning_smoke_. No external provider calls are possible.
"""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
from uuid import uuid4
import httpx
from pymongo import MongoClient

ROOT=Path(__file__).resolve().parents[2]
FIXTURE=r'''
from fastapi import FastAPI,Request
app=FastAPI()
OWNER='11111111-1111-4111-8111-111111111111'
@app.get('/health')
def health():return {'status':'ok'}
@app.get('/api/v1/profile/auth/session')
def account(request:Request):
    return {'id':OWNER if request.headers.get('authorization')=='Bearer synthetic-session' else '22222222-2222-4222-8222-222222222222','email_verified':True,'name':'Synthetic User','provider':'email'}
@app.get('/api/v1/profile')
def profile():return {'version':1,'onboarding_complete':True,'weekly_hours':7,'availability_periods':[],'education':None}
@app.get('/api/v1/profile/capabilities')
def declarations():return {'version':0,'declarations':[]}
@app.get('/api/v1/cv')
def listing():return {'selection':{'cv_id':'cv1','version':1},'cvs':[]}
@app.get('/api/v1/cv/cv1')
def cv():return {'id':'cv1','version':1,'status':'ready','file_name':'synthetic.docx','effective_version':1,'profile_reviewed_effective_version':1}
@app.get('/api/v1/cv/cv1/assessment-input')
def source():return {'cv_id':'cv1','cv_version':1,'extraction_version':1,'effective_version':1,'selection_version':1,'declarations_version':0,'skills':[],'declarations':[],
 'items':[{'id':'item1','kind':'project','title':'Synthetic project','description':'I built an API using Python.','provenance':'user_clarified','removed':False,
 'evidence':[{'id':'e1','excerpt':'I built an API using Python.','location':'answer'}],
 'skill_claims':[{'name':'Python','attribution':'personal','assistance':'independent','support_uncertain':False,'proficiency':None,'experience_months':None,'evidence_type':'user_clarified','evidence':[{'id':'e1','excerpt':'I built an API using Python.','location':'answer'}]}]},
          {'id':'listed','kind':'skill','title':'Python','description':'Python','removed':False,
           'skill_claims':[{'name':'Python','attribution':'personal','evidence':[{'excerpt':'Python'}]}]}]}
@app.get('/api/v1/career/assessment-input')
def career():return {'ready':True,'selection_version':1,'research':None,'goal':{'_id':'012345678901234567890123','version':1,'role':'Developer','target_type':'specific_job','job_dates':[],
 'skills':[{'item_id':'req1','name':'Python','category':'Technical','priority':'required','origin':'employer','evidence':'Python is required.','group_operator':'all'}],'non_skill_requirements':[]}}
'''
ASSESS=r'''
from app.main import create_app
from app.dev_sample import respond
from app.schemas import PlanBatch, SkillBatch
class Model:
 configured=True
 async def generate(self,schema,instructions,context):
  if issubclass(schema, PlanBatch):
   return schema.model_validate(respond(schema,context))
  if issubclass(schema, SkillBatch):
   return schema(skills=[
    {'skill_key':skill['key'],'category':'Technical coding','relevance':'high','competence_score':3,'required_score':5,
     'explanation':'Used independently in the synthetic API project.','evidence_refs':[skill['sources'][0]['ref']],
     'requirement_refs':[r['ref'] for r in context['goal']['requirements']]}
    for skill in context['skills']])
  return schema.model_validate({'outcomes':[{'requirement_ref':r['ref'],'components':[{'dimension':'capability','status':'supported','explanation':'Declared personal API project.','evidence_refs':['cv:item1:claim:0']}],'recommendation':'Practise explaining the API decisions.','mapping_method':'canonical','mapping_reason':'Same shared Python identity.','demonstrated_level':3,'required_level':5,'score_explanation':'Used Python in one project.'} for r in context['requirements']]})
app=create_app(model=Model())
'''
ROADMAP=r'''
from datetime import datetime,timezone
from app.main import create_app
from app.planning.dev_sample import respond
from app.schemas.roadmap import ChatTurn
BLOCKS=[{'day':d,'start_time':'19:00','duration_minutes':60} for d in (2,3,4)]+[{'day':5,'start_time':'10:00','duration_minutes':120}]
class Model:
 configured=True
 async def generate(self,schema,instructions,context,max_tokens=8192):
  if schema is ChatTurn:
   return ChatTurn.model_validate({'reply':'Review the settings and generate your outline.','settings':{'target_date':'2030-02-01','weekly_minutes':420,'preferred_session_minutes':60,'break_minutes_per_hour':0,'blocks':BLOCKS,'blackouts':[{'frequency':'once','start_date':'2030-01-12'}]}})
  return schema.model_validate(respond(schema,context))
# Wednesday 2030-01-09, 08:00 in Singapore: a partial first week with one blackout.
app=create_app(model=Model(),clock=lambda:datetime(2030,1,9,0,0,tzinfo=timezone.utc))
'''
def port():
    with socket.socket() as s:s.bind(('127.0.0.1',0));return s.getsockname()[1]
def main():
    uri=os.getenv('MONGODB_TEST_URI')
    if not uri:raise SystemExit('Set an explicit disposable MONGODB_TEST_URI.')
    client=MongoClient(uri,serverSelectionTimeoutMS=3000);client.admin.command('ping')
    prefix='elo_planning_smoke_'+uuid4().hex[:16]
    fixture_port,assess_port,roadmap_port=port(),port(),port()
    urls={'PROFILE_SERVICE_URL':f'http://127.0.0.1:{fixture_port}','CV_SERVICE_URL':f'http://127.0.0.1:{fixture_port}',
          'CAREER_SERVICE_URL':f'http://127.0.0.1:{fixture_port}','ASSESSMENT_SERVICE_URL':f'http://127.0.0.1:{assess_port}'}
    processes=[]
    def start(code,service,number):
        env={'PATH':os.environ['PATH'],'PYTHONPATH':str(ROOT/'packages/elo-shared')+os.pathsep+str(ROOT/f'services/{service}-service'),
             **urls,'MONGODB_URI':uri,'MONGODB_DATABASE':prefix+'_'+service}
        runner=code+f"\nimport uvicorn\nuvicorn.run(app,host='127.0.0.1',port={number},access_log=False,log_level='error')\n"
        process=subprocess.Popen([sys.executable,'-c',runner],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        processes.append(process)
        for _ in range(100):
            if process.poll() is not None:raise AssertionError(service+' smoke server exited')
            try:
                if httpx.get(f'http://127.0.0.1:{number}/health',trust_env=False).status_code==200:return process
            except httpx.HTTPError:pass
            time.sleep(.05)
        raise AssertionError(service+' smoke server did not start')
    try:
        start(FIXTURE,'roadmap',fixture_port);start(ASSESS,'assessment',assess_port);roadmap=start(ROADMAP,'roadmap',roadmap_port)
        with httpx.Client(base_url=f'http://127.0.0.1:{roadmap_port}',headers={'Authorization':'Bearer synthetic-session'},trust_env=False,timeout=15) as http:
            def read():
                response=http.get('/api/v1/roadmaps/workspace');assert response.status_code==200,response.text;return response.json()
            state=read();assert state['context']['ready'] and not state['active']
            def finish():
                for _ in range(100):
                    state=read()
                    if (state['operation'] or {}).get('status') in ('succeeded','failed'):return state
                    time.sleep(.1)
                raise AssertionError('operation did not finish')
            body={'expected_version':state['version'],'mutation_id':str(uuid4()),'message':'Seven hours a week until 1 February, not on 12 January.','allow_partial_assessment':True}
            assert http.post('/api/v1/roadmaps/messages',json=body).status_code==202
            state=finish();assert state['operation']['status']=='succeeded',state['operation']
            runway=state['planner']['runway']
            assert runway['can_generate'] and runway['weeks'][0]['partial'] and runway['weeks'][0]['usable_minutes']==180,runway['issues']
            assert (runway['weeks'][0]['preferred_minutes'],runway['weeks'][0]['overflow_minutes'])==(180,0),runway['weeks'][0]
            assert state['planner']['inputs']['experience'] and not state['planner']['outline_candidate']
            assessment_url=f'http://127.0.0.1:{assess_port}/api/v1/assessments'
            before=http.get(assessment_url+'/current')
            before.raise_for_status()
            evaluation=http.post(assessment_url,json={'expected_version':before.json()['version'],'mutation_id':str(uuid4()),'allow_partial':True})
            assert evaluation.status_code==202,evaluation.text
            for _ in range(100):
                result=http.get(assessment_url+'/current')
                result.raise_for_status()
                operation=result.json().get('operation') or {}
                if operation.get('status') in ('succeeded','failed'):
                    break
                time.sleep(.1)
            assert operation.get('status')=='succeeded',operation
            profile=result.json()['result']['skill_profile']
            assert profile['status']=='evaluated' and [skill['name'] for skill in profile['skills']]==['Python'],profile
            assert profile['skills'][0]['evidence_refs']==['cv:item1:claim:0']
            body={'expected_version':state['version'],'mutation_id':str(uuid4()),'allow_partial_assessment':True,'auto_accept':True}
            initial=http.post('/api/v1/roadmaps/planner/outlines/generate',json=body)
            assert initial.status_code==202,initial.text
            outline_id=initial.json()['operation']['id']
            state=finish();assert state['operation']['status']=='succeeded',state['operation']
            planner=state['planner'];outline=planner['outline_active']
            assert outline['assessment']['research_coverage']=='unavailable'
            assert state['assessment']['job_skill_gaps'][0]['match_status']=='supported'
            assert outline['closing_plans'] and outline['weeks'][0]['items']
            assert planner['first_week']['status']=='planned' and state['operation']['id']!=outline_id
            assert planner['active']['editable_tasks'][0]['brief_item_id']==outline['weeks'][0]['items'][0]['id']
            identifier=planner['active']['id'];session=planner['active']['assignments'][0]['id']
            assert http.post('/api/v1/roadmaps/planner/outlines/generate',json=body).status_code==202
            assert read()['planner']['active']['id']==identifier
            response=http.post('/api/v1/roadmaps/planner/assignments/status',json={'expected_version':state['version'],'mutation_id':str(uuid4()),'assignment_id':session,'status':'completed','evidence_note':'Explanation written.'})
            assert response.status_code==200,response.text
            updated=response.json()
            completed=updated['planner']['active']
            skill=next(skill for skill in updated['context']['skill_levels'] if skill['name']=='Python')
            assert skill['practice_points']==0.2 and skill['level']==round(skill['assessed_level']+0.2,2)
            roadmap.terminate();roadmap.wait(timeout=10);start(ROADMAP,'roadmap',roadmap_port)
            state=read();assert state['planner']['active']==completed and state['planner']['active']['assignments'][0]['evidence_note']=='Explanation written.' and len(state['messages'])==2
            assert http.get('/api/v1/roadmaps/history/'+completed['id']).json()['schema_version']=='roadmap-v2'
            assert http.get('/api/v1/roadmaps/history/'+completed['id'],headers={'Authorization':'Bearer synthetic-other'}).status_code==404
            old={'buffer_percent':20,'checkin_day':4,'checkin_time':'18:00'}
            before=read()
            database=client[prefix+'_roadmap'];saved=database.workspaces.find_one({'planner.active.id':completed['id']})
            rules=saved['planner']['config']['blackouts']
            database.workspaces.update_one({'_id':saved['_id']},{'$set':{**{f'planner.config.{k}':v for k,v in old.items()},**{f'planner.active.config.{k}':v for k,v in old.items()},
                'planner.config.blackout_dates':[rule['start_date'] for rule in rules]},'$unset':{'planner.config.blackouts':''}})
            database.roadmaps.update_one({'_id':completed['id']},{'$set':{f'config.{k}':v for k,v in old.items()}})
            roadmap=processes[-1];roadmap.terminate();roadmap.wait(timeout=10);start(ROADMAP,'roadmap',roadmap_port)
            cleaned=database.workspaces.find_one({'_id':saved['_id']})
            removed={*old,'blackout_dates'}
            assert not removed&cleaned['planner']['config'].keys() and not removed&cleaned['planner']['active']['config'].keys()
            assert not removed&database.roadmaps.find_one({'_id':completed['id']})['config'].keys()
            assert cleaned['version']==saved['version'] and [r['start_date'] for r in cleaned['planner']['config']['blackouts']]==[r['start_date'] for r in rules]
            state=read();assert state['planner']['active']['assignments']==completed['assignments'] and state['version']==before['version']
            assert http.get('/api/v1/roadmaps/history/'+completed['id']).status_code==200
            print(json.dumps({'status':'passed','checks':['real cross-service HTTP snapshots','one score for repeated CV skill claims','saved Evaluation and roadmap Assessment','explicit partial research','chat-collected settings','calculated runway','validated timed plan','weekly briefs and a separate first-week operation','idempotent lost-response retry','session completion and evidence','Assessment practice points','restart persistence','owner isolation','no external provider calls']}))
    finally:
        for process in processes:
            if process.poll() is None:process.terminate()
        for process in processes:
            try:process.wait(timeout=10)
            except subprocess.TimeoutExpired:process.kill();process.wait()
        for service in ('assessment','roadmap'):client.drop_database(prefix+'_'+service)
        client.close()
if __name__=='__main__':main()
