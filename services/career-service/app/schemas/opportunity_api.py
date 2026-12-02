"""Owner-scoped public API projection; worker tokens and private context never leave it."""
import re
from datetime import datetime
from pydantic import Field,ConfigDict,computed_field
from app.schemas.opportunity import Model,Category,CategoryResult,Summary,Finding,MAX_RESEARCH_SOURCES
from app.schemas.analysis import DomainId,ResearchSource
from app.schemas.round_titles import RoundKey,ShortTitle
from typing import Literal

class PublicSource(ResearchSource):
    model_config=ConfigDict(extra='forbid',from_attributes=True)
    evidence:str|None=Field(default=None,exclude=True)

class PublicFinding(Finding):
    model_config=ConfigDict(extra='forbid',from_attributes=True)
    quotes:list[str]=Field(default_factory=list,exclude=True)

class PublicCategoryResult(CategoryResult):
    model_config=ConfigDict(extra='forbid',from_attributes=True)
    findings:list[PublicFinding]=Field(default_factory=list,max_length=20)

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

class StoryBeats(Model):
    happens:list[str]=Field(default_factory=list)
    asks:list[str]=Field(default_factory=list)
    prepare:list[str]=Field(default_factory=list)

class StoryRound(StoryBeats):
    number:int=Field(ge=1,le=10)
    title:str
    summary:str|None=None

class InterviewStory(Model):
    rounds:list[StoryRound]=Field(default_factory=list)
    general:StoryBeats=Field(default_factory=StoryBeats)
    experience:list[str]=Field(default_factory=list)

def strongest_first(findings,topics):
    """Exact-scope, better-supported findings first; topic order breaks ties and the saved order is kept otherwise."""
    return sorted(findings,key=lambda finding:(finding.scope!='exact',finding.confidence in WEAK,topics.index(finding.field)))

def beats(findings):
    return {beat:[finding.finding_id for finding in strongest_first([f for f in findings if f.field in topics],topics)]
            for beat,topics in STORY_FIELDS.items()}

def round_summary(findings):
    """Up to two cited key terms from the round's strongest format or stage findings, never new wording."""
    terms=[]
    for finding in strongest_first([f for f in findings if f.field in ('round_format','recruitment_stages')],('round_format','recruitment_stages')):
        for term in KEY_TERM.findall(finding.value):
            term=' '.join(term.split())
            if term and term.casefold() not in {t.casefold() for t in terms}:terms.append(term)
    summary=''
    for term in terms[:SUMMARY_TERMS]:
        joined=f'{summary} · {term}' if summary else term
        if len(joined)>SUMMARY_CHARACTERS:break
        summary=joined
    return summary[:1].upper()+summary[1:] or None

class OpportunityView(Model):
    available:bool
    availability_issues:list[Literal['research_disabled','reasoning_disabled','model_not_configured','search_not_configured']]=Field(default_factory=list,max_length=5)
    job_id:str|None
    career_target_id:DomainId
    status:Literal['pending','running','partial','completed','failed']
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
                summary=round_summary(values),**beats(values)))
        general=[finding for finding in findings if finding.round_number is None]
        experience=[finding.finding_id for finding in strongest_first([f for f in findings if f.field=='candidate_experience'],('candidate_experience',))]
        return InterviewStory(rounds=rounds,general=StoryBeats(**beats(general)),experience=experience)
