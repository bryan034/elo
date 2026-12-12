"""Replanning one week of the roadmap from the adviser chat."""
from datetime import timedelta
import pytest
from elo_shared.runtime import Problem
from app.clients.decisions import DecisionsError
from app.planning.chat_weeks import NEXT_WEEK_REPLY
from planner_fixtures import OWNER, assignment
from test_planner_flow import RESET_DAY, Clock, Scripted, Sources, accepted, chat, client_for, later_weeks, long_draft, next_window, published_week, read, task, week_draft

def replan(week_start,instruction='Make this week lighter.',**changes):
    return {'reply':'Let me rework that week.','settings':{},'week_replan':{'week_start':week_start,'instruction':instruction,**changes}}

def unchanged(before,after):
    keep=lambda state:{k:v for k,v in state['planner'].items() if k not in ('runway',)}
    return keep(before)==keep(after)

def test_chat_replans_the_current_week_and_keeps_completed_work():
    model=Scripted([long_draft()],chats=[replan('2030-01-07',dates=['2030-01-09'])],weeks=[week_draft([assignment()]),week_draft([task('r1','Write a health check')])])
    with client_for(model) as client:
        state=accepted(client)
        before=published_week(state)
        state=chat(client,state,'Replan my week 1, make it lighter.')
        assert state['operation']['status']=='succeeded',state['operation']
        assert state['messages'][-1]['content']=='Let me rework that week.\n\nI’ve replanned Wed 9 Jan to Tue 15 Jan (week 1).'
        assert model.sent('WeekDraft')[-1]['instruction']=='Make this week lighter.'
        after=published_week(state,'2030-01-07')
        assert after['revision']==2 and [t['generated_key'] for t in after['tasks']]==['r1'] and after['tasks'][0]['id'] not in before['task_ids']
        assert state['planner']['outline_active']['id']==before['outline_id']

def test_a_free_account_asking_for_a_week_outside_its_access_gets_the_dates_it_can_replan():
    busy=replan('2030-01-21',dates=['2030-01-23'])
    busy['settings']={'blackouts':[{'frequency':'once','start_date':'2030-01-23'}]}
    model=Scripted([long_draft()],chats=[busy],weeks=[week_draft([assignment()])])
    with client_for(model,sources=Sources('free')) as client:
        before=accepted(client)
        state=chat(client,before,'Move my Wednesday tasks in week 3, I am busy.')
        assert state['operation']['status']=='succeeded',state['operation']
        assert state['messages'][-1]['content']==('On the Free plan you can replan Wed 9 Jan to Tue 15 Jan (week 1). Use Plan next week on your Roadmap page for Wed 16 Jan to Tue 22 Jan (week 2). '
            'A week token adds seven days of Free access. Premium includes access to every week.')
        assert model.schemas==['OutlineDraft','WeekDraft','TaskDesignBatch','ChatTurn'] and unchanged(before,state)

def test_dates_outside_the_week_asked_for_change_nothing():
    model=Scripted([long_draft()],chats=[replan('2030-01-07',dates=['2030-01-17'])],weeks=[week_draft([assignment()])])
    with client_for(model) as client:
        before=accepted(client)
        state=chat(client,before,'Replan week 1 and move Thursday the 17th.')
        assert state['messages'][-1]['content']=='Right now you can replan Wed 9 Jan to Tue 15 Jan (week 1). Other weeks can’t be replanned yet, so nothing changed. Use Plan next week on your Roadmap page for Wed 16 Jan to Tue 22 Jan (week 2).'
        assert model.schemas==['OutlineDraft','WeekDraft','TaskDesignBatch','ChatTurn'] and unchanged(before,state)

def test_chat_offers_only_the_accessible_dates_in_a_capped_window():
    clock=Clock()
    sources=Sources('free');sources.premium_acc_access='2030-01-26'
    model=Scripted([long_draft()],chats=[replan('2030-01-21',dates=['2030-01-26'])],weeks=later_weeks())
    with client_for(model,sources=sources,clock=clock) as client:
        accepted(client);next_window(client,clock)
        clock.now=RESET_DAY+timedelta(days=7)
        before=read(client)
        state=chat(client,before,'Move my work on Saturday the 26th.')
        reply=state['messages'][-1]['content']
        assert 'Wed 23 Jan to Fri 25 Jan (week 3)' in reply and 'Sat 26 Jan' not in reply
        assert len(model.sent('WeekDraft'))==2 and unchanged(before,state)

