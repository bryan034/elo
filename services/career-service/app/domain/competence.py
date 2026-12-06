"""Role targets on the shared 1-10 competence scale.

Levels rate understanding of the subject: 1-3 basic, 4-6 moderate, 7-8 good, 9-10 expert.
Seniority sets the baseline: entry 4, mid-level 5, senior 6. Centrality adds 3 for core, 1 for
supporting, or 0 for peripheral; the tier is the higher of the duty-judged centrality and a fresh
research tier. An employer requirement lifts peripheral to supporting. Experience adds 1 to 3 when
stated. A research mention adds 1 only for skills without a fresh research tier. Employer proficiency
can set a floor for any skill; basic wording caps peripheral skills at 3 and supporting skills at 4.
"""
import re
from elo_shared.competence_scale import MIN_LEVEL, MAX_LEVEL
from elo_shared.skill_tree import sub_skill_target
from app.schemas.analysis import CompetenceTarget, TargetExample
from app.repositories.goals import now

SENIORITY_BASE = (
    (r'\b(principal|distinguished|fellow|director|vp|vice president|head of)\b', 6, 'principal or director role'),
    (r'\b(lead|staff|manager)\b', 6, 'lead role'),
    (r'\b(senior|sr)\b', 6, 'senior role'),
    (r'\b(mid|mid.level|intermediate)\b', 5, 'mid-level role'),
    (r'\b(junior|jr|graduate|entry|entry.level|associate|trainee|fresh)\b', 4, 'entry-level role'),
    (r'\b(intern|internship|attachment|placement)\b', 4, 'internship'),
)
ENTRY_BASE = 4
EMPLOYMENT_LABEL = {'internship': 'internship', 'full_time': 'full-time role', 'part_time': 'part-time role',
                    'contract': 'contract role'}
EXPERIENCE_WEIGHT = ((37, 3), (12, 2), (0, 1))
DEFAULT_TIER = 'supporting'
TIER_RANK = {'peripheral': 0, 'supporting': 1, 'core': 2}
BASIC_CEILING = {'peripheral': 3, 'supporting': 4}
CENTRALITY_WEIGHT = {'core': (3, 'core to the role'), 'supporting': (1, 'a supporting skill'), 'peripheral': (0, None)}
RESEARCH_WEIGHT = (1, 'discussed in public research')
PROFICIENCY_BOUNDS = {'expert': (9, None), 'advanced': (7, None), 'intermediate': (5, None), 'beginner': (None, 3)}
PROFICIENCY_WORDS = {
    'expert': r'\b(expert|expertise|mastery|authoritative)\b',
    'advanced': r'\b(advanced|in[- ]depth|complex)\b',
    'intermediate': r'\b(proficient|proficiency|working knowledge)\b',
    'beginner': r'\b(basic|beginner|exposure|foundational)\b',
}
NO_BOUND = (None, None)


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
    return ENTRY_BASE, EMPLOYMENT_LABEL.get(getattr(goal, 'employment_type', None), 'role')


def _proficiency_words(text):
    text = _key(text)
    return [level for level, pattern in PROFICIENCY_WORDS.items() if re.search(pattern, text)]


def _skill_proficiency_words(name, text):
    mentioned = False
    for sentence in re.split(r'[.;\n]', text):
        preceding = []
        for clause in re.split(r',|\b(?:and|or|but|while)\b', sentence, flags=re.I):
            levels = _proficiency_words(clause)
            if _mentions(name, clause):
                mentioned = True
                if levels or preceding:
                    return levels or preceding
            if levels:
                preceding = levels
    if mentioned:
        return []
    levels = _proficiency_words(text)
    return levels if len(levels) == 1 else []


def stated_bounds(skill):
    if skill.origin != 'employer':
        return NO_BOUND
    if skill.required_proficiency:
        return PROFICIENCY_BOUNDS[skill.required_proficiency]
    text = ' '.join(value or '' for value in (skill.evidence, skill.context))
    levels = _skill_proficiency_words(skill.name, text)
    if 'beginner' in levels:
        return NO_BOUND if {'advanced', 'expert'}.intersection(levels) else PROFICIENCY_BOUNDS['beginner']
    return PROFICIENCY_BOUNDS[levels[0]] if levels else NO_BOUND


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


def weighted_level(skill, goal, categories, research_tier):
    base, label = role_base(goal)
    tier = max((t for t in (research_tier, skill.centrality) if t), key=TIER_RANK.get, default=DEFAULT_TIER)
    lift = tier == 'peripheral' and skill.priority == 'required' and skill.priority_origin != 'generated_guidance'
    if lift:
        tier = DEFAULT_TIER
    weights = []
    months = skill.required_experience_months
    if months is not None:
        weights.append((next(w for m, w in EXPERIENCE_WEIGHT if months >= m), f'{months} months’ experience asked'))
    weight, reason = CENTRALITY_WEIGHT[tier]
    if lift:
        reason = 'treated as a supporting skill because the employer requires it'
    weights.append((weight, reason))
    if research_tier is None and finding_sources(skill.name, categories):
        weights.append(RESEARCH_WEIGHT)
    level = base + sum(weight for weight, _ in weights)
    reasons = [f'{label} baseline {base}', *(f'{reason} {weight:+d}' for weight, reason in weights if weight)]
    return max(MIN_LEVEL, min(MAX_LEVEL, level)), tier, reasons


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
    """A weight's reason without its number, e.g. "internship baseline 4" -> "internship"."""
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
    rating, cited, used = research_rating(skill, research)
    weighted, tier, reasons = weighted_level(skill, goal, report.categories if report else None, rating.tier if rating else None)
    level = weighted
    floor, ceiling = stated_bounds(skill)
    note = None
    if floor and level < floor:
        level, note = floor, f'The job description asks for at least {floor}.'
    elif ceiling and tier == 'core':
        note = ('The job description asks for basic understanding to apply, but the role’s main duties rely on '
                'this skill, so the target aims higher.')
    elif ceiling and level > BASIC_CEILING[tier]:
        level = BASIC_CEILING[tier]
        note = f'The job description asks only for basic understanding, so the target stops at {level}.'
    reason=_fit(rating.rationale,600) if rating else None
    facts=[f for f in (_plain_reason(r) for r in reasons) if f!='role']
    weighed='Pip weighed it from '+(f"the role: {'; '.join(facts)}." if facts else 'the role.')
    summary=f'{reason} {weighed}' if reason else f'Research hasn’t rated this skill yet, so {weighed}'
    explanation=_fit(f'{note} {summary}' if note else summary, 600)
    demand=getattr(rating,'employer_demand',None) if rating else None
    links=cited if rating else used
    basis='job_description' if level != weighted else 'research' if links else 'inferred'
    return CompetenceTarget(level=level, basis=basis, explanation=explanation,
                            employer_demand=_fit(demand,600) if demand else None,
                            reported_examples=reported_examples(rating, research),
                            rating_reason=_fit(f'{note} {reason}',600) if note and reason else reason,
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
