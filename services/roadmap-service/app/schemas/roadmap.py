"""Contracts for the timed roadmap: confirmed settings, model output and saved plans."""
from datetime import date, datetime
import json
from typing import Annotated, ClassVar, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from pydantic import AnyUrl, ConfigDict, Field, StringConstraints, UrlConstraints, model_serializer, model_validator
from .base import Contract, Mutation, Salvageable, Text
from .notes import NotesDocument
from .tasks import EditableTask, GoalAlignment, Material, ReplanRequest, RevisionReview, SavedTaskSlot, TaskCategory, TaskCuration, TaskFeel, TaskReadiness, TaskSkill, TaskSkillGain, TaskStep, TaskTitle, TaskWarning

Day=date
Clock=Annotated[str,StringConstraints(pattern=r'^([01]\d|2[0-3]):[0-5]\d$')]
Key=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=80)]
Title=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=160)]
Focus=Literal['interview_practice','portfolio_work','hands_on_projects','courses_and_reading','certification','networking']
DEFAULT_INTERVIEW_FOCUS_DAYS=7

class StudyBlock(Contract):
    day:int=Field(strict=True,ge=0,le=6)
    start_time:Clock
    duration_minutes:int=Field(strict=True,ge=15,le=480)
    @model_validator(mode='after')
    def ends_by_midnight(self):
        hours,minutes=self.start_time.split(':')
        if int(hours)*60+int(minutes)+self.duration_minutes>1440:raise ValueError('A study block must end by midnight.')
        return self
class BlackoutRule(Contract):
    """A whole day or a time slot, once or repeating. Weekly uses weekdays; monthly uses start_date's day.

    Ordering problems are reported as runway issues so the planner form can explain them.
    """
    frequency:Literal['once','daily','weekly','monthly']='once'
    start_date:date
    end_date:date|None=None
    interval:int=Field(default=1,strict=True,ge=1,le=52)
    weekdays:list[Annotated[int,Field(strict=True,ge=0,le=6)]]=Field(default_factory=list,max_length=7)
    start_time:Clock|None=None
    end_time:Clock|None=None
class Duration(Contract):
    value:int=Field(strict=True,ge=1,le=52)
    unit:Literal['weeks','months']
    @model_validator(mode='after')
    def within_a_year(self):
        if self.unit=='months' and self.value>12:raise ValueError('Plan at most twelve months at a time.')
        return self
class ReducedPeriod(Contract):
    """A Profile availability period, copied by the service so every capacity calculation sees the same dates."""
    start_date:date
    end_date:date
    weekly_minutes:int=Field(strict=True,ge=0,le=10080)
SHAPE_FIELDS=('start_date','target_date','duration','time_zone','week_start_day','weekly_minutes','learning_focus','learning_notes','learning_topics','interview_date','interview_date_unsure','interview_focus_days')
DISPLAY_FIELDS=('time_format','goal_unit')
class PlannerConfig(Contract):
    """Date problems are reported as runway issues so the settings panel can explain them.

    SHAPE_FIELDS decide what the outline covers. DISPLAY_FIELDS only change how the page reads.
    Every other field is a scheduling rule that applies from the next week that is planned.
    """
    start_date:date|None=None
    target_date:date|None=None
    duration:Duration|None=None
    interview_date:date|None=Field(default=None,description='When the interview is. Not required: when it is empty or interview_date_unsure is true, planning assumes the interview falls on the target date.')
    interview_date_unsure:bool=False
    interview_focus_days:int=Field(default=DEFAULT_INTERVIEW_FOCUS_DAYS,strict=True,ge=0,le=3650,description='Days before the interview to spend mainly on interview preparation, with other work kept light. 0 turns it off. More than the roadmap holds is a runway issue.')
    time_zone:str='Asia/Singapore'
    weekly_minutes:int|None=Field(default=None,strict=True,ge=0,le=10080)
    blocks:list[StudyBlock]=Field(default_factory=list,max_length=28)
    blackouts:list[BlackoutRule]=Field(default_factory=list,max_length=366)
    preferred_session_minutes:int=Field(default=60,strict=True,ge=15,le=480,description='The longest single session. Longer tasks are split.')
    break_minutes_per_hour:int=Field(default=10,strict=True,ge=0,le=30,description='Rest left after a session for each hour studied.')
    min_session_minutes:int=Field(default=25,strict=True,ge=15,le=120,description='The shortest session worth scheduling.')
    lead_minutes:int=Field(default=0,strict=True,ge=0,le=1440,description='Notice needed before a newly planned session can start.')
    week_start_day:int=Field(default=0,strict=True,ge=0,le=6)
    plan_day:int|None=Field(default=None,strict=True,ge=0,le=6,description='Premium reset day: each planning window ends on it and the next one is planned then. Null means the last day of the week. Free windows are seven days and ignore it.')
    rest_days_per_week:int=Field(default=0,strict=True,ge=0,le=6)
    apply_reduced_periods:bool=True
    reduced_periods:list[ReducedPeriod]=Field(default_factory=list,max_length=100,description='Set by the service from Profile; values sent by a client are replaced.')
    unfinished_default:Literal['ask','carry','defer']='ask'
    max_carry_minutes:int|None=Field(default=None,strict=True,ge=0,le=10080,description='Most carried-over work in one week. Null means half the weekly hours.')
    time_format:Literal['24h','12h']='24h'
    goal_unit:Literal['tasks','hours']='tasks'
    learning_focus:list[Focus]=Field(default_factory=list,max_length=6)
    learning_notes:str=Field(default='',max_length=1000)
    learning_topics:list[Title]=Field(default_factory=list,max_length=12)
    @model_validator(mode='before')
    @classmethod
    def without_backup_blocks(cls,data):
        """Backup blocks were retired. A saved backup block stays only if it was switched on, as an ordinary study block."""
        if isinstance(data,dict) and ('use_backup' in data or any(isinstance(b,dict) and 'kind' in b for b in data.get('blocks') or [])):
            data=dict(data);enabled=bool(data.pop('use_backup',False))
            data['blocks']=[{k:v for k,v in b.items() if k!='kind'} if isinstance(b,dict) else b for b in data.get('blocks') or []
                if not isinstance(b,dict) or b.get('kind','preferred')!='backup' or enabled]
        return data
    @model_validator(mode='after')
    def coherent(self):
        try:ZoneInfo(self.time_zone)
        except (ZoneInfoNotFoundError,ValueError):raise ValueError('Choose a time zone from the list.') from None
        if len(set(self.learning_focus))!=len(self.learning_focus):raise ValueError('Choose each learning focus once.')
        if any(period.end_date<period.start_date for period in self.reduced_periods):raise ValueError('A reduced-availability period ends before it starts.')
        return self

class PatchBlock(Contract):
    day:int
    start_time:str
    duration_minutes:int
    kind:str|None=Field(default=None,description='Retired. Accepted so an older reply still applies; a backup block is ignored.')
