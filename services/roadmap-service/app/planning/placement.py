"""Saved-time reservations and weekly targets for session placement (see `capacity.Placer`)."""
import copy
from datetime import date, timedelta
from app.planning.capacity import STEP, Placer
from app.planning.tasks import ensure_tasks

def reservations(plan):
    """Saved time that new sessions must not overlap. Removed tasks hold no time."""
    if not plan:return []
    return [dict(slot) for task in ensure_tasks(copy.deepcopy(plan)) if not task.get('removed') for slot in (task.get('schedule') or ([{'date':task['anytime_date'],'start_time':None,'duration_minutes':task['estimated_minutes']}] if task.get('anytime_date') else []))]

def week_target(config,now,reserved,start,end,feedback=None):
    """How much study a planning window should hold, with the reasons it differs from what the user asked for.

    budget_minutes is the user's daily hours on every remaining date of the window, within each
    week's hours. target_minutes is what can be placed; shortfall_minutes is the study the budget
    asks for that does not fit, so it is never booked. When one week's feedback says the user is
    busier or freer, adjusted_minutes is what can be placed under that week's changed day limits.
    """
    placer=Placer(config,now,reserved,start,end)
    capacity=placer.capacity;dates=[start+timedelta(days=n) for n in range((end-start).days)]
    agreed=config.weekly_minutes or 0;budget=capacity.budget(start,end-timedelta(days=1))
    room=min(placer.room(),budget);reasons=[]
    add=lambda code,message:reasons.append({'code':code,'message':message})
    hours=lambda minutes:f'{minutes//60}h {minutes%60:02d}m' if minutes%60 else f'{minutes//60}h'
    lowest=min([agreed,*(capacity.cap_for(capacity.week(day)) for day in dates)])
    if lowest<agreed:add('reduced_availability',f'A reduced-availability period lowers this week to {hours(lowest)}.')
    saved=sum(slot['duration_minutes'] for slot in reserved if start<=date.fromisoformat(str(slot['date']))<end)
    if saved:add('saved_work',f'{hours(saved)} of this week is already scheduled.')
    if sum(day in capacity.days for day in dates)<7:add('partial_week',f'Part of this week has passed or falls outside your roadmap, so your daily hours ask for {hours(budget)}.')
    if room<budget:add('limited_time',f'Your blocked-out times, session length and breaks leave room for {hours(room)} of the {hours(budget)} your daily hours ask for. Unblock some time to reach it.')
    result={'weekly_minutes':agreed,'budget_minutes':budget,'target_minutes':room,'shortfall_minutes':budget-room,'reasons':reasons}
    if (feedback or {}).get('time_available') in ('busier','freer'):result['adjusted_minutes']=Placer(config,now,reserved,start,end,feedback).room()
    return result

def slot_limit(config,now,reserved,start,end,feedback=None):
    """The longest task the window can hold in one study slot: the longest free window on any day, within that day's remaining hours and the session length."""
    placer=Placer(config,now,reserved,start,end,feedback);longest=0
    for day in placer.days():
        room=max(0,placer.capacity.day_limit(day)-placer.day_used.get(day,0))
        longest=max(longest,min(room,max((high-low for low,high,_ in placer.capacity.eligible(day) or []),default=0)))
    return min(config.preferred_session_minutes,longest)//STEP*STEP
