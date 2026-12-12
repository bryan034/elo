"""Role targets on the shared understanding scale, independent of the candidate's evidence."""
import re
from elo_shared.competence_scale import MAX_LEVEL
from elo_shared.skill_tree import DEFAULT_TIER, sub_skill_target, tier_points
from app.schemas.analysis import CompetenceTarget, TargetExample, duty_tier

SENIORITY_BANDS = (
    (r'\b(principal|distinguished|fellow|director|vp|vice president|head of)\b', 'senior', 'principal or director role'),
    (r'\b(senior|sr)\b', 'senior', 'senior role'),
    (r'\b(mid|midlevel|intermediate)\b', 'mid', 'mid-level role'),
    (r'\b(intern|internship|attachment|placement)\b', 'entry', 'internship'),
    (r'\b(junior|jr|graduate|entry|trainee|fresh)\b', 'entry', 'entry-level role'),
    (r'\b(lead|staff|manager)\b', 'senior', 'lead role'),
    (r'\bassociate\b', 'entry', 'entry-level role'),
)
EMPLOYMENT_LABEL = {'internship': 'internship', 'full_time': 'full-time role', 'part_time': 'part-time role',
                    'contract': 'contract role'}
EXPERIENCE_WEIGHT = ((37, 3), (12, 2), (0, 1))
TIER_RANK = {'peripheral': 0, 'supporting': 1, 'core': 2}
BASIC_CEILING = {'peripheral': 3, 'supporting': 4}
BASIC_ABOVE_ROLE = {'core': 'main duties rely on this skill', 'supporting': 'duties use this skill regularly'}
DUTIES_SET_TIER = 'How central this skill is follows the job description’s duties.'
ROLE_LEVELS = {
    'entry': {'peripheral': 4, 'supporting': 5, 'core': 7},
    'mid': {'peripheral': 5, 'supporting': 6, 'core': 8},
    'senior': {'peripheral': 6, 'supporting': 7, 'core': 9},
}
TIER_LABELS = {'core': 'core to the role', 'supporting': 'a supporting skill', 'peripheral': 'occasional use'}
GOOD_UNDERSTANDING = 8
MAX_DEPTH_SHIFT = 2
DEPTH_ANCHORS = (
    (9, r'internals', 'explaining internals'),
    (8, r'edge cases?', 'handling edge cases'),
    (6, r'trade[ -]?offs?', 'weighing trade-offs'),
)
DEPTH_ACTION = r'(?:explain|understand|handle|analyse|analyze|weigh|evaluate|discuss)'
UNCERTAIN_DEMAND = re.compile(r"\b(?:no|not|never|without|optional|avoid|or|if)\b|n['’]t\b", re.I)
PROFICIENCY_BOUNDS = {'expert': (9, None), 'advanced': (7, None), 'intermediate': (5, None), 'beginner': (None, 3)}
NO_BOUND = (None, None)


def _key(name): return ' '.join(name.casefold().split())


def _mentions(name, text):
    """The skill's whole name as a phrase, respecting symbols such as C++ or C#."""
    name=_key(name)
    if len(name)<=1: return False
    return bool(re.search(r'(?<![\w+#])'+re.escape(name)+r'(?![\w+#])', _key(text or '')))


def role_band(goal):
    employment = getattr(goal, 'employment_type', None)
    title = 'internship' if employment == 'internship' else getattr(goal, 'role', None)
    for text in (getattr(goal, 'seniority_level', None), title):
        for pattern, band, label in SENIORITY_BANDS:
            if text and re.search(pattern, text, re.I):
                return band, label
    return 'entry', EMPLOYMENT_LABEL.get(employment, 'role')


def stated_bounds(skill):
    if skill.origin != 'employer' or not skill.required_proficiency:
        return NO_BOUND
    return PROFICIENCY_BOUNDS[skill.required_proficiency]


def finished_report(research):
    report=getattr(research, 'intelligence', None)
    if not report or report.status not in {'completed','partial'}: return None
    return report


def finding_sources(name, categories):
    """Sources that support a skill mention when there is no role rating."""
    sources=[]
    for result in (categories or {}).values():
        if result.status not in {'completed', 'partial'}:
            continue
        for finding in result.findings:
            if finding.scope != 'exact' or finding.conflict_group or finding.evidence_type == 'inferred':
                continue
            if finding.confidence in {'high', 'medium'} and _mentions(name, finding.value) and not UNCERTAIN_DEMAND.search(finding.value):
                sources += finding.source_ids
    return list(dict.fromkeys(sources))


def _exploring(goal):
    return getattr(goal, 'target_type', None) == 'career_exploration'


def unlifted_tier(skill, goal, research_tier):
    if _exploring(goal):
        return max((t for t in (research_tier, skill.centrality) if t), key=TIER_RANK.get, default=DEFAULT_TIER)
    return skill.centrality or research_tier or DEFAULT_TIER