class PatchBlackout(Contract):
    frequency:str
    start_date:str
    end_date:str|None=None
    interval:int|None=None
    weekdays:list[int]|None=None
    start_time:str|None=None
    end_time:str|None=None
class PatchDuration(Contract):
    value:int
    unit:str
class SettingsPatch(Contract):
    start_date:str|None=None
    target_date:str|None=None
    duration:PatchDuration|None=None
    interview_date:str|None=None
    interview_date_unsure:bool|None=None
    interview_focus_days:int|None=Field(default=None,strict=True,ge=0,le=3650)
    weekly_minutes:int|None=None
    blocks:list[PatchBlock]|None=None
    blackouts:list[PatchBlackout]|None=None
    preferred_session_minutes:int|None=None
    break_minutes_per_hour:int|None=None
    plan_day:int|None=None
    rest_days_per_week:int|None=None
    learning_focus:list[str]|None=None
    learning_topics:list[str]|None=None
    learning_notes:str|None=None
class WeekReplan(Contract):
    """One week of the roadmap the user asked, in chat, to plan again."""
    week_start:date=Field(description='The week_start from roadmap_weeks of the week to replan.')
    dates:list[date]=Field(default_factory=list,max_length=14,description='Dates the user named for the change, if any.')
    instruction:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=500)]

class TaskAction(Contract):
    """One change to a single task or session the user asked for in chat."""
    kind:Literal['add','move','remove','complete','skip']
    session_id:str|None=Field(default=None,min_length=1,max_length=80,description='The id from sessions; required except for add.')
    title:TaskTitle|None=Field(default=None,description='Required for add.')
    description:Text|None=Field(default=None,description='The task details supplied by the user, for add only.')
    completion_criterion:str|None=Field(default=None,max_length=4000,description='For add only.')
    skills:list[Title]=Field(default_factory=list,max_length=8,description='For add only: names copied exactly from goal skills.')
    date:Day|None=Field(default=None,description='Required for add and move.')
    start_time:Clock|None=Field(default=None,description='For add and move; null takes the first free time on that date.')
    duration_minutes:int|None=Field(default=None,strict=True,ge=5,le=480,description='For add only.')

class TaskQuestion(Contract):
    task_id:Key|None=Field(default=None,description='The task_id from sessions, or null if the task is unclear.')

class ChatTurn(Contract):
    task_question:TaskQuestion|None=None
    reply:Text
    settings:SettingsPatch=Field(default_factory=SettingsPatch)
    revision_instruction:str|None=Field(default=None,max_length=2000)
    week_replan:WeekReplan|None=None
    task_actions:list[TaskAction]=Field(default_factory=list,max_length=10)
    task_curation:TaskCuration|None=None

class DraftGap(Contract):
    id:Key
    name:Title
    requirement_ref:str|None=None
    source:Literal['stated','inferred']
    inference_reason:str|None=Field(default=None,max_length=1000)
    status:Literal['confirmed_gap','unknown']
    priority:int=Field(strict=True,ge=1,le=100)
    plan_impact:Literal['material','minor']
    resolution:Literal['diagnostic','confirm_experience']|None=None
    confirmation_question:str|None=Field(default=None,max_length=500)
    rationale:Text
class DraftCheckpoint(Contract):
    """A dated, observable check inside a milestone. The last one completes the milestone.

    A capstone checkpoint also carries a project the user carries out on their own, sized in minutes that count toward the hours of its week.
    """
    key:Key
    title:Title
    date:date
    project:Text|None=Field(default=None,description='The capstone project the user carries out independently: what to build or produce, which skills learned so far it combines, the constraints and how to present it. Null on checkpoints saved before capstones.')
    done_when:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=400)]|None=Field(default=None,description='The observable result that shows the capstone is complete.')
    gap_ids:list[Key]=Field(default_factory=list,max_length=20,description='Every gap the capstone tests: the gaps of its milestone and the earlier milestones it builds on.')
    estimated_minutes:int=Field(default=0,strict=True,ge=0,le=1200,description='Study time the capstone takes, planned as tasks in the week holding its date. 0 on checkpoints saved before capstones.')
class DraftMilestone(Contract):
    key:Key
    title:Title
    gap_ids:list[Key]=Field(default_factory=list,max_length=20)
    prerequisite_keys:list[Key]=Field(default_factory=list,max_length=16)
    estimated_minutes:int=Field(strict=True,ge=0,le=60000)
    projected_start:date
    projected_end:date
    demonstrable_outcome:Text
    checkpoints:list[DraftCheckpoint]=Field(default_factory=list,max_length=8)
class DraftAssignment(Contract):
    key:Key
    milestone_key:Key
    title:Title=Field(description='A short, actionable name for the to-do list, at most 80 characters.')
    gap_id:str|None=Field(default=None,max_length=80)
    gap_ids:list[Key]=Field(default_factory=list,max_length=6,description='Every listed gap this session practises.')
    kind:Literal['study','diagnostic']='study'
    date:date
    start_time:Clock
    duration_minutes:int=Field(strict=True,ge=1,le=480)
    task:Text
    completion_criterion:Text
class DraftBeyond(Contract):
    title:Title
    gap_ids:list[Key]=Field(default_factory=list,max_length=20)
    reason:Text
    estimated_minutes:int=Field(strict=True,ge=0,le=60000)
class DeadlineOutcome(Contract):
    summary:Text
    achievable_by_target:list[Text]=Field(default_factory=list,max_length=20)
    fits_in_runway:bool=Field(default=True,description='Set by elo: false exactly when beyond_deadline lists work. A value sent in a draft is replaced.')
class DraftExclusion(Contract):
    requirement_ref:Key
    reason:Text
    quote:Text
class RoutineRule(Contract):
    id:Key
    revision:int=Field(default=1,strict=True,ge=1)
    milestone_key:Key
    activity:Text
    weekdays:list[Annotated[int,Field(strict=True,ge=0,le=6)]]=Field(min_length=1,max_length=7)
    duration_minutes:int=Field(strict=True,ge=1,le=480)
    topic_progression:list[Text]=Field(default_factory=list,max_length=31)
    difficulty:str=Field(default='',max_length=160)
    start_date:date
    end_date:date
    user_wording:str=Field(default='',max_length=1000)
    @model_validator(mode='after')
    def coherent(self):
        if self.start_date>self.end_date:raise ValueError('Routine end date must not precede its start date.')
        if len(set(self.weekdays))!=len(self.weekdays):raise ValueError('Choose each weekday once.')
        return self

PlanText=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=400)]
StepText=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=300)]
class PlanTask(Contract):
    id:Key
    title:Title
    detail:PlanText|None=None
    est_minutes:int=Field(strict=True,ge=15,le=600)
