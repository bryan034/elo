import copy
from datetime import timedelta
from uuid import uuid4

import pytest

from app.clients.decisions import DecisionsError
from app.schemas.curate import CurationDraft
from planner_fixtures import NOW, OWNER, assignment
from test_planner_flow import (
    H, PREFIX, Clock, Scripted, Sources, accepted, chat, client_for, long_draft, post, read, week_draft,
)

CURATE = PREFIX+'/tasks/curate'


def exercise(key='join', title='Compare inner and left joins', date='2030-01-16', minutes=45, **changes):
    return {'key':key,'title':title,'date':date,'duration_minutes':minutes,'label':'SQL joins','category':'practice',
        'instructions':'Write two join queries and compare their results.',
        'description':'Compare how two join types handle unmatched rows.',
        'outcome':'You have two queries and a note comparing their results.',
        'completion_outcome':'Both queries run and the note explains the unmatched row.',
        'steps':[{'text':'Run both queries on the sample tables.', 'minutes':minutes-10},
                 {'text':'Check the unmatched row and explain the difference.', 'minutes':10}],
        'check_questions':['What happens to an unmatched row in a left join?'],
        'materials':['PostgreSQL documentation, Joined Tables'],
        'skill_gains':[{'skill':'SQL','points':0.1}],**changes}


class CuratingModel(Scripted):
    def __init__(self, *drafts, chats=()):
        super().__init__([long_draft()],chats=chats,weeks=[week_draft([assignment()])])
        self.curations=list(drafts)

    async def generate(self,schema,instructions,context):
        if schema is not CurationDraft:
            return await super().generate(schema,instructions,context)
        self.contexts.append(copy.deepcopy(context))
        self.schemas.append(schema.__name__)
        draft=self.curations.pop(0)
        return schema.model_validate({'tasks':draft() if callable(draft) else draft})


def payload(state, dates=(), request='  Help me practise SQL.  ', **changes):
    return {'expected_version':state['version'],'mutation_id':str(uuid4()),'request':request,'dates':list(dates),**changes}


def curate(client,state,*dates):
    response=client.post(CURATE,headers=H,json=payload(state,dates))
    assert response.status_code==200,response.text
    return response.json()


def by_title(state,title):
    return next(task for task in state['planner']['active']['editable_tasks'] if task['title']==title)


def turn(dates):
    return {'reply':'I’ll help with that.','task_curation':{'request':'Practise SQL joins.','dates':dates}}


def test_free_adviser_curates_a_rich_task_and_adds_it_to_the_accepted_week():
    item=exercise(date='2030-01-09',minutes=30)
    model=CuratingModel([item],chats=[turn([item['date']])])
    with client_for(model,Sources('free')) as client:
        before=accepted(client,break_minutes_per_hour=0)
        before=post(client,'/sessions/add',before,session={'title':'Read query basics','date':'2030-01-08','duration_minutes':30})
        after=chat(client,before,'Help me add a SQL joins task today.')
        assert after['operation']['status']=='succeeded'
        assert after['messages'][-1]['content'].endswith('on 2030-01-09 at 20:00.')
        task=by_title(after,item['title'])
        assert task['origin']=='generated'
        for field in ('category','outcome','steps','materials','check_questions','completion_outcome','label','description'):
            assert task[field]==item[field]
        assert [(gain['name'],gain['points']) for gain in task['skill_gains']]==[('SQL',0.1)]
        assert task['id'] in after['planner']['week_blocks'][0]['task_ids']
        session=next(row for row in after['planner']['active_sessions'] if row['task_id']==task['id'])
        assert (session['date'],session['start_time'],session['steps'])==('2030-01-09','20:00',item['steps'])
        assert by_title(read(client),item['title'])==task

        sent,=model.sent('CurationDraft')
        assert sent['allowed_dates']==['2030-01-09']
        assert sent['availability']==[{'date':'2030-01-09','free_minutes':30,'session_minutes':30,
                                      'slots':[{'start':'20:00','end':'20:30'}]}]
        assert sent['time_zone']=='Asia/Singapore' and sent['daily_limit_minutes']==120
        assert sent['briefs']['2030-01-09']['objective']
        assert [task['title'] for task in sent['planned_tasks']]==['Write one tested endpoint','Read query basics']
        assert [task['title'] for task in sent['backlog']]==['Read query basics']
        assert 'SQL' in sent['skills'] and any(skill['name']=='SQL' for skill in sent['skill_levels'])


