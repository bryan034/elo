"""Deterministic boundaries for public context, citations and interview projections."""
import re
import ipaddress
from urllib.parse import urlsplit,urlunsplit
from app.schemas.analysis import ResearchContext,InterviewSkill,InterviewProcess,InterviewStage,InterviewEvidence
from app.schemas.opportunity import CATEGORIES,FIELDS,Finding,plain_text
from app.repositories.goals import GoalError,fingerprint,now
from app.clients.search_sources import SUMMARY_LABEL,SourceAPIs
from .sources import pool

MIN_COMPANY_WORD = 3
MAX_RATED_SKILLS = 20
MAX_SKILL_HINTS = 4
PRIORITY_ORDER = {'required':0,'preferred':1}


def public_job_url(value):
    if not value:return None
    parsed=urlsplit(value);host=(parsed.hostname or '').casefold()
    if host=='localhost' or host.endswith(('.local','.localhost','.internal')) or parsed.username or parsed.password:return None
    try:
        if not ipaddress.ip_address(host).is_global:return None
    except ValueError:pass
    return urlunsplit((parsed.scheme,parsed.netloc,parsed.path,'',''))


def public_opportunity(goal):
    text=' '.join([goal.role,*[v.description for v in goal.non_skill_requirements]])
    employment=getattr(goal,'employment_type','unknown')
    employment=employment if employment!='unknown' else next((value for pattern,value in [(r'\bintern(?:ship)?\b','internship'),(r'\bfull[ -]time\b','full_time'),(r'\bpart[ -]time\b','part_time'),(r'\bcontract\b','contract')] if re.search(pattern,text,re.I)),'unknown')
    context={'company':goal.company,'role':goal.role,'field':goal.field,'location':goal.location,'seniority_level':goal.seniority_level,
             'employment_type':employment,'job_url':public_job_url(goal.job_url),
             'skill_hints':sorted({s.name for s in goal.skills if s.origin!='user_declaration'})[:60]}
    canonical={k:' '.join(v.casefold().split()) if isinstance(v,str) else v for k,v in context.items()}
    canonical['requirements_hash']=fingerprint({'responsibilities':goal.responsibilities,'conditions':[v.model_dump(mode='json') for v in goal.non_skill_requirements]})
    digest=fingerprint(canonical)
    return context,ResearchContext(**{k:context[k] for k in ('company','role','field','location','seniority_level')},details_fingerprint=digest)


def finding_identity(category,field,value,source_ids,round_number=None):
    """A finding's ID within one category; the same claim gets a different ID in each category that holds it."""
    return 'f'+fingerprint({'category':category,'field':field,'value':plain_text(value),'sources':sorted(source_ids),**({'round':round_number} if round_number else {})})[:16]


def fact_finding(category,fact,source,public):
    """One parsed fact as a labelled finding, downgraded where its page or the goal cannot carry the claim."""
    values=fact.model_dump(include={'field','value','confidence','evidence_type','scope','conflict_group','round_number','round_name'})
    cited=f'{source.title or ""} {plain_text(fact.value)}'.casefold()
    company=[w for w in re.findall(r'[a-z0-9]+',(public.get('company') or '').casefold()) if len(w)>=MIN_COMPANY_WORD and w not in {'ltd','limited','inc','pte','corp','corporation','company'}]
    if fact.scope=='exact' and company and not any(w in cited for w in company):values.update(scope='general',confidence='low')
    if public.get('employment_type')=='internship' and re.search(r'full[ -]time|permanent employee',cited) and not re.search(r'\bintern(?:s|ship)?\b',cited):values.update(scope='related_employment',confidence='low')
    if not public.get('company'):values.update(scope='general',confidence='low')
    if values['evidence_type']=='official' and source.reliability!='official' and source.platform!='employer':values['evidence_type']='third_party'
    if values['confidence']=='high' and source.reliability!='official':values['confidence']='medium'
    return Finding(**values,source_ids=[source.source_id],quotes=[SUMMARY_LABEL+fact.value],last_verified_at=now(),
        finding_id=finding_identity(category,fact.field,fact.value,[source.source_id],fact.round_number))


def answer_findings(answer,categories,public):
    """Findings per requested category, the pages they cite and how many facts were kept; a fact reaches every category with its field."""
    cited=[]
    for fact in answer.facts:
        try:cited.append((fact,pool([SourceAPIs.source(SourceAPIs.provider,fact.url,fact.title,SUMMARY_LABEL+fact.value)])[0]))
        except (GoalError,ValueError):continue
    findings={};sources={}
    for category in categories:
        own=[(fact,source) for fact,source in cited if fact.field in FIELDS[category]]
        findings[category]=[fact_finding(category,fact,source,public) for fact,source in own]
        sources[category]=pool([source.model_dump(mode='json') for _,source in own])
    return findings,sources,len(cited)


def one_name_per_round(findings):
    """Reports of one round share its first reported name, so a displayed title never joins several."""
    names={}
    for finding in findings:
        if finding.round_name:names.setdefault(finding.round_number,finding.round_name)
    return [f.model_copy(update={'round_name':names[f.round_number]}) if f.round_name else f for f in findings]