class ClosingStep(Contract):
    id:Key
    title:Title
    done_when:PlanText
    sub_skill:Title|None=Field(default=None,description='The exact sub-skill name targeted by this step, when specified by Assessment.')
    diagnostic:bool=False
    level_after:int|None=Field(default=None,strict=True,ge=1,le=10)
    proves_example:str|None=Field(default=None,max_length=200)
    tasks:list[PlanTask]=Field(min_length=1,max_length=8)

    @model_serializer(mode='wrap')
    def serialize(self,handler):
        serialized=handler(self)
        if 'sub_skill' not in self.model_fields_set:serialized.pop('sub_skill',None)
        return serialized

class PlanLevel(Contract):
    level:float|None=Field(default=None,ge=0,le=10)
    summary:PlanText
class ClosingPlan(Contract):
    """Assessment's plan for closing one gap, copied into the roadmap when it is generated."""
    ref:str=Field(min_length=1,max_length=200)
    kind:Literal['job_skill','interview_preparation']
    name:Title
    canonical_skill_id:str|None=None
    priority:int=Field(strict=True,ge=1,le=100)
    baseline:PlanLevel
    target:PlanLevel
    steps:list[ClosingStep]=Field(min_length=1,max_length=6)
    input_hash:str
class BriefItem(Contract):
    """One piece of a week's brief: part of a closing-plan step, sized to the week."""
    id:Key
    title:Title
    plan_ref:str=Field(min_length=1,max_length=200)
    step_id:Key
    task_ids:list[Key]=Field(default_factory=list,max_length=8)
    minutes:int=Field(strict=True,ge=0,le=10080)
    done_when:PlanText
    deliverable:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=200)]|None=Field(default=None,
        description="What the user produces with this item's minutes, as a short imperative with its amount, such as 'Solve 12 LeetCode easy array problems'. Absent on outlines saved before deliverables; read it as the title.")
    quantity:int|None=Field(default=None,strict=True,ge=1,le=1000,description='How many of something the deliverable asks for, as stated in its text, when it is countable.')
    @model_validator(mode='before')
    @classmethod
    def without_unit(cls,data):
        """Items saved before units were retired drop their unit."""
        if isinstance(data,dict) and 'unit' in data:data={k:v for k,v in data.items() if k!='unit'}
        return data
class WeekObjective(Contract):
    """What one week of the roadmap is for. A projection until that week's tasks are generated and accepted."""
    week_start:date
    objective:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=400)]
    expected_outcome:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=400)]
    estimated_minutes:int=Field(strict=True,ge=0,le=10080)
    milestone_key:Key
    topic:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=32)]|None=Field(default=None,description="A short syllabus label for the week, such as 'Java + data structures'. Absent on outlines saved before topics.")
    focus:list[Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=100)]]=Field(default_factory=list,max_length=3,description='Up to three short points on what to concentrate on this week. Empty on outlines saved before focus points.')
    gap_ids:list[Key]=Field(default_factory=list,max_length=8)
    items:list[BriefItem]=Field(default_factory=list,max_length=10)
    planner_notes:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=600)]|None=None

class OutlineDraft(Salvageable):
    """What the outline model writes. Gaps come from the closing plans, so the service adds them."""
    salvageable:ClassVar[tuple[str,...]]=('milestones','weeks','routine_rules','beyond_deadline','exclusions')
    summary:Text
    milestones:list[DraftMilestone]=Field(default_factory=list,max_length=16)
    weeks:list[WeekObjective]=Field(default_factory=list,max_length=54)
    routine_rules:list[RoutineRule]=Field(default_factory=list,max_length=20)
    deadline_outcome:DeadlineOutcome
    beyond_deadline:list[DraftBeyond]=Field(default_factory=list,max_length=20)
    exclusions:list[DraftExclusion]=Field(default_factory=list,max_length=20)
    @model_validator(mode='after')
    def derived_deadline_fit(self):
        self.deadline_outcome.fits_in_runway=not self.beyond_deadline
        return self
    @model_validator(mode='after')
    def bounded_payload(self):
        if len(json.dumps(self.model_dump(mode='json'),ensure_ascii=True,separators=(',',':')).encode())>128*1024:
            raise ValueError('The outline is too large; shorten its details before saving.')
        return self
class Outline(OutlineDraft):
    """An outline with its gaps, as saved and edited."""
    gaps:list[DraftGap]=Field(default_factory=list,max_length=40)

class RunwayRequest(Contract):
    config:PlannerConfig
class SaveConfig(Mutation):
    config:PlannerConfig
class GeneratePlan(Mutation):
    allow_partial_assessment:bool=Field(default=False,deprecated=True,description='Ignored. Saved evaluations are reused only when current; kept so saved retry requests stay readable.')
    auto_accept:bool=Field(default=False,description='Ignored. Every generated roadmap is activated immediately; kept so saved retry requests stay readable.')
class ConfirmEvidence(Mutation):
    expected_declarations_version:int=Field(ge=0)
    proposal_hash:str=Field(min_length=64,max_length=64)
class EvidenceProposal(Contract):
    """A completed session's note offered to the user as Skills Profile evidence. Nothing is written until confirmed."""
    id:str
    session_id:str
    name:str
    description:str
    proposal_hash:str
class EvidenceProposals(Contract):
    version:int
    declarations_version:int
    items:list[EvidenceProposal]
class AssignmentStatus(Mutation):
    assignment_id:str=Field(min_length=1,max_length=80)
    status:Literal['scheduled','completed']
    evidence_note:str|None=Field(default=None,max_length=2000)
class CheckpointReached(Mutation):
    milestone_id:str=Field(min_length=1,max_length=80)
    checkpoint_key:Key
    reached:bool
class MilestoneOutcome(Mutation):
    milestone_id:str=Field(min_length=1,max_length=80)
    demonstrated:bool
    note:str|None=Field(default=None,max_length=2000)

class RunwayIssue(Contract):
    code:str
    message:str
class RunwayWeek(Contract):
    week_start:str
    weekly_cap:int
    completed_minutes:int
    preferred_minutes:int
    overflow_minutes:int
    usable_minutes:int
    budget_minutes:int=Field(default=0,description="The user's daily hours on each remaining date of the week, within the week's hours.")
    shortfall_minutes:int=Field(default=0,description='Budgeted study that cannot be placed: blocked-out time, session length and breaks leave no room for it.')
    partial:bool
    reduced:bool=False
class RunwayCalendar(Contract):
    days:int
    weeks:int
    extra_days:int
    label:str
    partial_first_week:bool
class RunwayStudy(Contract):
    preferred_minutes:int
    overflow_minutes:int
    usable_minutes:int
    budget_minutes:int=0
    shortfall_minutes:int=Field(default=0,description='Budgeted study across the runway that cannot be placed.')
class RunwayResolved(Contract):
    today:str
    start_date:str
    target_date:str|None
    interview_date:str|None=Field(default=None,description='The date the planner assumes the interview is on: the chosen interview date, or the target date when it is unsure or empty. Null without a target date.')
    matched_duration:Duration|None