def test_route_retries_a_task_over_the_session_cap_and_preserves_dependency_order():
    first=exercise(minutes=60)
    later=exercise('anti','Find unmatched rows with an anti join','2030-01-19',30,prerequisites=['join'])
    model=CuratingModel([exercise(minutes=75),later],[later,first])
    with client_for(model) as client:
        before=accepted(client)
        after=curate(client,before,first['date'],later['date'])
        assert [(item['title'],item['date'],item['duration_minutes']) for item in after['curated']]==[
            (first['title'],first['date'],60),(later['title'],later['date'],30)]
        assert by_title(after,later['title'])['prerequisites']==[after['curated'][0]['task_id']]
        initial,retry=model.sent('CurationDraft')
        assert initial['request']=='Help me practise SQL.'
        assert initial['session_minutes']==initial['preferred_session_minutes']==60
        assert 'at most 60' in retry['validation_errors'][0]


def test_route_reports_a_date_without_a_slot_and_keeps_tasks_that_fit():
    draft=[exercise(),exercise('extra','Group joined rows by region','2030-01-17',35)]
    model=CuratingModel(draft,[draft[0]])
    with client_for(model) as client:
        state=curate(client,accepted(client),'2030-01-16','2030-01-17')
        assert len(state['curated'])==1
        assert 'No free 35-minute slot on 2030-01-17' in state['message']
        assert len(model.sent('CurationDraft'))==2


def test_route_without_dates_offers_the_current_and_next_accessible_week():
    model=CuratingModel([exercise()])
    with client_for(model,Sources('free')) as client:
        assert curate(client,accepted(client))['curated'][0]['date']=='2030-01-16'
        sent,=model.sent('CurationDraft')
        assert sent['requested_dates']==[]
        assert sent['allowed_dates'][0]=='2030-01-09'
        assert '2030-01-16' in sent['allowed_dates']
        assert '2030-02-01' not in sent['allowed_dates']


def test_premium_can_curate_a_future_date_beyond_the_roadmap_target():
    model=CuratingModel([exercise(date='2030-01-30')])
    with client_for(model) as client:
        state=curate(client,accepted(client),'2030-01-30')
        assert state['curated'][0]['date']=='2030-01-30'
        assert by_title(state,exercise()['title'])['schedule'][0]['date']=='2030-01-30'


@pytest.mark.parametrize(('days','status','code'),[
    (['2030-01-08','2030-01-09'],422,'past_date'),
    (['2030-01-16','2030-01-30'],402,'premium_required'),
])
def test_curated_dates_are_rejected_before_the_model_runs(days,status,code):
    model=CuratingModel()
    with client_for(model,Sources('free')) as client:
        state=accepted(client)
        error=client.post(CURATE,headers=H,json=payload(state,days))
        assert (error.status_code,error.json()['code'])==(status,code)
        if status==402:
            assert '2030-01-09' in error.json()['detail']
            assert 'task title, the steps you’ll take and the date' in error.json()['detail']
        assert model.sent('CurationDraft')==[]
        assert read(client)['version']==state['version']


def test_free_with_no_future_access_gets_a_402_without_naming_dates():
    model=CuratingModel()
    clock=Clock()
    with client_for(model,Sources('free'),clock=clock) as client:
        state=accepted(client)
        clock.now=NOW+timedelta(days=30)
        error=client.post(CURATE,headers=H,json=payload(state))
        assert (error.status_code,error.json()['code'])==(402,'premium_required')
        assert 'no accessible dates' in error.json()['detail']
        assert model.sent('CurationDraft')==[]


def test_adviser_explains_the_free_access_range_without_designing_a_locked_task():
    model=CuratingModel(chats=[turn(['2030-01-30'])])
    with client_for(model,Sources('free')) as client:
        before=accepted(client)
        refused=chat(client,before,'Plan a SQL task for January 30.')
        assert refused['operation']['status']=='succeeded'
        assert 'Your Free plan can curate tasks on 2030-01-09' in refused['messages'][-1]['content']
        assert refused['planner']['active']['id']==before['planner']['active']['id']
        assert model.sent('CurationDraft')==[]


