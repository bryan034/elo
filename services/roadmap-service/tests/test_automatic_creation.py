"""Creation publishes tasks without a second request, with atomic failure and replay."""
import copy
from uuid import uuid4
from elo_shared.runtime import Problem
from planner_fixtures import draft
from test_planner_flow import (H, PREFIX, Scripted, accepted, client_for, configure, finish,
                               read, task, week_draft)

def create(client,state,**changes):
    body={'expected_version':state['version'],'mutation_id':str(uuid4()),'auto_accept':True,**changes}
    response=client.post(PREFIX+'/outlines/generate',headers=H,json=body)
    assert response.status_code==202,response.text
    return finish(client),body

def test_create_publishes_first_week_and_history_without_accept_request_and_replays_once():
    model=Scripted([draft()])
    with client_for(model) as client:
        state,body=create(client,configure(client))
        assert state['operation']['status']=='succeeded',state['operation']
        planner=state['planner'];active=planner['active']
        assert planner['outline_candidate'] is None and planner['week_candidate'] is None
        assert planner['outline_active']['status']=='accepted'
        assert planner['first_week']=={'week_start':'2030-01-07','status':'planned','attempts':1,'outline_id':planner['outline_active']['id'],'error':None}
        assert len(active['editable_tasks'])==1 and len(planner['active_sessions'])==1
        assert len(planner['week_blocks'])==1 and planner['week_blocks'][0]['status']=='accepted'
        assert active['pace_baseline_id']==active['id']
        history=client.get('/api/v1/roadmaps/history/'+active['id'],headers=H)
        assert history.status_code==200 and history.json()==active
        replay=client.post(PREFIX+'/outlines/generate',headers=H,json=body)
        assert replay.status_code==202
        reloaded=read(client)
        assert reloaded['version']==state['version'] and reloaded['planner']['active']==active
        assert model.schemas==['OutlineDraft','WeekDraft','TaskDesignBatch']

def test_a_failed_first_week_model_call_is_retried_within_the_same_run():
    model=Scripted([draft()],weeks=[Problem('Synthetic unavailable provider.',503,'model_provider'),week_draft([task('new','Write endpoint tests')])])
    with client_for(model) as client:
        state,_=create(client,configure(client))
        assert state['operation']['status']=='succeeded',state['operation']
        assert state['planner']['first_week']['status']=='planned' and state['planner']['first_week']['attempts']==1
        assert state['planner']['active_sessions'][0]['title']=='Write endpoint tests'
        assert model.schemas.count('WeekDraft')==2

def test_a_first_week_with_no_usable_draft_leaves_the_roadmap_active_and_the_week_failed():
    model=Scripted([draft()],weeks=[Problem('Synthetic unavailable provider.',503,'model_provider')]*4)
    with client_for(model) as client:
        state,_=create(client,configure(client))
        assert state['operation']['status']=='failed' and state['operation']['error']['code']=='model_output'
        planner=state['planner']
        assert planner['outline_active']['status']=='accepted' and planner['active']['editable_tasks']==[]
        assert planner['first_week']['status']=='failed' and planner['first_week']['attempts']==2
        assert planner['first_week']['error']['code']=='model_output'
        assert read(client)['planner']['first_week']['status']=='failed' and model.schemas.count('WeekDraft')==4
        assert planner['retry_week'] is None
        assert (planner['week_planning']['action'],planner['week_planning']['week_start'])==('plan_this','2030-01-07')

def test_failed_automatic_regeneration_preserves_saved_roadmap():
    model=Scripted([draft(),Problem('Synthetic unavailable provider.',503,'model_provider')])
    with client_for(model) as client:
        state=accepted(client)
        before=copy.deepcopy(state['planner']['active'])
        state,_=create(client,state)
        assert state['operation']['status']=='failed'
        assert state['planner']['active']==before
        assert state['planner']['outline_candidate'] is None and state['planner']['week_candidate'] is None


def test_checkpoints_never_save_an_automatic_creation_preview():
    from fastapi.testclient import TestClient
    from elo_shared.runtime import MemoryStore
    from planner_fixtures import NOW, OWNER
    from test_planner_flow import Sources
    from app.main import create_app
    from app.planning.state import planner_state
    store=MemoryStore();seen=[]
    class Watching(Scripted):
        async def generate(self,schema,instructions,context):
            saved=planner_state(store.load(OWNER))
            seen.append((schema.__name__,saved['outline_candidate'],saved['week_candidate']))
            return await super().generate(schema,instructions,context)
    with TestClient(create_app(store,Sources(),Watching([draft()]),clock=lambda:NOW)) as client:
        state,_=create(client,configure(client))
        assert state['operation']['status']=='succeeded',state['operation']
    assert [name for name,_,_ in seen]==['OutlineDraft','WeekDraft','TaskDesignBatch']
    assert all(outline is None and week is None for _,outline,week in seen)


def test_failed_automatic_creation_keeps_an_existing_outline_preview(legacy_previews):
    from test_planner_flow import generate
    model=Scripted([draft(),draft(),Problem('Synthetic unavailable provider.',503,'model_provider')])
    with client_for(model) as client:
        state=generate(client,accepted(client))
        preview=state['planner']['outline_candidate']
        assert preview is not None
        state,_=create(client,state)
        assert state['operation']['status']=='failed'
        assert state['planner']['outline_candidate']==preview
