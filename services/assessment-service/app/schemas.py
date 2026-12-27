import json
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, create_model, model_validator
from elo_shared.salvage import keep_valid_items
from elo_shared.skill_groups import GROUP_NAMES
from elo_shared.skills import normalize

Text=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=2000)]
class Contract(BaseModel):
    model_config=ConfigDict(extra='forbid')
class Generate(Contract):
    expected_version:int=Field(strict=True,ge=0)
    mutation_id:UUID
    allow_partial:bool=False
class Component(Contract):
    dimension:Literal['capability','proficiency','duration','independence','qualification','eligibility','other']
    status:Literal['supported','uncertain','confirmed_shortfall']
    explanation:Text
    evidence_refs:list[str]=Field(max_length=30)
    limitation_quote:str|None=Field(default=None,max_length=1000)
    support_quote:str|None=Field(default=None,max_length=1000)
class Interpreted(Contract):
    requirement_ref:str
    components:list[Component]=Field(min_length=1,max_length=8)
    recommendation:Text|None=None
    mapping_method:Literal['canonical','semantic','unresolved']
    mapping_reason:Text
    demonstrated_level:float|None=Field(default=None,ge=1,le=10)
    required_level:int|None=Field(default=None,ge=1,le=10)
    score_explanation:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=600)]|None=None
class Batch(Contract):
    outcomes:list[Interpreted]=Field(min_length=1,max_length=8)

def batch_schema(requirements, evidence):
    """Bind the private model response schema to this captured batch's references."""
    evidence_type=Literal[tuple(evidence)] if evidence else str
    component=create_model('EvidenceComponent',__base__=Component,
        evidence_refs=(list[evidence_type],Field(max_length=30 if evidence else 0)))
    outcome=create_model('RequirementOutcome',__base__=Interpreted,
        requirement_ref=(Literal[tuple(r['ref'] for r in requirements)],...),
        components=(list[component],Field(min_length=1,max_length=8)))
    return create_model('EvidenceBatch',__base__=Batch,
        outcomes=(list[outcome],Field(min_length=1,max_length=8)))

Short=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=600)]
Label=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=40)]
Category=Literal[GROUP_NAMES]
Relevance=Literal['high','medium','low','none']
class SkillJudgement(Contract):
    """One model judgement of a profile skill against the goal. Validated before it is saved."""
    skill_key:str
    category:Category
    subcategory:Label|None=None
    relevance:Relevance
    competence_score:float|None=Field(default=None,ge=0,le=10)
    required_score:int|None=Field(default=None,ge=0,le=10)
    explanation:Short
    next_step:str|None=Field(default=None,max_length=300)
    evidence_refs:list[str]=Field(default_factory=list,max_length=20)
    requirement_refs:list[str]=Field(default_factory=list,max_length=10)
    sub_skill_refs:list[str]=Field(default_factory=list,max_length=10)
class _SkillOutput(Contract):
    _salvaged:bool=False

    @classmethod
    def salvage_json(cls,content):
        """Keep schema-valid rows on the client's last attempt. A rejected duplicate still makes its key ambiguous."""
        data=json.loads(content)
        if not isinstance(data,dict) or not isinstance(data.get('skills'),list):
            return None
        unique={}
        for item in data['skills']:
            key=item.get('skill_key') if isinstance(item,dict) else None
            if isinstance(key,str):
                unique[key]=None if key in unique else item
        data['skills']=[item for item in unique.values() if item is not None]
        kept,_=keep_valid_items(cls,json.dumps(data),('skills',))
        if kept is not None:
            kept._salvaged=True
        return kept

    @property
    def salvaged(self):
        return self._salvaged

class SkillBatch(_SkillOutput):
    skills:list[SkillJudgement]=Field(min_length=1,max_length=15)
class SkillLink(Contract):
    """How one already-judged profile skill relates to the goal. Never changes its level."""
    skill_key:str
    relevance:Relevance
    requirement_refs:list[str]=Field(default_factory=list,max_length=10)
    sub_skill_refs:list[str]=Field(default_factory=list,max_length=10)
class SkillRelevanceBatch(_SkillOutput):
    skills:list[SkillLink]=Field(min_length=1,max_length=15)