def test_past_curation_is_refused_in_chat_but_an_explicit_manual_task_can_be_backdated():
    past='2030-01-08'
    model=CuratingModel(chats=[turn([past]),{'reply':'I can record that.','task_actions':[
        {'kind':'add','title':'Write three join queries','date':past,'start_time':'19:00',
         'description':'Use the orders and customers tables.',
         'completion_criterion':'The three examples run.','duration_minutes':30}]}])
    with client_for(model,Sources('free')) as client:
        before=accepted(client)
        refused=chat(client,before,'Plan a SQL task for yesterday.')
        assert 'today or later' in refused['messages'][-1]['content']
        assert refused['planner']['active']['id']==before['planner']['active']['id']
        after=chat(client,refused,'Add Write three join queries yesterday at 19:00. Use the orders and customers tables. Done when the three examples run.')
        assert after['operation']['status']=='succeeded'
        task=by_title(after,'Write three join queries')
        assert task['origin']=='user'
        assert task['description']=='Use the orders and customers tables.'
        assert task['schedule']==[{'date':past,'start_time':'19:00','duration_minutes':30}]
        assert model.sent('CurationDraft')==[]


def test_curate_replays_the_original_outcome_and_rejects_a_stale_version():
    model=CuratingModel([exercise()])
    with client_for(model) as client:
        before=accepted(client)
        body=payload(before,['2030-01-16'])
        response=client.post(CURATE,headers=H,json=body)
        assert response.status_code==200,response.text
        first=response.json()
        replay=client.post(CURATE,headers=H,json=body)
        assert replay.status_code==200
        assert replay.json()==first
        stale=client.post(CURATE,headers=H,json={**body,'mutation_id':str(uuid4())})
        assert (stale.status_code,stale.json()['code'])==(409,'version_conflict')
        assert len(model.sent('CurationDraft'))==1
        assert len([task for task in read(client)['planner']['active']['editable_tasks'] if task['title']==exercise()['title']])==1


def test_curate_keeps_a_concurrent_workspace_change():
    def write_during_model_call():
        store=client.app.state.store
        row=store.load(OWNER)
        row['messages'].append({'id':'concurrent','role':'assistant','content':'Another change.','created_at':NOW.isoformat()})
        store.cas(OWNER,row['version'],row)
        return [exercise()]

    model=CuratingModel(write_during_model_call)
    with client_for(model) as client:
        before=accepted(client)
        error=client.post(CURATE,headers=H,json=payload(before,['2030-01-16']))
        assert (error.status_code,error.json()['code'])==(409,'version_conflict')
        current=read(client)
        assert current['messages'][-1]['id']=='concurrent'
        assert current['planner']['active']['id']==before['planner']['active']['id']


def test_free_curates_any_future_date_before_its_premium_access_end():
    model=CuratingModel([exercise(date='2030-01-30')])
    sources=Sources('free')
    sources.premium_acc_access='2030-01-31'
    with client_for(model,sources) as client:
        state=accepted(client)
        assert curate(client,state,'2030-01-30')['curated'][0]['date']=='2030-01-30'
        error=client.post(CURATE,headers=H,json=payload(read(client),['2030-01-31']))
        assert (error.status_code,error.json()['code'])==(402,'premium_required')
        assert '2030-01-30' in error.json()['detail']


def test_outside_access_blocks_adviser_curation_but_accepts_the_users_task(decisions):
    outside={'next_week_request':('other',1),'curation_access':('outside_access',0.6)}
    calls=decisions({'next_week_request':('other',1),'curation_access':('no_curation_request',1)},outside,outside)
    question='Which day should I design SQL practice for?'
    manual={'kind':'add','date':'2030-02-01','title':'Check joins','description':'Run my two queries.',
            'completion_criterion':'Both pass.'}
    model=CuratingModel(chats=[{'reply':question},turn([]),{'reply':'I can add that.','task_actions':[manual]}])
    with client_for(model,Sources('free')) as client:
        before=chat(client,accepted(client),'Can you help me with SQL?')
        state=chat(client,before,'Friday in the first week of February.')
        assert state['operation']['status']=='succeeded'
        assert state['planner']['active']==before['planner']['active']
        assert [q['name'] for q in calls[1]['questions']]==['next_week_request','curation_access']
        content=calls[1]['input'][0]['content'][0]
        assert content['type']=='input_json'
        data=content['data']
        assert data['previous_assistant_message']==question and data['today']=='2030-01-09'
        assert data['latest_user_message']=='Friday in the first week of February.'
        sent=model.sent('ChatTurn')[-1]
        assert sent['task_curation_allowed'] is False
        assert sent['accessible_ranges']==data['accessible_ranges']==[{'start':'2030-01-09','end':'2030-01-20'}]
        assert state['messages'][-1]['content'].endswith('Tell me the task title, the steps you’ll take and the date, and I can add it as you describe.')
        after=chat(client,state,'Add Check joins on Feb 1. Run my two queries. Both pass.')
        task=by_title(after,'Check joins')
        assert (task['origin'],task['description'],task['completion_outcome'])==('user','Run my two queries.','Both pass.')
        assert not model.sent('CurationDraft') and len(calls)==3


