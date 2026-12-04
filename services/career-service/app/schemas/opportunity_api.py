"""Owner-scoped public API projection; worker tokens and private context never leave it."""
import re
from datetime import datetime
from pydantic import Field,ConfigDict,computed_field
from app.schemas.opportunity import Model,Category,CategoryResult,Summary,Finding,MAX_CATEGORY_FINDINGS,MAX_RESEARCH_SOURCES,plain_text
from app.schemas.analysis import DomainId,ResearchSource
from app.schemas.round_titles import RoundKey,ShortTitle
from typing import Literal

class PublicSource(ResearchSource):
    model_config=ConfigDict(extra='forbid',from_attributes=True)
    evidence:str|None=Field(default=None,exclude=True)

class PublicFinding(Finding):
    model_config=ConfigDict(extra='forbid',from_attributes=True)
    quotes:list[str]=Field(default_factory=list,exclude=True)
    found_via:Literal['research','pip']='research'

class PublicCategoryResult(CategoryResult):
    model_config=ConfigDict(extra='forbid',from_attributes=True)
    findings:list[PublicFinding]=Field(default_factory=list,max_length=MAX_CATEGORY_FINDINGS)

class EvidenceView(Model):
    finding_id:str
    quotes:list[str]
    sources:list[ResearchSource]

class ResearchProgress(Model):
    status:str
    finished:bool
    categories:dict[Category,dict[str,str|None]]
    result_version:datetime|None
    research_id:DomainId|None=None
    retry_after:int|None=None

class QuestionResearchView(Model):
    research_id:DomainId
    research_version:int
    focus:str
    findings:list[PublicFinding]=Field(default_factory=list,max_length=12)
    sources:list[PublicSource]=Field(default_factory=list,max_length=12)
    updated_at:datetime

STORY_FIELDS={
    'happens':('round_format','recruitment_stages','difficulty','application_timeline'),
    'asks':('interview_questions',),
    'prepare':('preparation_topics',),
}
WEAK=('low','insufficient_evidence')
KEY_TERM=re.compile(r'\*\*([^*\n]+)\*\*')
SUMMARY_TERMS=2
SUMMARY_CHARACTERS=60
OVERVIEW_FIELDS=('recruitment_stages','application_timeline','difficulty','round_format')
OVERVIEW_TERMS=3
OVERVIEW_CHARACTERS=90
MODES={'online':'Online','virtual':'Video','video':'Video','phone':'Phone','telephone':'Phone','on-site':'On-site','onsite':'On-site','in-person':'In person','take-home':'Take-home'}
MODE=re.compile(r'\b(?:online|virtual|video|phone|telephone|on-?site|in[- ]person|take[- ]home)\b',re.I)
DURATION=re.compile(r'\b\d{1,3}(?:\s*(?:-|–|to)\s*\d{1,3})?\s*(?:minutes?|mins?|hours?|hrs?)\b',re.I)

class StoryBeats(Model):
    happens:list[str]=Field(default_factory=list)
    asks:list[str]=Field(default_factory=list)
    prepare:list[str]=Field(default_factory=list)

class StoryRound(StoryBeats):
    number:int=Field(ge=1,le=10)
    title:str
    summary:str|None=None
    tags:list[str]=Field(default_factory=list,max_length=2)
    duration:str|None=None
    wait:list[str]=Field(default_factory=list)

class InterviewStory(Model):
    overview:str|None=None
    overview_ids:list[str]=Field(default_factory=list)
    rounds:list[StoryRound]=Field(default_factory=list)
    general:StoryBeats=Field(default_factory=StoryBeats)
    experience:list[str]=Field(default_factory=list)

def strongest_first(findings,topics):
    """Exact-scope, better-supported findings first; topic order breaks ties and the saved order is kept otherwise."""
    return sorted(findings,key=lambda finding:(finding.scope!='exact',finding.confidence in WEAK,topics.index(finding.field)))

def beats(findings):
    return {beat:[finding.finding_id for finding in strongest_first([f for f in findings if f.field in topics],topics)]
            for beat,topics in STORY_FIELDS.items()}