def _ref_list(refs,limit):
    allowed=Literal[tuple(sorted(refs))] if refs else str
    return list[allowed],Field(default_factory=list,max_length=limit if refs else 0)

def _skill_fields(skills,requirement_refs,sub_skill_refs):
    return {'skill_key':(Literal[tuple(skill['key'] for skill in skills)],...),
            'requirement_refs':_ref_list(requirement_refs,10),'sub_skill_refs':_ref_list(sub_skill_refs,10)}

def skill_batch_schema(skills,requirement_refs,sub_skill_refs):
    evidence={source['ref'] for skill in skills for source in skill['sources']}
    row=create_model('SkillJudgement',__base__=SkillJudgement,evidence_refs=_ref_list(evidence,20),
                     **_skill_fields(skills,requirement_refs,sub_skill_refs))
    return create_model('SkillBatch',__base__=SkillBatch,skills=(list[row],Field(min_length=1,max_length=15)))

def skill_link_schema(skills,requirement_refs,sub_skill_refs):
    row=create_model('SkillLink',__base__=SkillLink,**_skill_fields(skills,requirement_refs,sub_skill_refs))
    return create_model('SkillRelevanceBatch',__base__=SkillRelevanceBatch,skills=(list[row],Field(min_length=1,max_length=15)))

class NextStep(Contract):
    """What reaching the next whole level expects the person to understand."""
    level:int
    message:str
class Practised(Contract):
    """The judged level before the points of completed roadmap tasks, those points, and what the next level expects."""
    assessed_score:float|None=None
    practice_points:float=0
    next_step:NextStep|None=None
class EvaluatedSkill(Practised):
    name:str
    canonical_skill_id:str|None=None
    category:Category
    subcategory:str|None=None
    relevance:Relevance
    competence_score:float|None=None
    required_score:int|None=None
    explanation:str
    evidence_refs:list[str]
    requirement_refs:list[str]
    sub_skill_refs:list[str]=Field(default_factory=list,description='Goal sub-skills this skill is the same skill as, at most one per requirement. Empty on judgements saved before sub-skills.')
class SkillProfile(Contract):
    status:Literal['evaluated','partial','failed','empty']
    rubric_version:str
    skills:list[EvaluatedSkill]

class InputVersions(Contract):
    evidence_hash:str|None=None
    as_of_date:str|None=None
    source_mode:Literal['cv_and_profile','profile_only']='cv_and_profile'
    cv_id:str|None
    cv_version:int|None
    extraction_version:int|None
    effective_version:int|None
    cv_selection_version:int
    declarations_version:int
    profile_version:int
    goal_id:str
    goal_version:int
    goal_selection_version:int
    goal_target_revision:int|None=None
    goal_skill_versions:dict[str,int]|None=None
    goal_condition_hashes:dict[str,str]|None=None
    research_id:str|None
    research_version:int|None
    research_coverage:Literal['available','no_findings','unavailable','stale','partial']
    registry_version:str
class ExpectationExample(Contract):
    name:str
    source_url:str|None=None
class SkillExpectation(Contract):
    depth:str
    examples:list[ExpectationExample]
    research_id:str
    written_at:datetime
class SubSkillEvidence(Contract):
    name:str
    canonical_skill_id:str|None=None
    competence_score:float|None=None
class SubSkillOutcome(Contract):
    """One leaf sub-skill of a goal skill: its share of the skill, its target and the level its matched Skills Profile skills show."""
    item_id:str
    ref:str
    name:str
    canonical_skill_id:str|None=None
    importance:Literal['essential','important','supporting']
    weight:float=Field(ge=0,le=1)
    required_score:int=Field(ge=1,le=10)
    demonstrated_score:float|None=Field(default=None,ge=0,le=10)
    gap_priority:float=Field(ge=0)
    profile_skills:list[SubSkillEvidence]=Field(default_factory=list)
