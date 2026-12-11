"""Discovery-only, evidence-backed readiness checks; no model or network calls."""
import re
from app.schemas.discovery import DiscoveryAnswer,DiscoveryUnderstanding,Decision

REQUIRED_FIELDS=('field','role_family_or_work','interest','other_interests','avoided_activities','work_preferences','location')
CAREER_STAGES={'student':'internship','national_service':'entry_level','employed':'experienced'}
DEFAULT_PLACE='Singapore'
MAX_PLACES=5
QUESTIONS = {
    'field': 'Which field and, if possible, specific role would you like to explore? You can keep it broad.',
    'role_family_or_work': 'Is there a specific role or kind of work you want to explore within this field? You can keep it broad.',
    'interest': 'What interests you about this field? You can say unsure.',
    'other_interests': 'What other interests do you have, related or unrelated to this field? You can say unsure.',
    'avoided_activities': 'What activities do you strongly want to avoid? You can say unsure.',
    'work_preferences': 'What work preferences or constraints matter to you? You can say unsure.',
    'location': 'Where would you like to work? You can name more than one place, or say unsure.',
}


def profile_career_stage(profile):
    status=profile.get('occupational_status')
    if status=='unemployed':return 'experienced' if profile.get('previously_employed') is True else 'entry_level'
    return CAREER_STAGES.get(status,'unspecified')


def keeps_broad(value):
    answer=value.role_family_or_work
    return answer.status in ('unsure','skipped') or (answer.status=='known' and answer.value=='keep it broad')


def clarification_bundle(understanding):
    missing=missing_fields(understanding)
    lines=[]
    if 'field' in missing:lines.append(QUESTIONS['field'])
    elif 'role_family_or_work' in missing:lines.append(QUESTIONS['role_family_or_work'])
    for name in ('interest','other_interests','avoided_activities','work_preferences','location'):
        if name in missing:lines.append(QUESTIONS[name])
    if not lines:lines=[QUESTIONS['field']]
    return [f'{i}. {question}' for i,question in enumerate(lines,1)]


def explicit_uncertainty(understanding, messages, message):
    response=' '.join(re.findall(r"\w+",message.casefold().replace("’","'").replace("'","")))
    if response in ('unsure about the rest','not sure about the rest','im not sure about the rest','i am not sure about the rest','skip the rest'):
        topics=REQUIRED_FIELDS
    elif response in ('unsure','not sure','im not sure','i am not sure','skip') and messages and messages[-1]['role']=='assistant':
        last_reply=messages[-1]['content']
        topics=[name for name,question in QUESTIONS.items() if last_reply.endswith(question)]
    else:
        return
    status='skipped' if response.startswith('skip') else 'unsure'
    for name in topics:
        if getattr(understanding,name).status=='unanswered':
            setattr(understanding,name,DiscoveryAnswer(status=status,evidence=message))


def grounded_understanding(proposed, previous, messages, *, changed_field=False, current_message=''):
    """Keep only user-backed updates; missing is never converted to unsure.

    Python verifies the supplied evidence actually belongs to this chat.
    """
    result=DiscoveryUnderstanding.model_validate(previous or {})
    if changed_field:
        for name in ('field','role_family_or_work','interest','skill_ambiguity'):
            setattr(result,name,DiscoveryAnswer())
    user_messages=[m['content'] for m in messages if m['role']=='user']+[current_message]
    answering={' '.join(getattr(proposed,name).value.casefold().split()) for name in DiscoveryUnderstanding.model_fields
               if getattr(proposed,name).status=='known' and getattr(proposed,name).value}
    for name in DiscoveryUnderstanding.model_fields:
        answer=getattr(proposed,name)
        if answer.status=='unanswered':continue
        if not answer.evidence or not any(answer.evidence in text for text in user_messages):continue
        if answer.status in ('unsure','skipped') and (answer.value or ' '.join(answer.evidence.casefold().split()) in answering):continue
        if changed_field and name in ('field','role_family_or_work','interest','skill_ambiguity') and answer.evidence not in current_message:continue
        if answer.status=='known' and not answer.value:continue
        if name=='skill_ambiguity' and answer.status=='known' and answer.value not in ('material','resolved'):continue
        setattr(result,name,answer)
    explicit_uncertainty(result,messages,current_message)
    return result


def missing_fields(understanding):
    value=DiscoveryUnderstanding.model_validate(understanding or {})
    missing=[name for name in REQUIRED_FIELDS if (answer:=getattr(value,name)).status=='unanswered'
             or not answer.evidence or answer.status=='known' and not answer.value]
    if (value.role_family_or_work.status=='known' and value.field.status=='known'
        and value.role_family_or_work.value and value.field.value
        and value.role_family_or_work.value.casefold()==value.field.value.casefold()
        and not keeps_broad(value)):
        if 'role_family_or_work' not in missing:missing.insert(0,'role_family_or_work')
    if (value.skill_ambiguity.status=='known' and value.skill_ambiguity.value=='material'
        and not keeps_broad(value)):
        if 'role_family_or_work' not in missing:missing.insert(0,'role_family_or_work')
    return missing


def ready_for_research(decision):
    value=Decision.model_validate(decision)
    return bool(value.scope and value.understanding.field.status=='known' and not missing_fields(value.understanding.model_dump())
        and value.scope.field.casefold() not in ('unsure','unknown','unspecified','skip'))


def research_context(understanding):
    value=DiscoveryUnderstanding.model_validate(understanding or {})
    return {name:answer.value for name in ('role_family_or_work','interest','avoided_activities','work_preferences')
            if (answer:=getattr(value,name)).status=='known'}


def places(understanding):
    """Distinct places from the location answer; the model separates several places with semicolons."""
    answer=DiscoveryUnderstanding.model_validate(understanding or {}).location
    if answer.status!='known' or not answer.value:return []
    distinct={}
    for part in re.split(r'[;\n]',answer.value):
        place=' '.join(part.split())
        if place:distinct.setdefault(place.casefold(),place)
    return list(distinct.values())[:MAX_PLACES]


def search_places(scope):
    """Places to search; legacy scopes only have the display string, and unsure means Singapore."""
    return filter_places(scope) or [DEFAULT_PLACE]


def filter_places(scope):
    return list(scope.locations) or ([scope.location] if scope.location else [])
