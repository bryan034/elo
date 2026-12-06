"""Which planner fields are still empty, and the one question Pip asks next about them."""
from datetime import date

REQUIRED=('start_date','target_date','weekly_minutes','blocks','learning_focus')
OPTIONAL=('blackouts','interview_date')
DATE_ISSUES={'start_date':{'start_in_past'},'target_date':{'missing_target','target_before_start','target_elapsed','runway_too_long'}}
READY='That’s everything the planner needs. Review it, then press Generate.'

def is_empty(field,config,issues):
    if field in DATE_ISSUES:return bool(DATE_ISSUES[field]&issues)
    if field=='weekly_minutes':return not config.weekly_minutes
    if field=='interview_date':return 'interview_outside_runway' in issues or not (config.interview_date or config.interview_date_unsure)
    if field=='learning_focus':return not (config.learning_focus or config.learning_topics or config.learning_notes.strip())
    return not getattr(config,field)

def open_fields(reported,config,issues):
    """Fields the form reported empty, plus required ones it missed, that the saved settings still leave empty, in form order."""
    return [field for field in REQUIRED+OPTIONAL if (field in reported or field in REQUIRED) and is_empty(field,config,issues)]

def next_field(open_,asked):
    """The first required gap, else the first optional one not offered before."""
    return next((field for field in open_ if field in REQUIRED),None) or next((field for field in open_ if field not in asked),None)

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

def question(field,goal,defaults,today):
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
    if field=='interview_date':return 'When is your interview? If you’re not sure yet, say so and I’ll plan towards your target date.'
    return 'Are there any days or times you can’t study, such as holidays or work commitments? Say none if there aren’t any.'