class RunwayWindow(Contract):
    """One free study window on a date: inside study blocks (preferred) or extra time (overflow)."""
    date:str
    start_time:str
    end_time:str
    kind:Literal['preferred','overflow']
    minutes:int
class Runway(Contract):
    windows:list[RunwayWindow]=Field(default_factory=list,max_length=10000)
    can_generate:bool
    issues:list[RunwayIssue]
    notices:list[RunwayIssue]=Field(default_factory=list,description='Explanations that do not block generation, such as study times that hold less than the weekly hours.')
    resolved:RunwayResolved
    calendar:RunwayCalendar|None
    study:RunwayStudy
    weeks:list[RunwayWeek]
    first_planning_week:str|None
class OperationError(Contract):
    detail:str
    code:str
class OperationView(Contract):
    id:str
    status:Literal['pending','running','succeeded','failed']
    stage:str
    error:OperationError|None=None
    retry_after:int|None=None
    kind:Literal['outline_generate','week_generate','message']|None=Field(default=None,description='What the pending or failed operation is doing; absent on a finished one.')
class ProgressTask(Contract):
    id:str
    label:str
    status:Literal['pending','running','done','failed']
    detail:str|None=None
    started_at:str|None=None
    finished_at:str|None=None
    subtasks:list["ProgressTask"]=Field(default_factory=list)
class OperationAccepted(Contract):
    version:int
    operation:OperationView|None
class SavedRecord(Contract):
    model_config=ConfigDict(extra='allow')
class MilestoneOutcomeRecord(SavedRecord):
    demonstrated:bool
    note:str|None=None
    recorded_at:str|None=None
    source:Literal['self_reported']|None=None
class AssignmentChange(SavedRecord):
    model_config=ConfigDict(extra='allow',populate_by_name=True)
    at:str|None=None
    from_status:Literal['scheduled','completed']|None=Field(default=None,alias='from')
    to:Literal['scheduled','completed']|None=None
    evidence_note:str|None=None
class PlanChanges(SavedRecord):
    completed_preserved:int=0
    assignments_added:list[str]=Field(default_factory=list)
    assignments_removed:list[str]=Field(default_factory=list)
    assignments_moved:list[str]=Field(default_factory=list)
    milestones_added:list[str]=Field(default_factory=list)
    milestones_removed:list[str]=Field(default_factory=list)
    milestones_moved:list[str]=Field(default_factory=list)
class PlanGeneration(SavedRecord):
    prompt_version:str|None=None
    attempts:int|None=None
    clamped_milestones:list[str]|None=Field(default=None,description='Milestones whose generated start was before the planning start and was moved up to it.')
class ConfirmationRecord(SavedRecord):
    name:str|None=None
    question:str|None=None
    answer:Literal['have_experience','some_experience','no_experience','not_sure']
    note:str|None=None
    source:Literal['self_reported']|None=None
    recorded_at:str|None=None
class MilestoneProgress(Contract):
    sessions_total:int
    sessions_completed:int
    completed_minutes:int
    tasks_total:int
    tasks_completed:int
    review_needed:bool
class LearningSession(Contract):
    id:str
    date:str
    start_time:str
    duration_minutes:int
    task:str
    completion_criterion:str
class LearningStep(Contract):
    gap_id:str
    name:str
    status:Literal['confirmed_gap','unknown']
    state:Literal['not_scheduled','not_started','in_progress','done']
    priority:int
    rationale:str
    milestones:list[str]
    sessions_total:int
    sessions_completed:int
    sessions_missed:int
    completed_minutes:int
    remaining_minutes:int
    next_session:LearningSession|None
class WeekAllowance(Contract):
    week_tokens:int=Field(description='Available week tokens.')
    premium_acc_access:date|None=Field(description='Exclusive end date of extended Free access.')
    next_token_at:datetime=Field(description='Start of the next Singapore calendar month, in UTC.')
    needs_token:bool=Field(description='Whether the window open for planning needs a token.')
class LearningPlan(Contract):
    has_roadmap:bool
    roadmap_id:str|None
    skills_total:int
    skills_started:int
    skills_done:int
    steps:list[LearningStep]
    week_allowance:WeekAllowance|None=Field(default=None,description="A Free account's roadmap week access. Null for Premium or before any weekly outline.")
class PlanGap(DraftGap):
    pass
class PlanCheckpoint(DraftCheckpoint):
    title:Annotated[str,StringConstraints(strip_whitespace=True,max_length=160)]
    reached_at:str|None=None
class PlanMilestone(DraftMilestone):
    title:Annotated[str,StringConstraints(strip_whitespace=True,max_length=160)]
    demonstrable_outcome:Annotated[str,StringConstraints(strip_whitespace=True,max_length=4000)]
    model_config=ConfigDict(extra='forbid')
    id:str
    outcome:MilestoneOutcomeRecord
    checkpoints:list[PlanCheckpoint]=Field(default_factory=list)
class PlanAssignment(DraftAssignment):
    model_config=ConfigDict(extra='forbid')
    id:str
    title:str|None=Field(default=None,description='The short to-do name; null on sessions saved before names existed.')
    skill_gap_ids:list[str]|None=Field(default=None,description='Exactly one known skill gap, or an empty list when no unambiguous link is available. Null indicates a legacy assignment without a projected link.')
    status:Literal['scheduled','completed']
    completed_at:str|None=None
    evidence_note:str|None=None
    history:list[AssignmentChange]=Field(default_factory=list)
    task_id:str|None=Field(default=None,description='The editable task this session is a slot of; null on sessions saved before tasks existed.')
class SavedDeadlineOutcome(DeadlineOutcome):
    summary:Annotated[str,StringConstraints(strip_whitespace=True,max_length=4000)]


class PlannedRoadmap(Contract):
    model_config=ConfigDict(extra='allow')
    schema_version:Literal['roadmap-v2']
    id:str
    assessment_id:str
    assessment_hash:str
    assessment:dict
    config:PlannerConfig
    config_hash:str
    confirmations_hash:str
    base_active_id:str|None
    pace_baseline_id:str|None=None
    created_at:str
    updated_at:str|None=None
    request_hash:str|None=None
    completed_at_generation:int=0
    first_planning_week:str
    summary:str
    gaps:list[PlanGap]
    closing_plans:list[ClosingPlan]=Field(default_factory=list)
    roadmap_assessment_id:str|None=None
    milestones:list[PlanMilestone]
    assignments:list[PlanAssignment]
    editable_tasks:list[EditableTask]|None=None
    revision_review:list[RevisionReview]=Field(default_factory=list)
    deadline_outcome:SavedDeadlineOutcome
    beyond_deadline:list[DraftBeyond]
    exclusions:list[DraftExclusion]
    changes:PlanChanges|None=None
    generation:PlanGeneration
