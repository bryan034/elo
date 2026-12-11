"""Which planner fields are still empty, and the one question Pip asks next about them."""
from datetime import date
from app.schemas.roadmap import DEFAULT_INTERVIEW_FOCUS_DAYS

ORDER=('start_date','target_date','interview_date','interview_focus_days','weekly_minutes','blocks','learning_focus','blackouts')
OPTIONAL={'interview_date','interview_focus_days','blackouts'}
DATE_ISSUES={'start_date':{'start_in_past'},'target_date':{'missing_target','target_before_start','target_elapsed','runway_too_long'}}
INTERVIEW_ISSUES={'interview_date':'interview_outside_runway','interview_focus_days':'interview_focus_too_long'}
READY='That’s everything the planner needs. Review it, then press Generate.'

def is_empty(field,config,issues,interview_focus_selected):
    if field in DATE_ISSUES:return not DATE_ISSUES[field].isdisjoint(issues)
    if field=='interview_date':return not (config.interview_date or config.interview_date_unsure)
    if field=='interview_focus_days':return not interview_focus_selected and config.interview_focus_days==DEFAULT_INTERVIEW_FOCUS_DAYS
    if field=='learning_focus':return not (config.learning_focus or config.learning_topics or config.learning_notes.strip())
    return not getattr(config,field)

def open_fields(config,issues,asked=(),*,interview_focus_selected=False):
    return [field for field in ORDER if INTERVIEW_ISSUES.get(field) in issues or (
        (field not in OPTIONAL or field not in asked) and is_empty(field,config,issues,interview_focus_selected))]

def goal_skills(goal):
    return [skill['name'] for skill in (goal or {}).get('skills') or [] if isinstance(skill,dict) and isinstance(skill.get('name'),str) and skill['name'].strip()][:4]

def target_hint(goal,defaults,today):
    saved=defaults.get('application_date')
    if isinstance(saved,str) and saved>today.isoformat():return f' You saved an application date of {date.fromisoformat(saved):%-d %B %Y}, so we could aim for that.'
    for item in (goal or {}).get('job_dates') or []:
        when=item.get('date') if isinstance(item,dict) else None
        if isinstance(when,str) and when>today.isoformat() and isinstance(item.get('kind'),str):
            return f' Your goal mentions a {item["kind"].replace("_"," ")} on {date.fromisoformat(when):%-d %B %Y}, so we could plan around that.'
    return ''

def question(field,goal,defaults,today,config,issue=None):
    if field=='start_date':return 'When would you like to start? Today works, or pick a later date.'
    if field=='target_date':return 'When would you like to be ready? Give me a date or a length of time, such as 8 weeks.'+target_hint(goal,defaults,today)
    if field=='weekly_minutes':
        hours=defaults.get('weekly_hours')
        saved=f' You previously saved {hours:g} hours a week, which we can start from.' if isinstance(hours,(int,float)) and hours>0 else ''
        return 'How many hours a day can you study? A rough number is fine.'+saved
    if field=='blocks':return 'Which days and times do you usually study? For example, weekday evenings from 7pm for an hour.'
    if field=='learning_focus':
        skills=goal_skills(goal)
        named=f' skills from your goal, such as {", ".join(skills)}, or' if skills else ''
        return f'What would you like to focus on? You can pick{named} a style such as interview practice, hands-on projects or courses.'
    if field=='interview_date':
        ask='When is your interview? If it’s not confirmed yet, say so and I’ll plan towards your target date.'
        return f'{issue} {ask}' if issue else ask
    if field=='interview_focus_days':
        ask='How many days before the interview would you like to focus on interview prep?'
        if issue:return f'{issue} {ask} Say 0 to turn it off.'
        return f'{ask} You can keep {config.interview_focus_days}, choose another number, or say 0 to turn it off.'
    return 'Are there any days or times you can’t study, such as holidays or work commitments? Say none if there aren’t any.'