def key_terms(findings,fields,limit,characters):
    """Distinct cited key terms from the strongest findings of the given fields, joined within the display limit; never new wording."""
    terms=[]
    for finding in strongest_first([f for f in findings if f.field in fields],fields):
        for term in KEY_TERM.findall(finding.value):
            term=' '.join(term.split())
            if term and term.casefold() not in {t.casefold() for t in terms}:terms.append(term)
    summary=''
    for term in terms[:limit]:
        joined=f'{summary} · {term}' if summary else term
        if len(joined)>characters:break
        summary=joined
    return summary[:1].upper()+summary[1:] or None

def round_summary(findings):
    return key_terms(findings,('round_format','recruitment_stages'),SUMMARY_TERMS,SUMMARY_CHARACTERS)

def round_text(findings):
    return ' '.join(plain_text(f.value) for f in strongest_first([f for f in findings if f.field in ('round_format','recruitment_stages')],('round_format','recruitment_stages')))

def round_duration(findings):
    """The first stated length in a round's format and stage findings, copied as written."""
    duration=DURATION.search(round_text(findings))
    return ' '.join(duration[0].split()) if duration else None

def round_tags(findings):
    """How and how long a round runs, copied from its format and stage findings: at most one mode and one duration."""
    tags=[]
    mode=MODE.search(round_text(findings))
    if mode:tags.append(MODES[mode[0].casefold().replace(' ','-')])
    duration=round_duration(findings)
    if duration:tags.append(duration)
    return tags

def round_wait(findings):
    return [f.finding_id for f in strongest_first([f for f in findings if f.field=='round_gap'],('round_gap',))]

def interview_overview(findings):
    general=[f for f in findings if f.round_number is None]
    text=key_terms(general,OVERVIEW_FIELDS,OVERVIEW_TERMS,OVERVIEW_CHARACTERS)
    if not text:return None,[]
    shown={t.casefold() for t in text.split(' · ')}
    cited=[f.finding_id for f in strongest_first([f for f in general if f.field in OVERVIEW_FIELDS],OVERVIEW_FIELDS)
           if any(' '.join(t.split()).casefold() in shown for t in KEY_TERM.findall(f.value))]
    return text,cited

class OpportunityView(Model):
    available:bool
    availability_issues:list[Literal['research_disabled','reasoning_disabled','model_not_configured','search_not_configured']]=Field(default_factory=list,max_length=5)
    job_id:str|None
    career_target_id:DomainId
    status:Literal['pending','running','partial','completed','failed']
    employment_type:Literal['internship','full_time','part_time','contract','unknown']='unknown'
    finished:bool=False
    historical:bool=False
    question_research:list[QuestionResearchView]=Field(default_factory=list,max_length=9)
    research_id:DomainId|None=None
    research_version:int|None=None
    categories:dict[Category,PublicCategoryResult]=Field(default_factory=dict,max_length=5)
    sources:list[PublicSource]=Field(default_factory=list,max_length=MAX_RESEARCH_SOURCES)
    round_titles:dict[RoundKey,ShortTitle]=Field(default_factory=dict,max_length=10)
    summary:Summary=Field(default_factory=Summary)
    metrics:dict[str,dict[str,int]]=Field(default_factory=dict)
    error_code:str|None=None
    updated_at:datetime|None=None
    retry_after:int|None=Field(default=None,ge=0,le=3600)

    @computed_field
    @property
    def interview_story(self)->InterviewStory:
        interview=self.categories.get('interview_intelligence')
        findings=interview.findings if interview else []
        rounds=[]
        for number in sorted({finding.round_number for finding in findings if finding.round_number is not None}):
            values=[finding for finding in findings if finding.round_number==number]
            rounds.append(StoryRound(number=number,title=self.round_titles.get(str(number)) or f'Round {number}',
                summary=round_summary(values),tags=round_tags(values),duration=round_duration(values),wait=round_wait(values),**beats(values)))
        general=[finding for finding in findings if finding.round_number is None]
        experience=[finding.finding_id for finding in strongest_first([f for f in findings if f.field=='candidate_experience'],('candidate_experience',))]
        overview,overview_ids=interview_overview(findings)
        return InterviewStory(overview=overview,overview_ids=overview_ids,rounds=rounds,general=StoryBeats(**beats(general)),experience=experience)