class PlanReview(Contract):
    next_assignment_id:str|None
    missed_assignment_ids:list[str]
    remaining:Runway
    milestones:dict[str,MilestoneProgress]
class SessionOriginal(Contract):
    title:str
    completion_criterion:str
class SessionPrerequisite(Contract):
    task_id:str
    title:str
    done:bool
    session_id:str|None=Field(description="The prerequisite's first open session, else its first session, else null.")
class SessionRepeat(Contract):
    task_id:str
    title:str
    reason:str
class SessionSkillGain(TaskSkillGain):
    level:float|None=Field(default=None,description='The current skill level, when rated.')
    target:float|None=Field(default=None,description='The level required for the career goal, when available.')
    projected_level:float|None=Field(default=None,description='The level after applying this gain to the current level, or to the bottom of the scale for an unrated skill. Null for completed tasks or when skill levels are unavailable.')

class SessionView(Contract):
    """One to-do row: a scheduled slot, or an anytime day, of a current task."""
    id:str
    task_id:str
    title:str
    instructions:str
    description:Text|None=Field(default=None,description='Detailed task steps and completion guidance; null for older tasks.')
    label:str|None=Field(default=None,description='What the task is for, such as a project or problem set; null for older or user tasks.')
    materials:list[str]=Field(default_factory=list,description='Resource names or linked resources in the form `name — https://…`.')
    category:TaskCategory|None=Field(default=None,description='The kind of work; null for older and user tasks.')
    outcome:str|None=Field(default=None,description='What the user will have produced by the end; null for older tasks.')
    steps:list[TaskStep]|None=Field(default=None,description='Ordered steps with minutes; null for older tasks, whose description holds the steps.')
    check_questions:list[str]=Field(default_factory=list,description='Short self-check questions to answer from memory.')
    prerequisites:list[SessionPrerequisite]=Field(default_factory=list,description='Tasks that must be done first.')
    repeat_of:SessionRepeat|None=Field(default=None,description='The earlier task this one repeats because it was not done properly.')
    completion_criterion:str
    date:str
    start_time:str|None=Field(description='Null when the task can be done at any time that day.')
    duration_minutes:int
    status:Literal['scheduled','completed']
    completed_at:str|None=None
    missed:bool=Field(description='Not done and its day has passed, so it waits in the backlog.')
    origin:Literal['generated','user']
    kind:Literal['study','diagnostic']='study'
    milestone_key:str|None=None
    checkpoint_key:str|None=Field(default=None,description='The capstone checkpoint of its milestone this task is a part of; null for other tasks.')
    skills:list[TaskSkill]=Field(default_factory=list)
    skill_gains:list[SessionSkillGain]=Field(default_factory=list,description='What finishing the whole task adds to each skill, repeated on each of its sessions.')
    edited:bool=Field(default=False,description='The name or completion criterion differs from the generated wording.')
    original:SessionOriginal|None=None
    notes:NotesDocument|None=None
    confidence:int|None=Field(default=None,description='Self-reported, 1 to 10. Never used for skill scores.')
    difficulty:int|None=Field(default=None,description='Self-reported, 1 to 10. Never used for skill scores.')
    feel:TaskFeel|None=Field(default=None,description='Self-reported: too easy, right or too hard. Never used for skill scores.')
    rated_at:str|None=None
    moved_from_backlog:bool=False
    slots:int=1
class DashboardSource(Contract):
    version:int
    active:PlannedRoadmap|None
    active_review:PlanReview|None
    task_readiness:dict[str,TaskReadiness]
class Signal(Contract):
    kind:Literal['settings','evidence','progress']
    message:str
class InputRecord(Contract):
    ref:str
    name:str|None
    kind:str|None
    text:str
class InputSkill(InputRecord):
    attribution:str|None=None
    assistance:str|None=None
    proficiency:str|int|float|None=None
    experience_months:int|float|None=None
    support_uncertain:bool|None=None
class InputExperience(InputRecord):
    start_date:str|None=None
    end_date:str|None=None
    ongoing:bool|None=None
class PlanInputs(Contract):
    """goal and cv belong to the Assessment service's context, so they stay open objects here."""
    goal:dict|None
    cv:dict|None
    skills:list[InputSkill]
    experience:list[InputExperience]
    skill_groups:dict[str,str]
class SavedWeekObjective(WeekObjective):
    objective:Annotated[str,StringConstraints(strip_whitespace=True,max_length=400)]
    expected_outcome:Annotated[str,StringConstraints(strip_whitespace=True,max_length=400)]
    model_config=ConfigDict(extra='allow')
    revised_reason:str|None=None
class OmittedOutlineItem(Contract):
    kind:Literal['gap','milestone','week','routine','exclusion','beyond_deadline','brief_item']
    id:str
    title:str
    reason:str
    requirement_ref:str|None=None
class UnresolvedOutlineCheck(Contract):
    code:str
    message:str
class PartialOutlineReview(Contract):
    """Repairs recorded when both outline attempts fail validation."""
    omitted_items:list[OmittedOutlineItem]
    uncovered_requirements:list[str]=Field(default_factory=list)
    uncovered_requirement_names:list[str]=Field(default_factory=list,description='Names resolved from the outline gaps for display.')
    unresolved:list[UnresolvedOutlineCheck]=Field(default_factory=list,description='Checks the repaired outline still fails. Their codes are not enforced again when it is accepted or edited.')
class SavedOutline(SavedRecord):
    partial_review:PartialOutlineReview|None=None
    id:str
    revision:int
    status:Literal['preview','accepted']
    assessment_id:str
    assessment_hash:str
    assessment:dict
    config:PlannerConfig
    config_hash:str
    confirmations_hash:str
    base_active_id:str|None
    base_progress_hash:str
    created_at:str
    accepted_at:str|None=None
    first_planning_week:str
    summary:str
    gaps:list[DraftGap]
    closing_plans:list[ClosingPlan]=Field(default_factory=list)
    roadmap_assessment_id:str|None=None
    milestones:list[PlanMilestone]
    weeks:list[SavedWeekObjective]=Field(default_factory=list)
    routine_rules:list[RoutineRule]
    deadline_outcome:SavedDeadlineOutcome
    beyond_deadline:list[DraftBeyond]
    exclusions:list[DraftExclusion]
    generation:PlanGeneration
    first_week_error:str|None=Field(default=None,description='Why the first week could not be prepared with this outline. The outline can still be accepted.')
class SavedMonth(SavedRecord):
    """A calendar month accepted before weekly planning. Read-only: its weeks count as planned."""
    id:str
    month:str
    status:Literal['preview','accepted']
    start_date:str
    end_exclusive:str
    task_ids:list[str]|None=None
