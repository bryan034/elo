"""Replanning one week of the roadmap from the adviser chat, through the same week agent the roadmap page uses."""
import copy
from datetime import timedelta
from elo_shared.plans import account_type
from elo_shared.runtime import Problem
from app.planning.capacity import Capacity
from app.planning.state import planner_state
from app.planning.week_agent import publish_week
from app.planning.weeks import check_week_allowance, day_of, planning, window_access, windows

NEXT_WEEK_REPLY = ('I can’t plan next week from this chat. Use the Plan next week button on your Roadmap page '
                   'to check your preferences first. I can still add or move tasks and plan individual tasks or days here.')

def roadmap_weeks(outline):
    """The outline's weeks as the chat model reads them, numbered from 1."""
    starts=sorted(week['week_start'] for week in (outline or {}).get('weeks',[]))
    return [{'week':number,'week_start':start,'end_date':(day_of(start)+timedelta(days=6)).isoformat()} for number,start in enumerate(starts,1)]

def chat_windows(state,config,now,account):
    """Every planning window from today, each marked with whether this account may replan it now.

    Accepted weeks can be revised. An unplanned next week requires the Roadmap page. A Free account also needs its week allowance,
    and a week that would spend a week token is left to the roadmap page, where the user confirms the spend.
    """
    premium=account_type(account)=='premium';capacity=Capacity(config,now)
    opened=planning(state,now,config,ignore_candidate=True,account=account)
    result=[]
    for window in windows(state,config,now,premium=premium):
        block=window['block']
        start=max(window['start'],capacity.start)
        access=window_access({**window,'start':start},state['outline_active'] or {},account,now,exempt=bool(block))
        allowed=block in state.get('week_blocks',[]) if block else bool(opened and opened['available'] and opened['week_start']==window['key'] and not access['needs_token'])
        if allowed:
            try:check_week_allowance(account,access)
            except Problem:allowed=False
        plan_next=bool(opened and opened['action']=='plan_next' and opened['week_start']==window['key'])
        result.append({'plan_next':plan_next,'key':window['key'],'start':start,'end':access['end'] if allowed else window['end'],'revise':bool(block),'allowed':allowed})
    return result

def day_label(day):
    return f'{day:%a} {day.day} {day:%b}'

def span(window,numbers):
    text=f"{day_label(window['start'])} to {day_label(window['end']-timedelta(days=1))}"
    return text+(f" (week {numbers[window['key']]})" if window['key'] in numbers else '')

def listed(items):
    return items[0] if len(items)==1 else ', '.join(items[:-1])+' or '+items[-1]

def access_reply(allowed,numbers,premium):
    """The fixed reply for a week the account cannot replan now, naming the dates it can."""
    spans=[span(window,numbers) for window in allowed if not window['plan_next']]
    upcoming=next((window for window in allowed if window['plan_next']),None)
    redirect=f' Use Plan next week on your Roadmap page for {span(upcoming,numbers)}.' if upcoming else ''
    if premium:
        reply=f'Right now you can replan {listed(spans)}. Other weeks can’t be replanned yet, so nothing changed.' if spans else 'There’s no week you can replan right now, so nothing changed.'
        return reply+redirect
    access=f'On the Free plan you can replan {listed(spans)}.' if spans else 'On the Free plan there’s no week you can replan right now.'
    return access+redirect+' A week token adds seven days of Free access. Premium includes access to every week.'

def resolve(found,request):
    key=request.week_start.isoformat()
    return next((window for window in found if window['key']==key),None) or next((window for window in found if window['start']<=request.week_start<window['end']),None)

async def replan_from_chat(app,row,account,read_context,request,config):
    """Replan the week a chat message asked for, with these settings, and publish it straight away.

    A week outside the account's access, or a failed week agent, changes nothing. Returns the reply to show and whether the week was replanned.
    """
    state=planner_state(row);now=app.state.clock()
    found=chat_windows(state,config,now,account)
    numbers={week['week_start']:week['week'] for week in roadmap_weeks(state['outline_active'])}
    window=resolve(found,request)
    dates_fit=window and all(window['start']<=day<window['end'] for day in request.dates)
    if dates_fit and window['plan_next']:
        return NEXT_WEEK_REPLY,False
    if not dates_fit or not window['allowed']:
        return access_reply([w for w in found if w['allowed']],numbers,account_type(account)=='premium'),False
    working=copy.deepcopy(row);planner_state(working)['config']=config.model_dump(mode='json')
    body={'week_start':window['key'],'revision':window['revise'],'feedback':None,'instruction':request.instruction}
    try:await publish_week(app,working,account,read_context,mode='revise' if window['revise'] else 'next',request=body)
    except Problem as error:
        row.update(version=working['version'],pending=working['pending'])
        kept=' Your settings are unchanged too.' if planner_state(row)['config']!=planner_state(working)['config'] else ''
        return f'I couldn’t replan {span(window,numbers)}. {error.detail}{kept}',False
    row.clear();row.update(working)
    return f'I’ve replanned {span(window,numbers)}.',True
