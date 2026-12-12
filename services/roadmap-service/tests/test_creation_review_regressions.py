"""Regression cases found while reviewing automatic roadmap activation."""
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore, Problem
from app.main import create_app
from planner_fixtures import assignment, draft, milestone, NOW
from test_planner_flow import Scripted, Sources, configure, finish, read, H, PREFIX, parts, week_draft, task
from test_automatic_creation import create


def test_r2_update_with_all_weeks_scheduled_preserves_tasks_and_activates_outline():
    short=draft(milestones=[milestone(estimated_minutes=155,projected_end='2030-01-13')],
        assignments=[assignment(),assignment('a2',title='Document the endpoint (Part 1 of 2)',task='Document the endpoint.',duration_minutes=50),
            assignment('a3',title='Document the endpoint (Part 2 of 2)',task='Document the endpoint.',duration_minutes=45,prerequisites=['a2'])])
    updated={**short,'summary':'Updated outline with the existing scheduled work.'}
    model=Scripted([short,updated])
    with TestClient(create_app(MemoryStore(),Sources(),model,clock=lambda:NOW)) as client:
        state,_=create(client,configure(client,target_date='2030-01-13',break_minutes_per_hour=0,weekly_minutes=1260,
            blocks=[{'day':2,'start_time':'19:00','duration_minutes':180}]))
        assert state['operation']['status']=='succeeded'
        before=state['planner']['active']['editable_tasks']
        blocks=state['planner']['week_blocks']
        state,_=create(client,state)
        assert state['operation']['status']=='succeeded',state['operation']
        assert state['planner']['active']['summary']==updated['summary']
        assert state['planner']['outline_active']['summary']==updated['summary']
        after=[t for t in state['planner']['active']['editable_tasks'] if not t.get('removed')]
        assert sorted(t['title'] for t in after)==sorted(t['title'] for t in before) and {t['id'] for t in after}.isdisjoint(t['id'] for t in before)
        assert [(b['week_start'],b['revision']) for b in state['planner']['week_blocks']]==[(blocks[0]['week_start'],2)]
        assert model.schemas==['OutlineDraft','WeekDraft','TaskDesignBatch','OutlineDraft','WeekDraft','TaskDesignBatch']
        assert state['planner']['outline_candidate'] is None and state['planner']['first_week']['status']=='planned'


def test_r2_update_replans_the_accepted_current_week_and_keeps_finished_work():
    short=draft(milestones=[milestone(estimated_minutes=155,projected_end='2030-01-13')],
        assignments=[assignment(),assignment('a2',title='Document the endpoint (Part 1 of 2)',task='Document the endpoint.',duration_minutes=50),
            assignment('a3',title='Document the endpoint (Part 2 of 2)',task='Document the endpoint.',duration_minutes=45,prerequisites=['a2'])])
    updated={**short,'summary':'Updated outline that adds logging.'}
    replanned=week_draft([task('r1','Add request logging',60),task('r2','Write a health check',45)])
    model=Scripted([short,updated],weeks=[week_draft(short['assignments']),replanned])
    with TestClient(create_app(MemoryStore(),Sources(),model,clock=lambda:NOW)) as client:
        state,_=create(client,configure(client,target_date='2030-01-13',break_minutes_per_hour=0,weekly_minutes=1260,
            blocks=[{'day':2,'start_time':'19:00','duration_minutes':180}]))
        finished=next(t for t in state['planner']['active']['editable_tasks'] if t['generated_key']=='a1')
        response=client.post(PREFIX+'/tasks/status',headers=H,json={'expected_version':state['version'],'mutation_id':str(uuid4()),'task_id':finished['id'],'status':'completed'})
        assert response.status_code==200,response.text
        state,_=create(client,response.json())
        assert state['operation']['status']=='succeeded',state['operation']
        planner=state['planner']
        assert model.sent('WeekDraft')[-1]['week_start']=='2030-01-07'
        kept={t['generated_key']:t for t in planner['active']['editable_tasks'] if not t.get('removed')}
        assert set(kept)=={'a1','r1','r2'} and kept['a1']['status']=='completed' and kept['a1']['id']==finished['id'] and kept['a1']['schedule']==finished['schedule']
        block,=planner['week_blocks']
        assert block['revision']==2 and not block.get('needs_review') and 'partial_plan' not in {r['code'] for r in block['target']['reasons']} and set(block['task_ids'])=={t['id'] for t in kept.values()}
        assert planner['first_week']=={**planner['first_week'],'outline_id':planner['outline_active']['id'],'week_start':'2030-01-07','status':'planned'}


@pytest.mark.parametrize('change_after',[1,2])
def test_r3_availability_changed_after_week_check_prevents_first_week_publication(change_after):
    class ChangingAvailability(Sources):
        changed=False
        week_written=False
        checked=0
        async def read(self,service,path,token,params=None):
            result=await super().read(service,path,token,params)
            if path.endswith('/context') and self.week_written:self.checked+=1
            if self.checked==change_after and not self.changed:
                self.periods=[{'start_date':'2030-01-09','end_date':'2030-01-27','weekly_hours':0}]
                self.changed=True
            return result
    source=ChangingAvailability()
    class MarkWeek(Scripted):
        async def generate(self,schema,instructions,context):
            result=await super().generate(schema,instructions,context)
            if schema.__name__=='WeekDraft':source.week_written=True
            return result
    store=MemoryStore()
    with TestClient(create_app(store,source,MarkWeek([draft()]),clock=lambda:NOW)) as client:
        state,_=create(client,configure(client))
        assert source.changed
        planner=state['planner']
        assert state['operation']['status']=='failed',state['operation']
        assert planner['first_week']['status']=='failed' and planner['first_week']['attempts']==2
        assert planner['active']['editable_tasks']==[] and planner['week_blocks']==[] and planner['week_candidate'] is None
        assert [result['id'] for result in store.results.values()]==[planner['active']['id']]


def test_r4_retry_after_capture_and_publication_failure_keeps_one_coherent_attempt():
    class CaptureThenFail(MemoryStore):
        first=True
        def cas(self,owner,version,row):
            if self.first and (row.get('last_operation') or {}).get('status')=='succeeded':
                self.first=False
                raise Problem('Synthetic publication failure.',503,'storage')
            return super().cas(owner,version,row)
    source=Sources()
    model=Scripted([draft(summary='First attempt'),draft(summary='Second attempt')],
        weeks=[week_draft([task('second','Build second endpoint')])])
    with TestClient(create_app(CaptureThenFail(),source,model,clock=lambda:NOW)) as client:
        state,body=create(client,configure(client))
        assert state['operation']['status']=='failed' and state['planner']['active'] is None
        response=client.post(PREFIX+'/outlines/generate',headers=H,json=body)
        assert response.status_code==202,response.text
        state=finish(client);planner=state['planner'];active=planner['active']
        assert state['operation']['status']=='succeeded',state['operation']
        assert active['summary']==planner['outline_active']['summary']=='Second attempt'
        assert [t['title'] for t in active['editable_tasks']]==['Build second endpoint']
        assert planner['week_blocks'][0]['task_ids']==[t['id'] for t in active['editable_tasks']]
        history=client.get('/api/v1/roadmaps/history/'+active['id'],headers=H)
        assert history.status_code==200 and history.json()==active
        replay=client.post(PREFIX+'/outlines/generate',headers=H,json=body)
        assert replay.status_code==202
        assert read(client)['planner']['active']==active
        assert model.schemas==['OutlineDraft','OutlineDraft','WeekDraft','TaskDesignBatch']