def duty_depth(name, goal):
    """Accept only direct, skill-qualified demands such as 'Explain SQL trade-offs'."""
    duties = [_key(d) for d in getattr(goal, 'responsibilities', ())
              if _mentions(name, d) and not UNCERTAIN_DEMAND.search(d)]
    if not duties:
        return None
    skill = re.escape(_key(name))
    for level, concept, description in DEPTH_ANCHORS:
        subject = rf'(?:{skill} {concept}|{concept} (?:in|of|for) {skill})'
        pattern = rf'^{DEPTH_ACTION} (?:the )?{subject}(?![\w+#])'
        if any(re.match(pattern, duty) for duty in duties):
            return level, f'The duties call for {description}.'
    return None


def expected_depth(rating):
    expectation = getattr(rating, 'expectation', None)
    if not expectation:
        return None
    text = _key(expectation.depth)
    if UNCERTAIN_DEMAND.search(text) or not re.match(rf'^{DEPTH_ACTION} ', text):
        return None
    for level, concept, description in DEPTH_ANCHORS:
        if re.search(rf'\b{DEPTH_ACTION} (?:[\w-]+ ){{0,4}}{concept}\b', text):
            return level, f'The role research points to {description}.'
    return None


def weighted_level(skill, goal, rating, mentioned):
    band, label = role_band(goal)
    unlifted = unlifted_tier(skill, goal, rating.tier if rating else None)
    tier = duty_tier(unlifted, skill.priority, skill.priority_origin)
    lifted = tier != unlifted
    role_level = ROLE_LEVELS[band][tier]
    reasons = [] if label == 'role' else [label]
    reasons.append('treated as a supporting skill because the employer requires it' if lifted else TIER_LABELS[tier])

    level = role_level
    months = skill.required_experience_months
    if months is not None:
        weight = next(w for m, w in EXPERIENCE_WEIGHT if months >= m)
        limit = MAX_LEVEL if role_level > GOOD_UNDERSTANDING else GOOD_UNDERSTANDING
        level = min(role_level + weight, limit)
        reasons.append(f'{months} months of requested experience')
    elif mentioned and not rating and level < GOOD_UNDERSTANDING:
        level += 1
        reasons.append('discussed in public research')

    depth = duty_depth(skill.name, goal) or expected_depth(rating)
    note = None
    if depth:
        anchor, explanation = depth
        demand = min(anchor, role_level + MAX_DEPTH_SHIFT)
        if demand >= level and demand > role_level:
            level, note = demand, explanation
    return level, tier, lifted, reasons, note


def research_rating(skill, research):
    """The saved model rating for this skill, the public sources it cites and those discussing the skill."""
    report=finished_report(research)
    if not report: return None,[],[]
    urls={s.source_id:s.url for s in research.sources}
    rating=next((r for r in getattr(report,'skill_levels',None) or [] if _key(r.skill)==_key(skill.name)), None)
    findings={f.finding_id:f for result in report.categories.values() for f in result.findings}
    cited=[urls[s] for i in (rating.finding_ids if rating else []) if i in findings for s in findings[i].source_ids if s in urls]
    used=[] if rating else [urls[s] for s in finding_sources(skill.name, report.categories) if s in urls]
    return rating,list(dict.fromkeys(cited)),list(dict.fromkeys(used))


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
    report=finished_report(research)
    employment=getattr(report,'employment_type','unknown')
    if goal is not None and employment!='unknown' and goal.employment_type=='unknown':
        goal=goal.model_copy(update={'employment_type':employment})
    rating, cited, used = research_rating(skill, research)
    weighted, tier, lifted, reasons, depth_note = weighted_level(skill, goal, rating, used)
    level = weighted
    floor, ceiling = stated_bounds(skill)
    note = None
    if floor and level < floor:
        level, note = floor, f'The job description asks for at least {floor}.'
    elif ceiling and tier != 'peripheral' and not lifted:
        note = (f'The job description asks only for basic understanding to apply, but the role’s {BASIC_ABOVE_ROLE[tier]}, '
                'so the target follows the role.')
    elif ceiling and level > BASIC_CEILING[tier]:
        level = BASIC_CEILING[tier]
        note = f'The job description asks only for basic understanding, so the target stops at {level}.'
    if rating and skill.centrality and not _exploring(goal) and rating.tier != skill.centrality:
        note = f'{note} {DUTIES_SET_TIER}' if note else DUTIES_SET_TIER
    reason=_fit(rating.rationale,600) if rating else None
    weighed = f"Pip weighed it from the role: {'; '.join(reasons)}."
    summary=f'{reason} {weighed}' if reason else f'Research hasn’t rated this skill yet, so {weighed}'
    if depth_note and level == weighted:
        summary = f'{depth_note} {summary}'
    explanation=_fit(f'{note} {summary}' if note else summary, 600)
    demand=getattr(rating,'employer_demand',None) if rating else None
    links=cited if rating else used
    basis='job_description' if level != weighted else 'research' if links else 'inferred'
    return CompetenceTarget(level=level, tier=tier, basis=basis, explanation=explanation,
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
    return skill.model_copy(update={'competence_target':target,'importance_points':tier_points(target.tier),
                                    'sub_skills':sub_skill_targets(skill,target)})


def calibrated_goal(goal, research=None):
    return goal.model_copy(update={'skills':[calibrated_skill(s,research,goal) for s in goal.skills]})