def test_a_premium_account_replans_week_two():
    clock=Clock()
    second=lambda context:week_draft([task('b1','Add a second endpoint'),task('b2','Validate request bodies'),task('b3','Return clear errors'),task('b4','Tidy the README',30)],
        carryover=[{'task_id':t['task_id'],'action':'carry','reason':'Still next.'} for t in context['progress']['unfinished']])
    revised=week_draft([task('r1','Write a health check'),task('r2','Add request logging'),task('r3','Document the endpoints'),task('r4','Add pagination',50)])
    model=Scripted([long_draft()],chats=[replan('2030-01-14','Swap the README task for logging.')],weeks=[week_draft([assignment()]),second,revised])
    with client_for(model,clock=clock) as client:
        accepted(client)
        state=next_window(client,clock)
        assert published_week(state,'2030-01-14')['revision']==1
        state=chat(client,state,'Replan my week 2.')
        assert state['operation']['status']=='succeeded',state['operation']
        assert state['messages'][-1]['content'].endswith('I’ve replanned Wed 16 Jan to Tue 22 Jan (week 2).')
        week=published_week(state,'2030-01-14')
        assert week['revision']==2 and {'r1','r2','r3','r4'}<={t['generated_key'] for t in week['tasks']}

def test_a_failed_week_agent_is_reported_and_changes_nothing():
    failure=Problem('Provider unavailable.',503,'model_provider')
    model=Scripted([long_draft()],chats=[replan('2030-01-07')],weeks=[week_draft([assignment()]),failure,failure])
    with client_for(model) as client:
        before=accepted(client)
        state=chat(client,before,'Replan this week.')
        assert state['operation']['status']=='succeeded',state['operation']
        assert state['messages'][-1]['content']=='I couldn’t replan Wed 9 Jan to Tue 15 Jan (week 1). Pip couldn’t plan this week. Your accepted work is unchanged; plan the week again when you’re ready.'
        assert unchanged(before,state)

@pytest.mark.parametrize('week_start',['2030-01-14','2030-01-17'])
def test_chat_redirects_an_unplanned_next_week_by_key_or_date_without_decisions(week_start):
    request=replan(week_start)
    request.update(settings={'weekly_minutes':630},revision_instruction='Plan a new week.')
    model=Scripted([long_draft()],chats=[request],weeks=[week_draft([assignment()])])
    with client_for(model,sources=Sources('free')) as client:
        before=accepted(client)
        state=chat(client,before,'Plan next week with less work.')
        assert state['operation']['status']=='succeeded'
        assert state['messages'][-1]['content']==NEXT_WEEK_REPLY
        assert 'plan_next_week' not in state['messages'][-1]
        assert model.schemas==['OutlineDraft','WeekDraft','TaskDesignBatch','ChatTurn'] and unchanged(before,state)


def test_high_confidence_next_week_saves_only_the_redirect(decisions):
    calls=decisions({'next_week_request':('plan_next_week',0.9)})
    model=Scripted([long_draft()],weeks=[week_draft([assignment()])])
    with client_for(model) as client:
        before=accepted(client)
        message='Plan next week with four hours a day.'
        state=chat(client,before,message)
        assert state['operation']['status']=='succeeded' and state['version']>before['version']
        assert model.schemas==['OutlineDraft','WeekDraft','TaskDesignBatch'] and unchanged(before,state)
        assert [q['name'] for q in calls[0]['questions']]==['next_week_request']
        saved=client.app.state.store.load(OWNER)
        assert saved['pending'] is None and saved['messages']==state['messages']
        user,reply=saved['messages'][-2:]
        assert user['content']==message and reply['id']==user['id']+':reply'
        assert reply['role']=='assistant' and reply['asks']==[] and 'plan_next_week' not in reply
        assert reply['content']==('I can’t plan next week from this chat. Use the Plan next week button on your Roadmap page '
                                  'to check your preferences first. I can still add or move tasks and plan individual tasks or days here.')


@pytest.mark.parametrize('answer',[{'next_week_request':('plan_next_week',0.89)},DecisionsError('timeout','Timed out')])
def test_uncertain_or_unavailable_decisions_still_run_the_adviser(decisions,answer):
    decisions(answer)
    model=Scripted(chats=[{'reply':'You can use the button on Roadmap.'}])
    with client_for(model) as client:
        state=chat(client,read(client),'How do I plan next week?')
        assert model.schemas==['ChatTurn'] and state['operation']['status']=='succeeded'
        assert state['messages'][-1]['content'].startswith('You can use the button on Roadmap.')


def test_old_check_in_flags_do_not_leak_through_workspace():
    with client_for(Scripted()) as client:
        store=client.app.state.store
        row=store.load(OWNER)
        row['messages'].append({'id':'old','role':'assistant','content':'Old reply','plan_next_week':True,'asks':[]})
        store.cas(OWNER,row['version'],row)
        message=read(client)['messages'][-1]
        assert 'plan_next_week' not in message and message['asks']==[] and message['content']=='Old reply'