class WeekTarget(SavedRecord):
    """How much study the planning window should hold and why it differs from the user's daily hours."""
    week_start:str
    weekly_minutes:int
    budget_minutes:int|None=Field(default=None,description="The user's daily hours on every remaining date of this planning window, within each week's hours.")
    target_minutes:int
    shortfall_minutes:int=Field(default=0,description='Budgeted study that does not fit; it is left unscheduled, never overbooked.')
    reasons:list[RunwayIssue]=Field(default_factory=list)
class CarryoverEntry(SavedRecord):
    """One unfinished task and what the preview does with it. Nothing changes until the week is accepted."""
    task_id:str
    title:str
    milestone_key:str|None=None
    status:Literal['not_started','in_progress']
    estimated_minutes:int
    action:Literal['carry','split','defer','drop']
    proposed_action:Literal['carry','split','defer','drop']
    minutes:int|None=None
    reason:str
    adjusted:bool=Field(default=False,description='The service changed the proposal because the work could not be placed or exceeded the carry-over limit.')
    schedule:list[SavedTaskSlot]=Field(default_factory=list)
    previous_schedule:list[SavedTaskSlot]=Field(default_factory=list)
class ObjectiveRevision(SavedWeekObjective):
    reason:str
    previous:SavedWeekObjective|None=None
class WeekFeedback(Contract):
    """Optional, self-reported. It shapes the next week and never changes assessed skills."""
    workload:Literal['too_much','about_right','too_light']|None=None
    difficulty:Literal['too_hard','about_right','too_easy']|None=Field(default=None,description='How hard the recent work felt.')
    note:str=Field(default='',max_length=500,description='What the user wants the next week to focus on, in their words.')
    confidence:Literal['low','ok','high']|None=Field(default=None,exclude_if=lambda value:not value)
    time_available:Literal['busier','same','freer']|None=Field(default=None,exclude_if=lambda value:not value,
        description='The workload the user asks for: less (busier), the same or more (freer) than their weekly hours. Applies to the generated week only and never changes saved settings.')
    adjust_days:list[Annotated[int,Field(strict=True,ge=0,le=6)]]=Field(default_factory=list,max_length=7,exclude_if=lambda value:not value,
        description='Weekdays (Monday 0) that take less time when busier, or more when freer.')
    skip_task_ids:list[Key]=Field(default_factory=list,max_length=200,exclude_if=lambda value:not value,
        description='Unfinished tasks to leave in the backlog. Every other unfinished task is carried into the week.')
    @model_validator(mode='after')
    def unique_days(self):
        if len(set(self.adjust_days))!=len(self.adjust_days):raise ValueError('Choose each weekday once.')
        return self

class SavedWeek(SavedRecord):
    id:str
    week_start:str
    status:Literal['preview','accepted']
    outline_id:str
    outline_revision:int
    start_date:str
    end_exclusive:str
    time_zone:str
    created_at:str
    accepted_at:str|None=None
    summary:str=''
    feedback:WeekFeedback|None=None
    target:WeekTarget|None=None
    tasks:list[EditableTask]|None=None
    unplaced:list[EditableTask]=Field(default_factory=list,description='New tasks left out because a carry-over choice used their time.')
    left_out:list[str]=Field(default_factory=list,max_length=40,description='Titles of drafted tasks left out because they still failed after automatic retries.')
    task_ids:list[str]|None=None
    carryover:list[CarryoverEntry]=Field(default_factory=list)
    objective_changes:list[ObjectiveRevision]=Field(default_factory=list)
    revision:int=1
    replaces_block_id:str|None=None
    replaced_task_ids:list[str]|None=None
    generation:PlanGeneration
class RetryWeek(Mutation):
    week_start:date
    revision:bool=False
    feedback:WeekFeedback|None=None
    replan_request:ReplanRequest|None=Field(default=None,exclude_if=lambda value:not value)
    confirm_token:bool=Field(default=False,exclude_if=lambda value:not value)
    confirmed_start_date:date|None=Field(default=None,exclude_if=lambda value:value is None)
class UnfinishedTask(Contract):
    task_id:str
    title:str
    minutes:int
class WeekPlanning(Contract):
    """Which planning window can be planned now. The next window can be planned at any time; `plan_day` is the day it is planned by default, and `reason` is early before then.

    `week_start` names the window, as the first weekly brief it plans; `start_date` and `end_date` are its first and last dates.
    """
    current_week_start:str
    plan_day:str
    start_date:str|None=None
    end_date:str|None=None
    week_done:bool
    action:Literal['plan_this','plan_next','review']|None
    week_start:str|None
    available:bool
    reason:Literal['week_unplanned','week_done','plan_day','early','waiting','preview_ready','starter_week']|None
    unfinished_count:int=0
    unfinished:list[UnfinishedTask]=Field(default_factory=list,description='Unfinished tasks that planning this window would carry into it.')
    focus:str|None=Field(default=None,description="The outline objective of the window's week; null when the outline has none.")
    notice:str|None=None
class WeekOverview(SavedWeekObjective):
    """One week of the journey: its objective, and whether its tasks exist yet."""
    start_date:str
    end_date:str
    status:Literal['past','planned','open','projected']
    tasks_total:int=0
    tasks_completed:int=0
    planned_minutes:int=0

class FirstWeek(Contract):
    """The week agent's progress on a new roadmap's first week. `failed` after two failed attempts."""
    week_start:str|None
    status:Literal['queued','running','awaiting_confirmation','planned','failed']
    attempts:int=Field(default=0,ge=0)
    outline_id:str
    error:OperationError|None=None

class OverviewMilestone(Contract):
    key:str
    name:str=Field(description='Blank when the milestone is locked.')
    start_date:str
    target_date:str
    outcome:str=Field(description='Blank when the milestone is locked.')
    gap_names:list[str]=Field(description='Blank when the milestone is locked.')
    estimated_minutes:int
    status:Literal['completed','in_progress','upcoming','overdue']
    locked:bool=Field(default=False,description='True when no day of the milestone is in a visible part of the roadmap.')
    tasks_total:int
    tasks_completed:int
class OverviewSubSkill(Contract):
    """One sub-skill of a skill gap and how far the planned study time takes it. Levels are Assessment's 0–10 scale; null when it gave none."""
    name:str
    canonical_skill_id:str|None=Field(default=None,description='The canonical skill identity; null when Assessment gave none.')
    importance:Literal['essential','important','supporting']
    weight:float=Field(ge=0,le=1,description="This sub-skill's share of the skill, 0 to 1.")
    baseline:float|None=Field(description='The level the user shows today.')
    target:float|None=Field(description='The level the job needs.')
    projected:float|None=Field(description='The level expected by the target date; never above the target.')
    coverage:float=Field(ge=0,le=1,description="Share of the plan steps tagged with this sub-skill the study time is expected to cover, 0 to 1. A sub-skill with no steps of its own takes the whole skill's coverage; one already at its target is 1.")
    needed_minutes:int=Field(description='Time still to do in the steps tagged with this sub-skill; 0 when it has none of its own.')
    status:Literal['on_track','at_risk','behind']=Field(description='on_track when its steps are fully covered and the skill has no work beyond the target date, at_risk when coverage is at least 0.6, otherwise behind.')
