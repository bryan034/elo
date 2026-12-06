"""Role targets on the shared 1-10 competence scale.

Levels rate understanding of the subject: 1-3 basic, 4-6 moderate, 7-8 good, 9-10 expert.
elo computes every level from weights: a baseline for the role's seniority, plus the experience asked
for, plus the skill's stated priority (or, when no priority flags it, how central the research model
judged it to the role), plus one when public research discusses it. The research model only sorts each
skill into a tier; it never picks the number. A level the employer states outright is a floor (or, for
basic wording, a ceiling). Every weight lives in the tables below.
"""
import re
from elo_shared.competence_scale import MIN_LEVEL, MAX_LEVEL
from elo_shared.skill_tree import sub_skill_target
from app.schemas.analysis import CompetenceTarget, TargetExample
from app.repositories.goals import now

SENIORITY_BASE = (
    (r'\b(principal|distinguished|fellow|director|vp|vice president|head of)\b', 7, 'principal or director role'),
    (r'\b(lead|staff|manager)\b', 7, 'lead role'),
    (r'\b(senior|sr)\b', 7, 'senior role'),
    (r'\b(mid|mid.level|intermediate)\b', 6, 'mid-level role'),
    (r'\b(junior|jr|graduate|entry|entry.level|associate|trainee|fresh)\b', 5, 'entry-level role'),
    (r'\b(intern|internship|attachment|placement)\b', 5, 'internship'),
)
EMPLOYMENT_BASE = {'internship': (5, 'internship'), 'full_time': (5, 'full-time role'), 'part_time': (5, 'part-time role'),
                   'contract': (5, 'contract role'), 'unknown': (5, 'role')}
EXPERIENCE_WEIGHT = ((37, 3), (12, 2), (0, 1))
ENTRY_BASE = 5
PRIORITY_WEIGHT = {'required': (3, 'required by the employer'), 'preferred': (2, 'preferred by the employer')}
ABOVE_ENTRY_PRIORITY_WEIGHT = {'required': (2, 'required by the employer'), 'preferred': (1, 'preferred by the employer')}
JUDGED_PRIORITY_REASON = 'judged important for the role'
DEFAULT_TIER = 'supporting'
CENTRALITY_WEIGHT = {'core': (3, 'core to the role'), 'supporting': (1, 'a supporting skill'), 'peripheral': (0, None)}
RESEARCH_WEIGHT = (1, 'discussed in public research')
STATED_FLOORS = ((r'\b(expert|expertise|mastery|authoritative)\b', 'expert', 9),
                 (r'\b(advanced|proficient|proficiency|complex|in.depth)\b', 'advanced', 7),
                 (None, 'intermediate', 5))
STATED_CEILING = (r'\b(beginner|basic|exposure)\b', 'beginner', 3)


def _key(name): return ' '.join(name.casefold().split())


def _mentions(name, text):
    """The skill's whole name as a phrase, respecting symbols such as C++ or C#."""
    name=_key(name)
    if len(name)<=1: return False
    return bool(re.search(r'(?<![\w+#])'+re.escape(name)+r'(?![\w+#])', _key(text or '')))


def role_base(goal):
    for text in (getattr(goal,'seniority_level',None), getattr(goal,'role',None)):
        for pattern,level,label in SENIORITY_BASE:
            if text and re.search(pattern, text, re.I): return level,label
    return EMPLOYMENT_BASE.get(getattr(goal,'employment_type','unknown') or 'unknown', EMPLOYMENT_BASE['unknown'])


def stated_bounds(skill):
    """The employer's own stated level as (floor, ceiling); only employer skills state one."""
    if skill.origin!='employer': return None,None
    text=' '.join(v or '' for v in (skill.evidence, skill.context))
    for pattern,proficiency,level in STATED_FLOORS:
        if skill.required_proficiency==proficiency or pattern and re.search(pattern, text, re.I): return level,None
    pattern,proficiency,level=STATED_CEILING
    if skill.required_proficiency==proficiency or re.search(pattern, text, re.I): return None,level
    return None,None


def fresh_report(research):
    report=getattr(research, 'intelligence', None)
    if not report or report.status not in {'completed','partial'} or report.expires_at<=now(): return None
    return report


def finding_sources(name, categories):
    """Source ids of findings that discuss the skill."""
    sources=[]
    for result in (categories or {}).values():
        for finding in result.findings:
            if _mentions(name, finding.value): sources+=finding.source_ids
    return list(dict.fromkeys(sources))


def weighted_level(skill, goal=None, categories=None, tier=DEFAULT_TIER):
    """The weighted level and the contribution of each weight, before stated bounds.

    `skill` needs name, priority and required_experience_months; `goal` role, seniority_level
    and employment_type; `categories` are fresh research findings by category, if any. Priority
    weighs less above entry level; centrality counts only when priority carries no weight of its own.
    """
    base,label=role_base(goal);level=base
    reasons=[f'{label} baseline {level}']
    def add(weight, reason):
        nonlocal level
        if weight: level+=weight;reasons.append(f'{reason} {weight:+d}')
    months=getattr(skill,'required_experience_months',None)
    if months is not None: add(next(w for m,w in EXPERIENCE_WEIGHT if months>=m), f'{months} months’ experience asked')
    priority=(PRIORITY_WEIGHT if base<=ENTRY_BASE else ABOVE_ENTRY_PRIORITY_WEIGHT).get(skill.priority)
    if priority and getattr(skill,'priority_origin',None)=='generated_guidance': priority=(priority[0],JUDGED_PRIORITY_REASON)
    add(*priority or CENTRALITY_WEIGHT[tier])
    if finding_sources(skill.name, categories): add(*RESEARCH_WEIGHT)
    return max(MIN_LEVEL, min(MAX_LEVEL, level)),reasons