@pytest.mark.parametrize('account',['free','premium'])
def test_only_free_chat_checks_curation_access_and_uses_the_verdict_once(account,decisions):
    calls=decisions({'next_week_request':('other',1),'curation_access':('within_access',1)})
    item=exercise()
    model=CuratingModel([item],chats=[turn([item['date']])])
    with client_for(model,Sources(account)) as client:
        state=chat(client,accepted(client),'Plan a SQL task for January 16.')
        assert by_title(state,item['title'])['origin']=='generated'
        call,=calls
        assert [q['name'] for q in call['questions']]==(['next_week_request','curation_access'] if account=='free' else ['next_week_request'])
        assert ('accessible_ranges' in call['input'][0]['content'][0]['data'])==(account=='free')


def test_free_route_rejects_locked_request_even_when_no_dates_were_extracted(decisions):
    calls=decisions({'curation_access':('outside_access',0.6)})
    model=CuratingModel()
    with client_for(model,Sources('free')) as client:
        state=accepted(client)
        request='Design SQL practice for next month.'
        result=client.post(CURATE,headers=H,json=payload(state,request=request))
        assert result.status_code==402 and result.json()['code']=='premium_required'
        assert result.json()['detail']==('Your Free plan can curate tasks on 2030-01-09 to 2030-01-20. '
                                         'Tell me the task title, the steps you’ll take and the date, and I can add it as you describe.')
        assert not model.sent('CurationDraft') and read(client)['version']==state['version']
        call,=calls
        assert [q['name'] for q in call['questions']]==['curation_access']
        assert call['input'][0]['content'][0]['data']['latest_user_message']==request


def test_curation_uses_visible_completed_work_even_when_scheduled_over_a_week_earlier():
    model=CuratingModel([exercise(date='2030-01-30')])
    with client_for(model) as client:
        before=accepted(client)
        task=by_title(before,'Write one tested endpoint')
        done=post(client,'/tasks/status',before,task_id=task['id'],status='completed')
        curate(client,done,'2030-01-30')
        sent,=model.sent('CurationDraft')
        prior,=sent['planned_tasks']
        assert prior['status']=='completed' and prior['task_id']==task['id']
        assert prior['outcome']==(task.get('outcome') or task['completion_outcome'])


def test_failed_decisions_does_not_block_free_curation_or_override_date_checks(decisions):
    calls=decisions(DecisionsError('http_status','Unavailable'))
    model=CuratingModel([exercise()])
    with client_for(model,Sources('free')) as client:
        state=curate(client,accepted(client),'2030-01-16')
        assert len(state['curated'])==1
        result=client.post(CURATE,headers=H,json=payload(state,['2030-01-30']))
        assert result.status_code==402 and len(calls)==1 and len(model.sent('CurationDraft'))==1


def test_outside_access_never_saves_invented_task_details_as_a_manual_add(decisions):
    decisions({'curation_access':('outside_access',1),'next_week_request':('other',1)})
    action={'kind':'add','date':'2030-02-01','title':'Check joins','description':'Run ten join queries.'}
    model=CuratingModel(chats=[{'reply':'I can add your own task.','task_actions':[action]}])
    with client_for(model,Sources('free')) as client:
        before=accepted(client)
        after=chat(client,before,'Plan a task called Check joins for February 1.')
        assert after['operation']['status']=='succeeded'
        assert 'task title, the steps you’ll take and the date' in after['messages'][-1]['content']
        assert after['planner']['active']==before['planner']['active']