class Outcome(Practised):
    model_config=ConfigDict(extra='allow')
    ref:str
    kind:Literal['job_skill','interview_preparation','constraint']
    expectation:SkillExpectation|None=None
    name:str
    match_status:Literal['supported','partial','uncertain','confirmed_shortfall']
    components:list[Component]
    recommendation:str|None
    mapping_method:Literal['canonical','semantic','unresolved']
    mapping_reason:str
    relevance:Literal['high','medium','low','none']|None=None
    competence_score:float|None=Field(default=None,ge=0,le=10)
    required_score:float|None=Field(default=None,ge=0,le=10)
    score_status:Literal['estimated','not_reviewed','insufficient_evidence']='insufficient_evidence'
    score_confidence:Literal['low','medium','high']|None=None
    score_explanation:str|None=None
    scoring_rubric_version:str|None=None
    demonstrated_score:float|None=Field(default=None,ge=0,le=10)
    profile_skills:list[dict]=Field(default_factory=list)
    importance_points:int|None=Field(default=None,description="A job skill's share of its display group, from Career's tier: core 3, supporting 2, peripheral 1. When the goal snapshot has none, from the goal priority: required 3, preferred 2, otherwise 1.")
    sub_skills:list[SubSkillOutcome]=Field(default_factory=list,description='The goal skill\'s sub-skills; empty when it has none. When at least one is rated, the skill level and target are their importance-weighted averages.')
class UnretrievedSection(Contract):
    title:str=Field(max_length=120)
    items:list[Annotated[str,StringConstraints(max_length=200)]]=Field(max_length=50)
class Result(Contract):
    schema_version:Literal['assessment-v1']
    id:str
    request_hash:str
    created_at:str
    inputs:InputVersions
    input_hash:str
    planning_hash:str|None=None
    source_snapshot:dict
    evidence:dict[str,dict]
    target_type:Literal['specific_job','career_exploration']
    role:str
    job_skill_gaps:list[Outcome]
    interview_prep_gaps:list[Outcome]
    constraints:list[Outcome]
    groups:list[dict]
    priorities:list[str]
    analysis_status:Literal['succeeded','partial']
    research_coverage:Literal['available','no_findings','unavailable','stale','partial']
    skill_profile:SkillProfile|None=None
    unretrieved:list[UnretrievedSection]=Field(default_factory=list,max_length=12,description='What this evaluation left out because it still failed after automatic retries: goal skills not compared and Skills Profile skills not scored.')
class GoalRequirementChange(Contract):
    """A goal requirement added, edited or removed since the saved evaluation, within the same goal target."""
    ref:str
    name:str
    change:Literal['added','edited','removed']
class EvaluationStatus(Contract):
    freshness:Literal['missing','current','outdated','unavailable']
    processing:Literal['idle','evaluating','failed']
    completeness:Literal['complete','partial']|None=None
    evaluated_at:str|None=None
    reasons:list[str]=Field(default_factory=list)
    goal_changes:list[GoalRequirementChange]=Field(default_factory=list)
class SkillLevelView(Contract):
    """One skill's level with practice points, and the level the goal targets for it."""
    name:str
    canonical_skill_id:str|None=None
    level:float|None=None
    assessed_level:float|None=None
    practice_points:float=0
    next_step:NextStep|None=None
    target:float|None=None
class Context(Contract):
    evaluation:EvaluationStatus
    ready:bool
    issues:list[dict]|None=None
    goal:dict|None=None
    cv:dict|None=None
    input_hash:str|None=None
    legacy_input_hash:str|None=None
    planning_hash:str|None=None
    inputs:InputVersions|None=None
    research_coverage:str|None=None
    evidence:dict[str,dict]|None=None
    cv_reviewed:bool|None=None
    research_pending:bool|None=None
    practice_digest:str|None=None
    practice_roadmap_version:int|None=None
    skill_levels:list[SkillLevelView]|None=None
    model_available:bool
class ProgressTask(Contract):
    id:str
    label:str
    status:Literal['pending','running','done','failed']
    detail:str|None=None
    started_at:str|None=None
    finished_at:str|None=None
    subtasks:list['ProgressTask']=Field(default_factory=list)
class EvaluationOperation(Contract):
    id:str
    status:Literal['pending','running','succeeded','failed']
    error:dict|None=None
    retry_after:int|None=None
    tasks:list[ProgressTask]
class EvaluationCommand(Contract):
    version:int
    operation:EvaluationOperation|None
class EvaluationRead(EvaluationCommand):
    retry_request:Generate|None
    result:Result|None