def research_rating(skill, research):
    """The fresh model rating for this skill, the public sources it cites and those discussing the skill."""
    report=fresh_report(research)
    if not report: return None,[],[]
    urls={s.source_id:s.url for s in research.sources}
    rating=next((r for r in getattr(report,'skill_levels',None) or [] if _key(r.skill)==_key(skill.name)), None)
    findings={f.finding_id:f for result in report.categories.values() for f in result.findings}
    cited=[urls[s] for i in (rating.finding_ids if rating else []) if i in findings for s in findings[i].source_ids if s in urls]
    used=[urls[s] for s in finding_sources(skill.name, report.categories) if s in urls]
    return rating,list(dict.fromkeys(cited)),list(dict.fromkeys(used))


def _plain_reason(reason):
    """A weight's reason without its number, e.g. "internship baseline 5" -> "internship"."""
    return re.sub(r'(\s+baseline)?\s+[+-]?\d+$', '', reason)


def _fit(text, room):
    return text if len(text)<=room else text[:max(room-1,0)].rstrip()+'…'


def reported_examples(rating, research):
    """The rating's reported examples, each linked to the first public source of the finding it restates."""
    if not rating: return []
    urls={s.source_id:s.url for s in research.sources}
    findings={f.finding_id:f for result in research.intelligence.categories.values() for f in result.findings}
    examples=[]
    for example in getattr(rating,'reported_examples',None) or []:
        finding=findings.get(example.finding_id)
        if not finding: continue
        url=next((urls[s] for s in finding.source_ids if s in urls), None)
        examples.append(TargetExample(text=_fit(example.text,600), source_url=url))
    return examples[:2]


def target_for(skill, research=None, goal=None):
    report=fresh_report(research)
    employment=getattr(report,'employment_type','unknown')
    if goal is not None and employment!='unknown' and goal.employment_type=='unknown':
        goal=goal.model_copy(update={'employment_type':employment})
    rating,cited,used=research_rating(skill, research)
    level,reasons=weighted_level(skill, goal, report.categories if report else None, rating.tier if rating else DEFAULT_TIER)
    floor,ceiling=stated_bounds(skill);bound=None
    if floor and level<floor: level,bound=floor,f'The job description asks for at least {floor}.'
    if ceiling and level>ceiling: level,bound=ceiling,f'The job description asks only for basic understanding ({ceiling}).'
    reason=_fit(rating.rationale,600) if rating else None
    facts=[f for f in (_plain_reason(r) for r in reasons) if f!='role']
    weighed='Pip weighed it from '+(f"the role: {'; '.join(facts)}." if facts else 'the role.')
    summary=f'{reason} {weighed}' if reason else f'Research hasn’t rated this skill yet, so {weighed}'
    explanation=_fit(f'{bound} {summary}' if bound else summary, 600)
    demand=getattr(rating,'employer_demand',None) if rating else None
    links=cited if rating else used
    basis='job_description' if bound else 'research' if links else 'inferred'
    return CompetenceTarget(level=level, basis=basis, explanation=explanation,
                            employer_demand=_fit(demand,600) if demand else None,
                            reported_examples=reported_examples(rating, research),
                            rating_reason=_fit(f'{bound} {reason}',600) if bound and reason else reason,
                            source_urls=list(dict.fromkeys([*links,*skill.source_urls]))[:10])


SUB_SKILL_PART = {'essential': 'Essential', 'important': 'Important', 'supporting': 'Supporting'}
SUB_SKILL_OFFSET_REASON = {0: 'so it targets the role’s level', 1: 'so it targets one level below', 2: 'so it targets two levels below'}


def sub_skill_targets(skill, target):
    """The skill's sub-skills with targets set below `target` by their importance; the basis is the skill's."""
    targets=[]
    for sub in skill.sub_skills:
        level=sub_skill_target(target.level, sub.importance)
        offset=target.level-level
        reason=SUB_SKILL_OFFSET_REASON[offset]
        explanation=_fit(f'{SUB_SKILL_PART[sub.importance]} part of {skill.name} for this role, {reason}.',600)
        targets.append(sub.model_copy(update={'competence_target':CompetenceTarget(level=level,basis=target.basis,explanation=explanation)}))
    return targets


def calibrated_skill(skill, research=None, goal=None):
    target=target_for(skill,research,goal)
    return skill.model_copy(update={'competence_target':target,'sub_skills':sub_skill_targets(skill,target)})


def calibrated_goal(goal, research=None):
    return goal.model_copy(update={'skills':[calibrated_skill(s,research,goal) for s in goal.skills]})