class OverviewExpectation(Contract):
    """What one skill gap is likely to reach by the target date on the current study time. Levels are Assessment's 0–10 scale; null when it gave none."""
    gap_id:str
    name:str
    priority:int
    baseline:float|None
    projected:float|None=Field(description='Never above the target level.')
    target:float|None
    baseline_summary:str
    target_summary:str
    coverage:float=Field(description='Share of the closing plan the study time is expected to cover, 0 to 1.')
    closes:bool
    kind:Literal['job_skill','interview_preparation']|None=Field(default=None,description='What the closing plan prepares for; null when the roadmap has no closing plan for the skill.')
    status:Literal['on_track','at_risk','behind']=Field(description='on_track when the skill closes by the target date, at_risk when coverage is at least 0.6, otherwise behind.')
    plan_minutes:int=Field(description='All plan time for this skill, finished work included.')
    planned_minutes:int=Field(description='Finished plus allotted minutes for this skill by the target date.')
    needed_minutes:int=Field(description='Plan time still to do for this skill.')
    beyond_minutes:int=Field(description='Plan time the outline puts beyond the target date.')
    importance:Literal['essential','important','supporting']|None=Field(default=None,description='How much the job asks for this skill: essential when required, important when preferred, supporting otherwise. Null for interview preparation or when Assessment gave none.')
    sub_skills:list[OverviewSubSkill]=Field(default_factory=list,description="The skill's sub-skills, largest weight first; empty when Assessment gave none.")
class OverviewTime(Contract):
    budget_minutes_per_week:int
    budget_minutes_per_day:int=Field(description='The weekly budget as the hours a day the settings ask for: a seventh of the week, rounded to the minute.')
    recommended_minutes_per_day:int|None=Field(description='Daily study time that would reach the whole target: the weekly time the remaining plan needs, rounded up to 15 minutes, over the weekdays with study blocks, rounded up to 5 minutes. Null with no shortfall, no study blocks or target, or when it would not raise the current daily time.')
    needed_minutes:int
    available_minutes:int
    blocked_minutes:int=Field(default=0,description="The part of the user's daily hours up to the target date that blocked-out times, session length and breaks leave no room for.")
    shortfall_minutes:int
    extra_minutes_per_week:int|None=Field(description='recommended_minutes_per_week less the current daily time on the same study days; null when there is no recommendation.')
    recommended_minutes_per_week:int|None
    short_gap_names:list[str]
    recommendation:str|None
class OverviewBeyond(Contract):
    title:str
    reason:str
    gap_names:list[str]
    estimated_minutes:int
class OverviewWeek(Contract):
    week_start:str
    topic:str=Field(description="The week's syllabus label: its topic, else its first gap name, else its objective cut to 32 characters. Blank when the week is locked.")
    start_date:str
    end_date:str
    objective:str=Field(description='Blank when the week is locked.')
    expected_outcome:str=Field(description='Blank when the week is locked.')
    minutes:int
    planned:bool=Field(description='False while the week is only an outline objective.')
    status:Literal['past','planned','open','projected']
    milestone_key:str
    milestone_name:str|None=Field(description='Null when the week is locked.')
    gap_names:list[str]=Field(description='Empty when the week is locked.')
    covers:list[str]=Field(default_factory=list,description="Up to six distinct sub-skills or skills the week's brief items work on, in item order. Empty when the week is locked.")
    locked:bool=Field(default=False,description="True when a free account may not see this week's detail; its topic, objective, outcome, covers, gap names and milestone name are blank.")
    tasks_total:int
    tasks_completed:int
class OverviewSyllabusRow(Contract):
    gap_id:str
    name:str
    kind:Literal['job_skill','interview_preparation']|None
    first_week:int=Field(description='Index of the first visible week that works on this gap, or -1 when all its weeks are locked.')
    last_week:int=Field(description='Index of the last visible week that works on this gap, or -1 when all its weeks are locked.')
    status:Literal['on_track','at_risk','behind']
class PlanOverview(Contract):
    """A deterministic summary of the active roadmap, computed from saved data with no model call."""
    target_date:str|None
    interview_date:str|None=Field(description='The date the planner assumes the interview is on: the chosen date, or the target date when unsure or empty.')
    readiness:float=Field(ge=0,le=1,description='Share of the remaining roadmap the current study time covers by the target date; 1 when there is no plan work.')
    summary:str
    achievable_by_target:list[str]
    beyond_deadline:list[OverviewBeyond]
    milestones:list[OverviewMilestone]
    expectations:list[OverviewExpectation]
    time:OverviewTime
    weeks:list[OverviewWeek]
    syllabus:list[OverviewSyllabusRow]

class Tracked(Contract):
    value:float
    previous:float|None=Field(default=None,description='The same figure for the week before; null when that week had no tasks.')
class TrackedCount(Contract):
    value:int
    previous:int|None=Field(default=None,description='The same figure for the week before; null when that week had no tasks.')
class WeekSummaryLastWeek(Contract):
    """How the seven days before the week went, against the seven before those."""
    tasks_completed_rate:Tracked=Field(description='Completed tasks as a share of the tasks planned in the week, 0 to 1.')
    minutes_completed:TrackedCount
    skill_points:Tracked=Field(description='Points of the skill gains of the tasks completed in the week.')
    rescheduled_rate:Tracked=Field(description='Tasks moved out of the week without being completed, as a share of the tasks planned in it, 0 to 1.')
class WeekSummarySubSkill(Contract):
    name:str
    canonical_skill_id:str|None=None
    level:float|None=None
    gain:float=Field(description='Points this week\'s tasks add to the sub-skill if all are finished.')
    target:float|None=None
class WeekSummarySkill(Contract):
    name:str
    canonical_skill_id:str|None=None
    gap_id:str|None=None
    level:float|None=None
    gain:float=Field(description='Points this week\'s tasks add to the skill if all are finished, with sub-skill gains rolled up by weight.')
    target:float|None=None
    sub_skills:list[WeekSummarySubSkill]=Field(default_factory=list)
class WeekSummaryPriority(Contract):
    name:str
    kind:Literal['job_skill','interview_preparation']|None=None
    priority:int
    new_minutes:int
    carried_minutes:int
class WeekSummaryTask(Contract):
    task_id:str
    title:str
class WeekSummaryCarried(Contract):
    minutes:int
    tasks:list[WeekSummaryTask]=Field(description='Tasks carried or split into this week, prerequisites before the tasks that need them.')
class WeekSummaryCategory(Contract):
    category:Literal['practice','learn','review','project','interview_prep','other']
    tasks:int
class WeekSummaryAdded(Contract):
    tasks:int
    minutes:int
    categories:list[WeekSummaryCategory]