class Current(EvaluationCommand):
    evaluation:EvaluationStatus
    tasks:list[ProgressTask]
    result:Result|None
    stale:bool
    ready:bool
    issues:list[dict]
    updating:bool=Field(description='An accepted evaluation is pending or running.')
    skill_refreshing:bool=Field(default=False,description='An unexpired claim for a skill re-evaluation is active.')
    blocked_by:Literal['sources_unavailable','inputs_missing','cv_review_required','research_pending','model_unavailable','model_quota','retry_required']|None=Field(
        default=None,description='Setup or retry status for a needed evaluation. Null when ready to request, already pending, unnecessary or a skill refresh is active. `retry_required` indicates an input set already attempted without a usable result.')
class ComparisonSnapshot(Contract):
    current:Current|None
    context:Context|None
    saved_at:str|None
class InputsChanged(Contract):
    """Which service saved something the evaluation reads."""
    source:Literal['career','cv','profile']
class InputsChangedAccepted(Contract):
    status:Literal['scheduled']

SkillName=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=120)]
class SkillRatingInput(Contract):
    """The person's own level for a skill elo could not rate. A null score removes it."""
    expected_version:int=Field(strict=True,ge=0)
    name:SkillName
    canonical_skill_id:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=160)]|None=None
    score:int|None=Field(default=None,strict=True,ge=1,le=10)
class SkillRating(Contract):
    key:str
    name:str
    canonical_skill_id:str|None=None
    score:int=Field(ge=1,le=10)
    updated_at:str
class SkillRatings(Contract):
    version:int
    ratings:list[SkillRating]

class SkillReevaluateInput(Contract):
    """Re-judge one skill after the person added evidence for it. Nothing else is re-evaluated."""
    name:SkillName
    canonical_skill_id:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=160)]|None=None
class SkillGroupMember(Contract):
    name:SkillName
    canonical_skill_id:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=160)]|None=None
class SkillGroupReevaluateInput(Contract):
    """Re-judge all the listed sub-skills of one goal skill in a single model call."""
    name:SkillName
    canonical_skill_id:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=160)]|None=None
    sub_skills:list[SkillGroupMember]=Field(min_length=1,max_length=12)
class RequirementsRefresh(Contract):
    """Compare only the goal requirements changed since the saved evaluation, within the same goal target."""
    expected_version:int=Field(strict=True,ge=0)
class RequirementsRefreshed(Contract):
    version:int
    result_id:str
    refreshed:list[GoalRequirementChange]
class SkillReevaluated(Contract):
    version:int
    skill:EvaluatedSkill
class SkillGroupReevaluated(Contract):
    version:int
    level_before:float|None=Field(ge=0,le=10)
    level_after:float|None=Field(ge=0,le=10)
    required_score:float|None=Field(ge=0,le=10)
    sub_skills:list[EvaluatedSkill]

class SkillChatInput(Contract):
    """The person's next message to the Skills Helper about one skill. Earlier turns come from the saved conversation."""
    name:SkillName
    canonical_skill_id:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=160)]|None=None
    message:Text
    target_names:list[SkillName]=Field(default_factory=list,max_length=12)
class SkillChatOutput(Contract):
    reply:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=1200)]
    evidence:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=1500)]|None
class EvidenceTarget(Contract):
    name:SkillName
    mutation_id:UUID
    confirmed:bool=False
class SkillChatReply(Contract):
    evidence_targets:list[EvidenceTarget]=Field(default_factory=list)
    reply:str
    evidence:str|None
    saved:bool=False
class SkillLevelChange(Contract):
    before:float|None
    after:float|None
class SkillChatEntry(Contract):
    """A saved turn. `evidence` is an account or explanation elo offered to save; `level` marks elo's re-judgement of the skill."""
    role:Literal['person','elo']
    text:str
    evidence:str|None=None
    level:SkillLevelChange|None=None
    evidence_targets:list[EvidenceTarget]=Field(default_factory=list)
    created_at:str
class SkillChatHistory(Contract):
    """The newest saved turns of one skill's Skills Helper conversation, oldest first."""
    turns:list[SkillChatEntry]

class PractisedSkill(Contract):
    """The points one skill earned from completed roadmap tasks."""
    name:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=160)]
    canonical_skill_id:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=160)]|None=None
    points:float=Field(strict=True,gt=0,le=1000)
    completed_tasks:int=Field(strict=True,ge=1)
