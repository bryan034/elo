"""Canonical goals, cheap progress reads and lazy version-pinned evidence."""
import json
from bson import ObjectId
from tests.test_workspace import ingest,headers,BASE
from tests.test_opportunity import opportunity_flow,research
from tests.api_views import goal_content
from app.repositories.goals import now
from app.schemas.opportunity import Finding
from app.workflows.opportunity.domain import dedupe_findings


def test_workspace_has_one_goal_and_progress_omits_content(opportunity_flow):
    flow=opportunity_flow;ingest(flow);workspace,result,path=research(flow)
    assert 'review' not in workspace and 'research' not in workspace
    goal=workspace['current']['goal'];stored=flow[1].career_goals.find_one({'_id':ObjectId(goal['_id'])})
    assert 'content' not in stored and flow[1].career_goals.count_documents({'record_type':'requirement_review'})==0
    progress=flow[0].get(BASE+'/progress',headers=headers()).json()
    assert progress['goal_id']==goal['_id'] and progress['revision']==goal['version']
    assert not {'current','review','research','sources','findings'}&progress.keys()
    assert all(set(v)<= {'status','error_code'} for v in progress['categories'].values())
    assert len(json.dumps(progress))<3000
    assert 'research' not in result and 'evidence' not in result['sources'][0]
    assert all('quotes' not in f for c in result['categories'].values() for f in c['findings'])
    report=flow[1].interview_research.find_one({'_id':ObjectId(workspace['research_id'])})
    assert not {'skills','process','summaries'}&report.keys()


def test_current_goal_edits_keep_id_and_enforce_version_and_replay(opportunity_flow):
    flow=opportunity_flow;ingest(flow);workspace,_,_=research(flow)
    client=flow[0];goal=workspace['current']['goal'];content=goal_content(goal);content['summary']='Updated public role scope.'
    body={'session_id':workspace['session_id'],'expected_version':goal['version'],'content':content}
    key=headers();response=client.patch(BASE+'/review',headers=key,json=body)
    assert response.status_code==200,response.text
    updated=response.json()['current']['goal']
    assert updated['_id']==goal['_id'] and updated['version']==goal['version']+1
    assert client.patch(BASE+'/review',headers=key,json=body).json()['current']['goal']['version']==updated['version']
    assert client.patch(BASE+'/review',headers=headers(),json=body).status_code==409
    assert flow[1].career_goals.count_documents({})==1
    stored=flow[1].career_goals.find_one({'_id':ObjectId(goal['_id'])})
    assert stored['summary']=='Updated public role scope.' and 'content' not in stored


def test_evidence_is_lazy_owner_scoped_and_pinned_to_report(opportunity_flow):
    flow=opportunity_flow;ingest(flow);workspace,result,path=research(flow)
    finding=result['categories']['interview_intelligence']['findings'][0]
    url=path+'/findings/'+finding['finding_id']+'/evidence?research_id='+workspace['research_id']
    assert flow[0].get(url,headers=headers(other=True)).status_code==404
    response=flow[0].get(url,headers=headers());assert response.status_code==200,response.text
    data=response.json();assert data['quotes'] and data['sources'][0]['evidence']
    assert flow[0].get(url.replace(workspace['research_id'],'0'*24),headers=headers()).status_code==404
    progress=flow[0].get(path+'/progress',headers=headers()).json()
    assert 'sources' not in progress and 'findings' not in json.dumps(progress)


def test_committed_edit_recovers_after_activation_is_interrupted(opportunity_flow):
    from app.schemas.jd import SaveReview
    flow=opportunity_flow;ingest(flow);workspace,_,_=research(flow)
    app=flow[0].app;goal=workspace['current']['goal'];content=goal_content(goal);content['summary']='Persisted before activation.'
    key=headers()['Idempotency-Key'];digest='synthetic-chat-digest'
    app.state.review_store.save(goal['_id'],'11111111-1111-4111-8111-111111111111',key,
        SaveReview(expected_version=goal['version'],content=content),chat_receipt={'hash':digest})
    recovered=flow[0].get(BASE,headers=headers()).json()
    assert recovered['revision']==goal['version']+1 and recovered['current']['goal']['summary']=='Persisted before activation.'
    assert app.state.workspace_store.chat_replay('11111111-1111-4111-8111-111111111111',key,digest,workspace['session_id'])


def test_older_workspace_adopts_current_goal_before_editing(opportunity_flow):
    flow=opportunity_flow;ingest(flow);workspace,_,_=research(flow)
    goal=workspace['current']['goal'];owner='11111111-1111-4111-8111-111111111111'
    retired=ObjectId();flow[1].career_goals.insert_one({'_id':retired,'user_id':owner,'record_type':'requirement_review','content':{'role':'Obsolete role'}})
    flow[1].career_state.update_one({'_id':owner},{'$set':{'workspace.review_id':str(retired),'workspace.revision':3}})
    current=flow[0].get(BASE,headers=headers()).json()
    assert current['current']['goal']['_id']==goal['_id'] and current['current']['goal']['role']==goal['role']
    assert current['revision']==current['current']['goal']['version']==3
    content=goal_content(current['current']['goal']);content['summary']='Edit the canonical goal.'
    response=flow[0].patch(BASE+'/review',headers=headers(),json={'session_id':current['session_id'],'expected_version':3,'content':content})
    assert response.status_code==200,response.text
    assert response.json()['current']['goal']['_id']==goal['_id'] and response.json()['revision']==4


def test_a_repeated_finding_keeps_its_first_identity_and_wording():
    first=Finding(finding_id='f'+'a'*16,field='application_timeline',value='Summer applications open in January.',source_ids=['a'],quotes=['Applications open in January.'],
        confidence='medium',evidence_type='third_party',scope='exact',last_verified_at=now())
    reworded=first.model_copy(update={'value':'Applications for summer open in January.'})
    corroborating=first.model_copy(update={'finding_id':'f'+'b'*16,'source_ids':['b'],'confidence':'low'})
    result=dedupe_findings('interview_intelligence',[first,reworded,corroborating])
    assert [(f.finding_id,f.value,f.source_ids,f.confidence) for f in result]==[(first.finding_id,first.value,['a','b'],'low')]
