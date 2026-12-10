"""Publishing a regenerated outline replaces its milestones instead of combining old and new. All data is synthetic."""
from app.planning.weeks import publish_outline

def milestone(key,start,end):
    return {'key':key,'title':key,'demonstrable_outcome':'A working example.','projected_start':start,'projected_end':end,
        'estimated_minutes':600,'gap_ids':[],'prerequisite_keys':[],'checkpoints':[],'outcome':{'demonstrated':False}}

def task(ident,key,**changes):
    return {'id':ident,'title':ident,'instructions':'Do it.','completion_outcome':'Done.','estimated_minutes':60,'milestone_key':key,
        'schedule':[],'status':'not_started','removed':False,'origin':'generated','prerequisites':[],'requirement_refs':[],**changes}

def outline(milestones):
    return {'id':'outline-2','milestones':milestones,'assessment_id':'a','assessment_hash':'h','assessment':{},'config':{},'config_hash':'c',
        'confirmations_hash':'x','first_planning_week':'2030-01-07','summary':'Plan.','gaps':[],'deadline_outcome':{},'beyond_deadline':[],'exclusions':[],'generation':{}}

def test_dropped_milestones_are_not_kept_and_their_tasks_move_to_the_new_milestone_for_their_date():
    slot=lambda day:[{'date':day,'start_time':'19:00','duration_minutes':60}]
    active={'schema_version':'roadmap-v2','id':'plan','assignments':[],'milestones':[milestone('old-1','2030-01-07','2030-01-27'),milestone('old-2','2030-01-28','2030-02-17')],
        'editable_tasks':[task('early','old-1',schedule=slot('2030-01-09')),task('late','old-2',schedule=slot('2030-02-20')),
            task('backlog','old-2'),task('gone','old-1',removed=True)]}
    new=[milestone('n1','2030-01-07','2030-01-31'),milestone('n2','2030-02-01','2030-02-14')]
    plan=publish_outline(outline(new),active)
    assert [m['key'] for m in plan['milestones']]==['n1','n2']
    keys={t['id']:t['milestone_key'] for t in plan['editable_tasks']}
    assert keys=={'early':'n1','late':'n2','backlog':'n1','gone':'old-1'}
    assert all(not t.get('history') for t in plan['editable_tasks'])
