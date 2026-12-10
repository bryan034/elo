"""Information Career could not retrieve, grouped for the user."""
from app.domain.sub_skill_fill import MAX_FAILURES, attempt_key
from app.schemas.opportunity import CATEGORIES
from app.workflows.goal_summary import CATEGORY_LABELS

FIELD_LABELS={
    'recruitment_stages':'Recruitment stages','interview_questions':'Interview questions','difficulty':'Interview difficulty',
    'application_timeline':'Application timeline','preparation_topics':'Preparation topics','candidate_experience':'Candidate experiences',
    'round_format':'Interview round formats','round_gap':'Time between interview rounds',
    'compensation':'Pay','benefits':'Benefits','projects':'Typical projects','mentorship':'Mentorship','work_life_balance':'Work-life balance',
    'full_time_role':'Full-time roles after the internship','career_path':'Career path','conversion_salary':'Full-time pay after conversion',
    'conversion_rate':'Return offer rate','historical_cohort':'Past intern cohorts','offer_acceptance':'Offer acceptance',
    'company_culture':'Company culture','team_culture':'Team culture','management':'Management style',
}


def research_sections(job):
    """One section per researched category whose fields have no validated finding, and the categories that failed outright, once the run has finished."""
    if not job or not job.get('finished'):return []
    sections=[]
    for category in CATEGORIES:
        value=(job.get('categories') or {}).get(category) or {}
        if value.get('status') in (None,'not_applicable','pending','running'):continue
        items=list(dict.fromkeys(FIELD_LABELS.get(field,field.replace('_',' ').capitalize()) for field in value.get('missing_fields') or []))
        if items:sections.append({'title':CATEGORY_LABELS[category],'items':items})
    failed=[CATEGORY_LABELS[category] for category in CATEGORIES
        if ((job.get('categories') or {}).get(category) or {}).get('status')=='failed' and not ((job.get('categories') or {}).get(category) or {}).get('missing_fields')]
    if failed:sections.append({'title':'Research not retrieved','items':failed})
    return sections


def unretrieved_sections(goal, job, skill_attempts):
    if goal is None:
        return []
    sections = research_sections(job)
    missing = []
    for skill in goal.skills:
        attempt = skill_attempts.get(attempt_key(skill), {})
        if not skill.sub_skills and attempt.get('state') == 'failed' and attempt['failures'] >= MAX_FAILURES:
            missing.append(skill.name)
    if missing:
        sections.append({'title': 'Skills breakdown', 'items': missing})
    return sections
