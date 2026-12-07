"""The settings chat helper beside the fixed planner form, run as a LangGraph turn that decides Pip's next planner question."""
from typing import Any, TypedDict
from langgraph.graph import END, START, StateGraph
from pydantic import ValidationError
from elo_shared.persona import PIP_VOICE
from elo_shared.runtime import Problem, stamp
from app.planning.goal_alignment import require_goal_alignment
from app.planning.capacity import SESSION_EXCEEDS_DAY, Capacity, blackout_problem, daily_minutes, normalized, session_exceeds_day
from app.planning.outlines import model_outline, prepare_outline
from app.planning.planner_questions import READY, REQUIRED, next_field, open_fields, question
from app.planning.state import completed_sessions, planner_state, saved_config
from app.schemas.roadmap import ChatTurn, PlannerConfig

CHAT_INSTRUCTIONS=PIP_VOICE+'''You are the chat helper beside the user's fixed roadmap planner form. The form is the confirmed record; you fill it in from the conversation. Be warm and practical and stay career-focused.

planner_gaps lists the planner fields the form still shows empty, in the order the form asks for them. A separate step adds the next planner question after your reply, so never ask the user for planner details yourself: acknowledge what you saved, answer anything they asked, and stop. The start date is today unless they say otherwise. If they decline an optional detail, move on. Saved planning_defaults are suggestions to offer, not facts to apply. Goal job_dates are evidence of application, interview or start dates: you may suggest a target from them but must never invent one.

Return only settings the user stated or clearly agreed to, in settings; every other field is null. Days and weekdays run Monday=0 to Sunday=6. Dates are YYYY-MM-DD, resolved from current_date in time_zone. Times are 24-hour HH:MM. Budgets and durations are whole minutes. interview_date is the date of their interview. If they say they are not sure or do not know yet, set interview_date_unsure to true and leave interview_date null; setting interview_date means they are sure, so set interview_date_unsure to false then. An interview date is optional and never blocks planning: without one, planning assumes the interview is on the target date. weekly_minutes is the weekly budget: the form asks for hours a day, so hours a day × 7 × 60 gives weekly_minutes. blocks and blackouts replace the whole saved list, so include existing entries you want kept. learning_focus uses interview_practice, portfolio_work, hands_on_projects, courses_and_reading, certification, networking. learning_topics are skill names copied exactly from goal skills. learning_notes keeps anything else they say about how they like to learn. These three fields replace their saved values, so include existing entries you want kept. plan_day is the weekday on which next week is planned from this week's results; leave it null for the last day of their week.

A blackout is time the user cannot or does not want to study, including any rest day, day off or rest hours they mention, however they word it. Add it to blackouts in the same reply; noting it in learning_notes or only acknowledging it does not block it. A named weekday is a weekly whole-day blackout, a named date is a once blackout, and rest hours with no day named repeat daily. When they give only a number of rest days a week without saying which, set rest_days_per_week to that number and add no blackout. frequency is once, daily, weekly or monthly. start_date is the first date it applies, or current_date when they give none; end_date is an optional last date. interval means every N days, weeks or months and defaults to 1. weekdays is required for weekly and empty otherwise. Monthly repeats on start_date's day of the month. Use start_time and end_time for a time slot and leave both null for a whole day. A slot must end after it starts on the same day, so an overnight blackout needs two entries.

settings is read fresh from the planner form on every message and is the user's latest answer. When settings.weekly_minutes is set, study_hours_per_day is the hours a day they already gave: never say it is unspecified or ask for it again, and use it as the duration of any study block they describe by start time or days alone. Only ask about what is still null or empty.

Never compute available hours or claim the schedule fits: the planner form shows the calculated runway. You cannot start generation or apply a plan.

When current_plan is present and the user asks to change it, set revision_instruction to a short, precise description of the change, and include any settings changes. This prepares a revised outline to preview; nothing applies until the user accepts it. Week-by-week tasks are planned from the roadmap page, not from chat. Do not set revision_instruction when the user only asks a question. Completed sessions cannot be changed. Factual skill corrections belong in Skills Profile, so point the user there.'''

def apply_settings(config,patch,today):
    """Merge a chat patch. An invalid patch changes nothing and returns the reason to show."""
    values=patch.model_dump(mode='json',exclude_none=True)
    if not values:return config,None
    merged=config.model_dump(mode='json');merged.update(values)
    if 'target_date' in values and 'duration' not in values:merged['duration']=None
    if values.get('interview_date_unsure'):merged['interview_date']=None
    elif 'interview_date' in values and 'interview_date_unsure' not in values:merged['interview_date_unsure']=False
    try:updated=PlannerConfig.model_validate(merged)
    except ValidationError as error:
        fields=sorted({str(e['loc'][0]) for e in error.errors() if e['loc']})
        named=', '.join(f.replace('_',' ') for f in fields) or 'the proposed values'
        return config,f'I couldn’t apply that change because of {named}, so your settings are unchanged.'
    if any(blackout_problem(rule) for rule in updated.blackouts):
        return config,'I couldn’t apply that change because of blackouts, so your settings are unchanged.'
    if {'weekly_minutes','preferred_session_minutes'}&values.keys() and session_exceeds_day(updated):
        if 'preferred_session_minutes' in values or daily_minutes(updated)<15:
            return config,SESSION_EXCEEDS_DAY+' Your settings are unchanged.'
        updated=updated.model_copy(update={'preferred_session_minutes':daily_minutes(updated)})
    return normalized(updated,today),None