def interview_projection(categories,sources=()):
    """Interview skills and stages that questions read, taken from interview findings."""
    skills=[];stages=[]
    for finding in categories['interview_intelligence'].findings:
        if finding.field=='recruitment_stages':
            stages.append(InterviewStage(name=plain_text(finding.value)[:160],evidence=InterviewEvidence(source_ids=finding.source_ids,text=plain_text(finding.value))))
        elif finding.field in ('preparation_topics','interview_questions'):
            skills.append(InterviewSkill(name=plain_text(finding.value)[:160],category='Interview preparation',question_patterns=[plain_text(finding.value)] if finding.field=='interview_questions' else [],source_ids=finding.source_ids,independent_report_count=len({s.report_group for s in sources if s.source_id in finding.source_ids and s.report_group})))
    return skills,InterviewProcess(stages=stages[:8])


def rating_skills(goal):
    """Up to 20 skills, required first, then preferred: names, sub-skills, learning-item names as hints and the employer's stated expectations.

    Only names, sub-skills and hints are sent to research; never the whole job text, learning reasons, CV or user notes.
    """
    skills=sorted((s for s in goal.skills if s.origin!='user_declaration'),key=lambda s:PRIORITY_ORDER.get(s.priority,len(PRIORITY_ORDER)))
    return [{'name':s.name,'hints':[item.name for item in s.learning_items[:MAX_SKILL_HINTS]],'sub_skills':[{'name':sub.name,'importance':sub.importance} for sub in s.sub_skills],'priority':s.priority,'stated_proficiency':s.required_proficiency,
             'required_experience_months':s.required_experience_months,'employer_context':s.context if s.origin=='employer' else None}
            for s in skills[:MAX_RATED_SKILLS]]


def rated_skills(answer,skills,categories):
    """The answer's skill tiers, each citing the saved finding of the facts it names."""
    facts={fact.number:fact for fact in reversed(answer.facts)};contexts={s['name']:s.get('employer_context') for s in skills}
    def finding(number):
        fact=facts[number];category=next(c for c in CATEGORIES if fact.field in FIELDS[c])
        return next((f for f in categories[category].findings if f.field==fact.field and plain_text(f.value)==plain_text(fact.value)),None)
    def example(value):
        found=finding(value.fact) if value.fact in facts else None
        return {'name':value.name,'finding_id':found.finding_id if found else None}
    levels=[]
    for rating in answer.ratings:
        cited=[f for f in map(finding,rating.facts) if f]
        levels.append({'skill':rating.skill,'tier':rating.tier,'employer_demand':contexts.get(rating.skill) or None,
            'reported_examples':[{'text':plain_text(f.value),'finding_id':f.finding_id} for f in cited],
            'rationale':rating.rationale,'finding_ids':list(dict.fromkeys(f.finding_id for f in cited)),
            'expectation':{'depth':rating.depth,'examples':[example(e) for e in rating.examples]}})
    return levels


def goal_expectations(record,written_at):
    """Each rated skill's expectation as the goal stores it, its examples linked to the first page of the finding they cite."""
    urls={s.source_id:s.url for s in record.sources}
    findings={f.finding_id:f for result in record.intelligence.categories.values() for f in result.findings}
    def url(finding_id):
        finding=findings.get(finding_id)
        return next((urls[s] for s in finding.source_ids if s in urls),None) if finding else None
    return {level.skill:{'depth':level.expectation.depth,'research_id':record.id,'written_at':written_at,
                         'examples':[{'name':e.name,'source_url':url(e.finding_id)} for e in level.expectation.examples]}
            for level in record.intelligence.skill_levels if level.expectation}


def summary_input(categories):
    return [{'id':f.finding_id,'category':category,'field':f.field,'value':plain_text(f.value),'confidence':f.confidence,'scope':f.scope,'conflict_group':f.conflict_group}
            for index in range(max((len(result.findings) for result in categories.values()),default=0))
            for category,result in categories.items() if index<len(result.findings)
            for f in [result.findings[index]]][:60]


def dedupe_findings(category,findings):
    """Merge repeated identities before comparing presentation wording; the first identity stays stable."""
    ranks={'insufficient_evidence':0,'low':1,'medium':2,'high':3}
    def combine(old,finding):
        pairs=dict(zip(old.source_ids,old.quotes))
        for source,quote in zip(finding.source_ids,finding.quotes):pairs.setdefault(source,quote)
        pairs=dict(list(pairs.items())[:3])
        return old.model_copy(update={'source_ids':list(pairs),'quotes':list(pairs.values()),
            'confidence':min((old.confidence,finding.confidence),key=ranks.get)})
    identities={}
    for finding in findings:
        previous=identities.get(finding.finding_id)
        identities[finding.finding_id]=combine(previous,finding) if previous else finding
    grouped={}
    for finding in identities.values():
        key=(finding.field,' '.join(plain_text(finding.value).casefold().split()),finding.scope,finding.conflict_group,finding.evidence_type)
        grouped[key]=combine(grouped[key],finding) if key in grouped else finding
    return list(grouped.values())[:20]
