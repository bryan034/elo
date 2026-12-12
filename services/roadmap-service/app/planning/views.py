"""Read projections of the planner workspace for the roadmap page. Reads never save an upgrade."""
import copy
from datetime import timedelta
from app.planning.generator import public_generation_error
from app.planning.goal_alignment import goal_alignment
from app.planning.overview import overview_view
from app.planning.capacity import Capacity
from app.planning.practice import split_gains
from app.planning.session_refresh import count_session_changes
from app.planning.sessions import session_views
from app.planning.state import completed_sessions, outline_generated, plan_inputs, plan_review, planner_state, retry_body, revision_signals, roadmap_outdated, saved_config
from app.planning.tasks import ensure_tasks, project_assignments, schedule_warnings
from app.planning.visibility import RoadmapVisibility
from app.planning.week_agent import first_week_view
from app.planning.week_summary import week_summary
from app.planning.weeks import day_of, planning, publish_outline, week_allowance, week_is_planned, week_tokens

def week_overview(state,config,now,outline,tasks,access):
    """Every week of the outline with its objective and whether its tasks exist yet."""
    if not outline or not outline.get('weeks'):return []
    capacity=Capacity(config,now);current=capacity.week(capacity.today)
    result=[]
    for item in sorted(outline['weeks'],key=lambda w:w['week_start']):
        week=day_of(item['week_start']);last=week+timedelta(days=6)
        members=[t for t in tasks if any(week<=day_of(s['date'])<=last for s in t.get('schedule',[]))]
        accepted=access.week_accepted(week) if access.free else bool(members)
        planned=accepted or (bool(state['active']) and week_is_planned(state,week,config,now) and week>=current)
        status='past' if last<capacity.today else 'planned' if planned else 'open' if week<=current else 'projected'
        result.append({**item,'start_date':max(week,capacity.start_date).isoformat(),'end_date':min(last,capacity.target or last).isoformat(),'status':status,
            'tasks_total':len(members),'tasks_completed':sum(t['status']=='completed' for t in members),
            'planned_minutes':sum(s['duration_minutes'] for t in members for s in t.get('schedule',[]) if week<=day_of(s['date'])<=last)})
    return result

def preview_sessions(state,now,visible_ids,levels):
    """The week preview as to-do rows, built on a copy: new tasks and carried work at their proposed times."""
    candidate=state['week_candidate'];outline=state['outline_candidate'] or state['outline_active']
    if not candidate or not outline:return []
    plan=publish_outline(outline,state['active']);tasks={t['id']:t for t in ensure_tasks(plan)}
    shown=set()
    for entry in candidate['carryover']:
        if entry['action'] in ('carry','split') and entry['task_id'] in tasks:
            task=tasks[entry['task_id']]
            task['schedule']=copy.deepcopy(entry['schedule']);shown.add(task['id'])
            if entry['action']=='split':
                if task.get('skill_gains'):task['skill_gains'],_=split_gains(task,entry['minutes'])
                task['estimated_minutes']=entry['minutes']
    new_tasks=copy.deepcopy(candidate['tasks'])
    shown.update(task['id'] for task in new_tasks)
    plan['editable_tasks']=[*(task for task in tasks.values() if task['id'] in visible_ids), *new_tasks]
    project_assignments(plan)
    return [row for row in session_views(plan,now,levels) if row['task_id'] in shown and candidate['start_date']<=row['date']<candidate['end_exclusive']]

def outline_view(saved):
    outline=copy.deepcopy(saved)
    review=outline.get('partial_review') if outline else None
    if review:
        names={gap['requirement_ref']:gap['name'] for gap in outline['gaps'] if gap.get('requirement_ref')}
        review['uncovered_requirement_names']=[names[ref] for ref in review.get('uncovered_requirements',[]) if ref in names]
        for item in review['omitted_items']:
            if item['kind']=='exclusion' and item['title']==item['id']:
                name=names.get(item['id'])
                item['title']=f'Exclusion for {name}' if name else 'Unconfirmed roadmap exclusion'
    return outline