class WeekSummaryDay(Contract):
    date:str
    new_minutes:int
    carried_minutes:int
class WeekSummaryTrackers(Contract):
    longest_session_minutes:TrackedCount
    days_over_limit:TrackedCount=Field(description='Days whose scheduled minutes exceed the daily limit.')
    new_tasks:TrackedCount=Field(description='Tasks scheduled in the week that were not carried into it.')
class WeekSummaryHistory(Contract):
    week_start:str
    tasks:int
    completed:float
    rescheduled:float
    not_done:float
    to_do:float
    current:bool
class WeekSummary(Contract):
    """The latest accepted week, computed from saved tasks on every read; nothing is stored."""
    block_id:str
    week_start:str
    start_date:str
    end_date:str=Field(description='Inclusive.')
    focus:str=Field(description='The first sentence of the weekly brief\'s expected outcome.')
    skills:list[str]
    planned_minutes:int
    budget_minutes:int|None=None
    tasks_total:int
    study_days:int
    rest_days:int
    last_week:WeekSummaryLastWeek|None=Field(default=None,description='Null when the week before had no tasks.')
    skills_projection:list[WeekSummarySkill]
    priorities:list[WeekSummaryPriority]
    carried:WeekSummaryCarried
    added:WeekSummaryAdded
    daily_limit_minutes:int|None=None
    days:list[WeekSummaryDay]
    trackers:WeekSummaryTrackers
    history:list[WeekSummaryHistory]=Field(description='Up to eight recent weeks that had planned tasks, oldest first, ending with this week. Shares sum to 1.')

class PlannerView(Contract):
    goal_alignment:GoalAlignment
    outdated:Literal['goal','cv','skills']|None=Field(default=None,description="Why the roadmap needs regenerating: a new career goal ('goal'), a different CV ('cv') or a skill added to the Skills Profile since it was generated ('skills'). Skill ratings, edits and removals never set it.")
    refreshable_sessions:int=0
    config:PlannerConfig
    config_saved:bool
    runway:Runway
    inputs:PlanInputs
    active:PlannedRoadmap|None
    active_review:PlanReview|None
    task_warnings:list[TaskWarning]=Field(default_factory=list)
    calendar_unplaced:list[str]=Field(default_factory=list,description='Visible tasks awaiting a free study block after a calendar conflict.')
    active_sessions:list[SessionView]=Field(default_factory=list)
    preview_sessions:list[SessionView]=Field(default_factory=list,description='The week preview as to-do rows: new tasks and carried work at their proposed times.')
    outline_candidate:SavedOutline|None=None
    outline_active:SavedOutline|None=None
    week_candidate:SavedWeek|None=None
    week_blocks:list[SavedWeek]=Field(default_factory=list)
    month_blocks:list[SavedMonth]=Field(default_factory=list)
    weeks:list[WeekOverview]=Field(default_factory=list)
    week_planning:WeekPlanning|None=None
    first_week:FirstWeek|None=None
    retry_outline:GeneratePlan|None=None
    retry_week:RetryWeek|None=None
    confirmations:dict[str,ConfirmationRecord]
    signals:list[Signal]
    week_allowance:WeekAllowance|None=Field(default=None,description="A Free account's roadmap week access. Null for Premium or before any weekly outline.")
    week_tokens:int=Field(default=0,description='Available week tokens.')
    outline_generated:bool=Field(default=False,description='Whether this workspace has ever generated a roadmap outline, including discarded or replaced ones.')
    overview:PlanOverview|None=Field(default=None,description='Milestones, realistic skill outcomes, time needed and the week-by-week outline of the active roadmap; null before one exists.')
    week_summary:WeekSummary|None=Field(default=None,description='The latest accepted week; null before one is accepted.')

class SessionSplit(Contract):
    minutes:int=Field(strict=True,ge=5,le=475,description='Minutes to keep in the original session.')
    date:Day
    start_time:Clock

class SessionChanges(Contract):
    """Only the fields sent are changed. A null start_time makes the task anytime on its day."""
    title:TaskTitle|None=None
    completion_criterion:Text|None=None
    skills:list[Title]|None=Field(default=None,max_length=8)
    date:Day|None=None
    start_time:Clock|None=None
    duration_minutes:int|None=Field(default=None,strict=True,ge=5,le=480)
    notes:NotesDocument|None=None
    confidence:int|None=Field(default=None,strict=True,ge=1,le=10)
    difficulty:int|None=Field(default=None,strict=True,ge=1,le=10)
    feel:TaskFeel|None=None
    restore_original:bool|None=None
    split:SessionSplit|None=None
class SaveSession(Mutation):
    session_id:str=Field(min_length=1,max_length=80)
    changes:SessionChanges
    allow_overlap:bool=False
class SessionMaterial(Contract):
    name:Material
    url:Annotated[AnyUrl,UrlConstraints(max_length=2083,allowed_schemes=['https'],host_required=True)]|None=Field(
        default=None,description='Optional HTTPS URL.')
class NewSession(Contract):
    title:TaskTitle
    completion_criterion:str=Field(default='',max_length=4000)
    skills:list[Title]=Field(default_factory=list,max_length=8)
    date:date
    start_time:Clock|None=None
    duration_minutes:int=Field(strict=True,ge=5,le=480)
    notes:NotesDocument|None=None
    steps:list[StepText]=Field(default_factory=list,max_length=12,description='Steps to follow, in order. Saved as the task description.')
    materials:list[SessionMaterial]=Field(default_factory=list,max_length=8,description='Named resources with optional HTTPS links.')
class AddSession(Mutation):
    session:NewSession
    allow_overlap:bool=False
class SessionMove(Contract):
    session_id:str=Field(min_length=1,max_length=80)
    date:date
    start_time:Clock
class MoveSessions(Mutation):
    moves:list[SessionMove]=Field(min_length=1,max_length=50)
class SkipSession(Mutation):
    session_id:str=Field(min_length=1,max_length=80)
class FreeTimesRequest(Contract):
    split:bool=Field(default=False,strict=True,description='Keep the first part reserved when finding a time for the remainder.')
    duration_minutes:int=Field(strict=True,ge=5,le=480)
    session_id:str|None=Field(default=None,max_length=80)
class FreeDay(Contract):
    date:str
    rest_day:bool
    kind:Literal['study','after_block','rest_day','none']
    starts:list[str]
class FreeTimes(Contract):
    version:int
    today:str
    days:list[FreeDay]
class BacklogPlanRequest(Contract):
    session_ids:list[Annotated[str,StringConstraints(min_length=1,max_length=80)]]|None=Field(default=None,max_length=50)
class BacklogProposal(Contract):
    session_id:str
    title:str
    duration_minutes:int
    date:str|None
    start_time:str|None
class BacklogPlan(Contract):
    version:int
    moves:list[BacklogProposal]