Turn=TypedDict('Turn',{'model':Any,'request':dict,'reported':list[str],'asked':list[str],'editing':bool,'before':PlannerConfig,'gaps_before':list[str],'clock':Any,'today':Any,'completed':list,'allow_past_start':bool,'goal':dict|None,'defaults':dict,'output':ChatTurn,'config':PlannerConfig,'note':str|None,'gaps':list[str],'ask':str|None,'reply':str},total=False)

def runway_codes(config,turn):
    report=Capacity(config,turn['clock'],turn['completed']).report(allow_past_start=turn['allow_past_start'])
    return {issue['code'] for issue in report['issues']}

async def respond(turn):
    return {'output':await turn['model'].generate(ChatTurn,CHAT_INSTRUCTIONS,{**turn['request'],'planner_gaps':turn['gaps_before']})}

def save(turn):
    updated,note=apply_settings(turn['before'],turn['output'].settings,turn['today'])
    return {'config':updated,'note':note}

def find_gaps(turn):
    return {'gaps':open_fields(turn['reported'],turn['config'],runway_codes(turn['config'],turn))}

def choose(turn):
    return {'ask':None if turn['editing'] else next_field(turn['gaps'],turn['asked'])}

def compose(turn):
    parts=[turn['output'].reply]
    if turn['note']:parts.append(turn['note'])
    if not turn['editing'] and any(f in REQUIRED for f in turn['gaps_before']) and not any(f in REQUIRED for f in turn['gaps']):parts.append(READY)
    if turn['ask']:parts.append(question(turn['ask'],turn['goal'],turn['defaults'],turn['today']))
    return {'reply':'\n\n'.join(parts)}

def build_graph():
    graph=StateGraph(Turn)
    for name,node in (('respond',respond),('save',save),('find_gaps',find_gaps),('choose',choose),('compose',compose)):graph.add_node(name,node)
    graph.add_edge(START,'respond');graph.add_edge('respond','save');graph.add_edge('save','find_gaps')
    graph.add_edge('find_gaps','choose');graph.add_edge('choose','compose');graph.add_edge('compose',END)
    return graph.compile()

PLANNER_TURN=build_graph()

async def chat_turn(app,row,account,evaluate,read_context):
    """One saved chat message: answer, collect settings, ask the next planner question and, with a plan present, prepare a preview."""
    body=row['pending']['body'];state=planner_state(row)
    source=await read_context(account,plan=state['active'])
    require_goal_alignment(state['active'],source)
    if not source['ready']:raise Problem('Complete your selected CV and extracted Career goal first.',409,'inputs_missing')
    config=saved_config(state,periods=source['planning_defaults']['availability_periods']);now=app.state.clock()
    completed=completed_sessions(state['active']);allow_past_start=bool(state['active'] or state['outline_active'])
    capacity=Capacity(config,now,completed)
    report=capacity.report(allow_past_start=allow_past_start)
    outline=state['outline_candidate'] or state['outline_active']
    reported=body.get('empty_fields') or []
    request={'current_date':capacity.today.isoformat(),'time_zone':config.time_zone,'goal':source['goal'],'planning_defaults':source['planning_defaults'],
        'settings':config.model_dump(mode='json',exclude={'reduced_periods'}),'study_hours_per_day':round(config.weekly_minutes/7/60,2) if config.weekly_minutes else None,'runway':{k:report[k] for k in ('issues','notices','calendar','study')},
        'current_plan':model_outline(outline),'messages':[{k:m[k] for k in ('id','role','content','created_at') if k in m} for m in row['messages'][-12:]],
        'history_window':'Latest 12 messages; saved settings preserve earlier choices.','user_message':body['message']}
    turn=await PLANNER_TURN.ainvoke({'model':app.state.model,'request':request,'reported':reported,
        'asked':[field for m in row['messages'] if m.get('role')=='assistant' for field in m.get('asks') or []],
        'editing':bool(outline or state['active']),'before':config,'gaps_before':open_fields(reported,config,{i['code'] for i in report['issues']}),
        'clock':now,'today':capacity.today,'completed':completed,'allow_past_start':allow_past_start,'goal':source['goal'],'defaults':source['planning_defaults']})
    output,updated,note=turn['output'],turn['config'],turn['note']
    if output.revision_instruction and (outline or state['active']) and not note:
        await prepare_outline(app,row,account,evaluate,read_context,config=updated,instruction=output.revision_instruction,user_message=body['message'])
        state=planner_state(row)
    else:state['config']=updated.model_dump(mode='json')
    row['messages'].append({'id':row['pending']['id']+':reply','role':'assistant','content':turn['reply'],'created_at':stamp(),'asks':[turn['ask']] if turn['ask'] else []})