def planner_view(row,source,now,active_visibility,account,default_zone=None):
    state=planner_state(row)
    free=active_visibility.free
    active=active_visibility.plan_view(copy.deepcopy(state['active']))
    shown_outline=state['outline_candidate'] or state['outline_active']
    shown_visibility=RoadmapVisibility(state,shown_outline,state['active'],now,free=free,access_end=active_visibility.access_end) if state['outline_candidate'] else active_visibility
    safe_outline=active_visibility.outline_view(outline_view(state['outline_active']))
    safe_candidate=shown_visibility.outline_view(outline_view(state['outline_candidate']))
    config=saved_config(state,default_zone,(source.get('planning_defaults') or {}).get('availability_periods'))
    capacity=Capacity(config,now,completed_sessions(active))
    runway=capacity.report(allow_past_start=bool(active or state['outline_active']))
    tasks=[task for task in (active or {}).get('editable_tasks',[]) if not task.get('removed')]
    visible_ids={task['id'] for task in (active or {}).get('editable_tasks',[])}
    weeks=week_overview(state,config,now,shown_outline,tasks,shown_visibility)
    active_weeks=week_overview(state,config,now,state['outline_active'],tasks,active_visibility) if state['outline_candidate'] else weeks
    week_planning=planning(state,now,config,account=account)
    if free and week_planning:
        if week_planning['week_start'] and not active_visibility.week_visible(week_planning['week_start']):
            week_planning['focus']=None
        week_planning['unfinished']=[item for item in week_planning['unfinished'] if item['task_id'] in visible_ids]
        week_planning['unfinished_count']=len(week_planning['unfinished'])
    preview=state['week_candidate']
    can_preview=preview and active_visibility.preview_visible(preview)
    first_week=first_week_view(state)
    if first_week:
        first_week['error']=public_generation_error(first_week['error'],free)
    safe_state={**state,'outline_active':safe_outline}
    overview=overview_view(active,safe_outline,config,runway,active_weeks,visibility=active_visibility,full_source=state['active'] or state['outline_active'])
    if free and not active and state['outline_candidate']:
        overview=overview_view(None,safe_candidate,config,runway,weeks,visibility=shown_visibility,full_source=shown_outline)
    levels=source.get('skill_levels')
    return {'config':config.model_dump(mode='json'),'config_saved':state['config'] is not None,
        'runway':runway,'inputs':plan_inputs(source),
        'active':active,'goal_alignment':goal_alignment(state['active'],source),'outdated':roadmap_outdated(state,source),'refreshable_sessions':count_session_changes(active,source,now),'active_review':plan_review(active,now),
        'outline_candidate':safe_candidate,'outline_active':safe_outline,
        'week_candidate':active_visibility.week_record(preview,visible_ids),'week_blocks':[active_visibility.week_record(block,visible_ids) for block in state['week_blocks']],'month_blocks':state['month_blocks'],
        'weeks':[shown_visibility.week(week) for week in weeks],'week_planning':week_planning,'first_week':first_week,
        'week_allowance':week_allowance(account,state,now,config),'week_tokens':week_tokens(account),'preview_sessions':preview_sessions(state,now,visible_ids,levels) if can_preview else [],
        'task_warnings':schedule_warnings(active,now) if active else [],
        'calendar_unplaced':[item['task'] for item in state.get('calendar_unplaced',[]) if item['task'] in visible_ids],
        'active_sessions':session_views(active,now,levels) if active else [],'confirmations':state['confirmations'],
        'signals':revision_signals(state,source),'outline_generated':outline_generated(state),'overview':overview,
        'retry_outline':retry_body(row,'outline_generate'),'retry_week':retry_body(row,'week_generate'),
        'week_summary':week_summary(safe_state,config,active,source,now)}