class SkillPracticeInput(Contract):
    """The owner's whole set of practised skills. `expected_digest` is the digest of the set it replaces, null for none."""
    expected_digest:str|None=Field(max_length=64)
    roadmap_version:int|None=Field(default=None,strict=True,ge=0,le=9223372036854775807)
    skills:list[PractisedSkill]=Field(max_length=300)

    @model_validator(mode='after')
    def one_entry_per_skill(self):
        keys=[skill.canonical_skill_id or normalize(skill.name) for skill in self.skills]
        if len(keys)!=len(set(keys)):raise ValueError('Send each skill once.')
        return self
class SkillPracticeSaved(Contract):
    digest:str|None

class DashboardSource(Contract):
    evaluation:EvaluationStatus
    version:int
    workspace_updated_at:str|None=None
    operation:EvaluationOperation|None=None
    result:Result|None=None
    freshness:Literal['current','stale','missing','unavailable','not_ready','conflict']
    ready:bool|None=None
    issues:list[dict]=Field(default_factory=list)
    input_hash:str|None=None
    inputs:InputVersions|None=None

PlanText=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=400)]
PlanKey=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=80,pattern=r'^[a-z0-9][a-z0-9_-]*$')]
class PlanTask(Contract):
    """One specific thing to do, such as named problems or a project feature with its deliverable."""
    id:PlanKey
    title:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=160)]
    detail:PlanText|None=None
    est_minutes:int=Field(strict=True,ge=15,le=600)
class ClosingStep(Contract):
    id:PlanKey
    title:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=160)]
    done_when:PlanText
    diagnostic:bool=False
    level_after:int|None=Field(default=None,strict=True,ge=1,le=10)
    proves_example:str|None=Field(default=None,max_length=200)
    sub_skill:str|None=Field(default=None,max_length=160)
    tasks:list[PlanTask]=Field(min_length=1,max_length=8)
class PlanLevel(Contract):
    level:float|None=Field(default=None,ge=0,le=10)
    summary:PlanText
class ClosingPlan(Contract):
    """How to move from the evaluated baseline to what the goal expects for one gap."""
    ref:str=Field(min_length=1,max_length=200)
    kind:Literal['job_skill','interview_preparation']
    name:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=160)]
    canonical_skill_id:str|None=None
    priority:int=Field(strict=True,ge=1,le=100)
    baseline:PlanLevel
    target:PlanLevel
    steps:list[ClosingStep]=Field(min_length=1,max_length=6)
    input_hash:str
class RoadmapAssessment(Contract):
    """The closing plans for every gap of one Evaluation. Reused while its inputs are unchanged."""
    id:str
    evaluation_id:str
    evaluation_input_hash:str
    input_hash:str
    created_at:str
    status:Literal['complete','partial']
    plans:list[ClosingPlan]
class RoadmapAssessmentRequest(Contract):
    evaluation_id:str=Field(min_length=1,max_length=200)
    evaluation_input_hash:str=Field(min_length=1,max_length=200)
    sample:bool=Field(default=False,description='Answer from development sample data. Refused unless development reset is enabled.')
class RoadmapAssessmentState(Contract):
    status:Literal['missing','running','ready','failed']
    stage:str|None=None
    assessment:RoadmapAssessment|None=None
    error:dict|None=None

class PlanDraft(Contract):
    """One model-written closing plan. Levels, names and refs are filled and checked by the service."""
    ref:str
    baseline_summary:PlanText
    target_summary:PlanText
    steps:list[ClosingStep]=Field(min_length=1,max_length=6)
class PlanBatch(Contract):
    plans:list[PlanDraft]=Field(min_length=1,max_length=4)

def plan_batch_schema(refs):
    """Bind the private model response schema to the refs of one batch of gaps."""
    draft=create_model('ClosingPlanDraft',__base__=PlanDraft,ref=(Literal[tuple(refs)],...))
    return create_model('ClosingPlanBatch',__base__=PlanBatch,plans=(list[draft],Field(min_length=1,max_length=4)))

class RoadmapAssessmentRun(Contract):
    """The saved body of one roadmap assessment operation."""
    evaluation_id:str
    evaluation_input_hash:str
    input_hash:str
    mutation_id:str
    expected_version:int=Field(strict=True,ge=0)
    sample:bool=False
