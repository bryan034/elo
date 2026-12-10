"""A regenerated roadmap scraps a planned week that belongs to a milestone it dropped, and plans that week again. All data is synthetic."""
from planner_fixtures import OWNER, assignment, milestone
from test_planner_flow import Scripted, accepted, client_for, draft, generate, read

def replacement(**changes):
    return draft(milestones=[milestone('n1',estimated_minutes=540,projected_end='2030-01-27')],assignments=[assignment('b1',milestone_key='n1',title='Write a second endpoint',task='Write a second endpoint.')],**changes)

def usable(context,week):
    return next(row['usable_minutes'] for row in context['weekly_capacity'] if row['week_start']==week)

def test_a_week_planned_under_a_dropped_milestone_is_scrapped_and_planned_again():
    model=Scripted([draft(milestones=[milestone(estimated_minutes=540,projected_end='2030-01-27')]),replacement()])
    with client_for(model) as client:
        before=accepted(client)['planner']
        old,=before['week_blocks']
        old_ids=set(old['task_ids'])
        state=generate(client,read(client))
        planner=state['planner']
        assert [m['key'] for m in planner['active']['milestones']]==['n1']
        assert old['id'] in {b['id'] for b in client.app.state.store.data[OWNER]['planner']['week_history']}
        block,=planner['week_blocks']
        assert block['id']!=old['id'] and block['week_start']==old['week_start'] and block['revision']==1
        assert not old_ids&{t['id'] for t in planner['active']['editable_tasks']}
        assert {t['generated_key'] for t in planner['active']['editable_tasks'] if not t.get('removed')}=={'b1'}
        first,second=model.sent('OutlineDraft')
        assert usable(second,'2030-01-07')==usable(first,'2030-01-07')

def test_a_week_whose_milestone_continues_is_revised_instead_of_scrapped():
    model=Scripted([draft(milestones=[milestone(estimated_minutes=540,projected_end='2030-01-27')]),draft(milestones=[milestone(estimated_minutes=540,projected_end='2030-01-27')])])
    with client_for(model) as client:
        old,=accepted(client)['planner']['week_blocks']
        planner=generate(client,read(client))['planner']
        block,=planner['week_blocks']
        assert block['week_start']==old['week_start'] and block['revision']==2 and block['replaces_block_id']==old['id']
