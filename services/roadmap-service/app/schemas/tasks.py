"""Editable roadmap tasks; generated sessions remain available as a compatibility view."""
from datetime import date
from typing import Annotated, Literal
from pydantic import AfterValidator, ConfigDict, Field, StringConstraints, model_serializer, model_validator
from .base import Contract, Mutation, Text
from .notes import NotesDocument
Clock=Annotated[str,StringConstraints(pattern=r'^([01]\d|2[0-3]):[0-5]\d$')]
Key=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=80)]
Title=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=160)]
Material=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=200)]

class TaskCuration(Contract):
    request:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=1000)]
    dates:list[date]=Field(default_factory=list,max_length=14)

def validate_task_title(value: str) -> str:
    """Enforce the word limit on new or changed titles, not historical reads."""
    if len(value.split()) > 11:
        raise ValueError('Task titles can be at most 11 words.')
    return value

TaskTitle=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=160),
    AfterValidator(validate_task_title),Field(description='One to 11 whitespace-separated words, up to 160 characters.')]

class TaskSlot(Contract):
    date:date
    start_time:Clock
    duration_minutes:int=Field(strict=True,ge=1,le=480)
    @model_validator(mode='after')
    def end_on_same_day(self):
        hour,minute=map(int,self.start_time.split(':'))
        if hour*60+minute+self.duration_minutes>1440:raise ValueError('A scheduled segment must end by midnight.')
        return self

class SavedTaskSlot(TaskSlot):
    """A saved schedule slot. id is set by the service once a session must keep its identity when the schedule is reordered."""
    id:str|None=Field(default=None,max_length=80)

    @model_serializer(mode='wrap')
    def without_unset_id(self, handler):
        serialized=handler(self)
        if serialized.get('id') is None:serialized.pop('id',None)
        return serialized

class TaskSkill(Contract):
    """A skill a task works on. Identity is canonical_skill_id; gap_id links a skill gap of this plan."""
    name:Title
    canonical_skill_id:str|None=None
    gap_id:str|None=None
class TaskSkillGain(TaskSkill):
    """The points a completed task adds to a skill or sub-skill on the 1-10 scale. A sub-skill's gap_id links its parent gap."""
    points:float=Field(ge=0,le=1)
class TaskOriginal(Contract):
    """The generated wording kept when the user rewrites a task, so it can be restored."""
    title:str
    completion_outcome:str
TaskCategory=Literal['practice','learn','review','project','interview_prep']
TaskFeel=Literal['too_easy','right','too_hard']
CheckQuestion=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=240)]
class TaskStep(Contract):
    """One ordered step of a task. minutes is null when the step was parsed from older free text."""
    text:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=600)]
    minutes:int|None=Field(default=None,strict=True,ge=1,le=1200)
class SelfRating(Contract):
    """Self-reported after a session. Never an input to skill scores."""
    confidence:int|None=Field(default=None,ge=1,le=10)
    difficulty:int|None=Field(default=None,ge=1,le=10)
    feel:TaskFeel|None=Field(default=None,description='How the task felt: too easy, right or too hard.')
    recorded_at:str|None=None

class TaskDefinition(Contract):
    title:TaskTitle
    instructions:Text
    description:Text|None=Field(default=None,description='Detailed numbered steps, practical guidance and how to check the result; null for older tasks.')
    completion_outcome:Text
    estimated_minutes:int=Field(strict=True,ge=1,le=60000)
    requirement_refs:list[Key]=Field(default_factory=list,max_length=30)
    prerequisites:list[Key]=Field(default_factory=list,max_length=30)
    milestone_key:Key|None=None
    schedule:list[TaskSlot]=Field(default_factory=list,max_length=100)

class TaskChanges(Contract):
    title:TaskTitle|None=None
    instructions:Text|None=None
    description:Text|None=None
    completion_outcome:Text|None=None
    estimated_minutes:int|None=Field(default=None,strict=True,ge=1,le=60000)
    requirement_refs:list[Key]|None=Field(default=None,max_length=30)
    prerequisites:list[Key]|None=Field(default=None,max_length=30)
    milestone_key:Key|None=None
    schedule:list[TaskSlot]|None=Field(default=None,max_length=100)

class AddTask(Mutation):
    task:TaskDefinition
class EditTask(Mutation):
    task_id:Key
    changes:TaskChanges
class RemoveTask(Mutation):
    task_id:Key
    reason:str|None=Field(default=None,max_length=2000)
ReplanReason=Literal['too_long','too_hard','no_time','missing_prerequisite','other']
class ReplanRequest(Contract):
    """Why the user asked for one task to be reshaped when its week is planned again."""
    task_id:Key
    reasons:list[ReplanReason]=Field(default_factory=list,max_length=5)
    note:str|None=Field(default=None,max_length=500)
    @model_validator(mode='after')
    def has_reason(self):
        if len(set(self.reasons))!=len(self.reasons):raise ValueError('Each reason can be chosen once.')
        if not self.reasons and not (self.note or '').strip():raise ValueError('Choose a reason or write a note.')
        return self
class ReplanTask(Mutation):
    task_id:Key
    session_id:Key|None=Field(default=None,description='The session the request came from; the week of this session is planned again.')
    reasons:list[ReplanReason]=Field(default_factory=list,max_length=5)
    note:str|None=Field(default=None,max_length=500)
    @model_validator(mode='after')
    def has_reason(self):
        ReplanRequest(task_id=self.task_id,reasons=self.reasons,note=self.note)
        return self
class SaveTaskNotes(Mutation):
    task_id:Key
    notes:NotesDocument
class ChangeTaskStatus(Mutation):
    task_id:Key
    status:Literal['not_started','in_progress','completed']
    evidence_note:str|None=Field(default=None,max_length=2000)
    session_id:Key|None=Field(default=None,description='Limits the change to one session of a task with several sessions. The task completes once all its sessions are done.')

class SavedTaskObject(Contract):
    """A typed view over saved data, retaining older and future extra fields."""
    model_config=ConfigDict(extra='allow',populate_by_name=True)

    @model_serializer(mode='wrap')
    def present_fields_only(self, handler):
        # Serialize sparse histories without added nulls/defaults.
        serialized=handler(self)
        present=set(self.model_fields_set)
        for name in self.model_fields_set:
            field=type(self).model_fields.get(name)
            if field and field.alias:present.add(field.alias)
        return {key:value for key,value in serialized.items() if key in present}

class TaskPrevious(SavedTaskObject):
    title:str|None=None
    instructions:str|None=None
    description:str|None=None
    completion_outcome:str|None=None
    estimated_minutes:int|None=None
    requirement_refs:list[str]|None=None
    prerequisites:list[str]|None=None
    milestone_key:str|None=None
    schedule:list[SavedTaskSlot]|None=None
    skills:list[TaskSkill]|None=None
    anytime_date:str|None=None

class TaskHistory(SavedTaskObject):
    at:str|None=None
    from_status:str|None=Field(default=None,alias='from')
    to:str|None=None
    event:str|None=None
    fields:list[str]|None=None
    previous:TaskPrevious|None=None
    reason:str|None=None
    evidence_note:str|None=None
    new_evidence_note:str|None=None
    completion_definition:str|None=None
    estimated_minutes_at_completion:int|None=None

class TaskRemoval(SavedTaskObject):
    at:str|None=None
    reason:str|None=None

class SourceAssignment(SavedTaskObject):
    id:str|None=None
    key:str|None=None
    milestone_key:str|None=None
    gap_id:str|None=None
    kind:str|None=None
    date:str|None=None
    start_time:str|None=None
    duration_minutes:int|None=None
    task:str|None=None
    completion_criterion:str|None=None
    title:str|None=None
    gap_ids:list[str]|None=None
    status:str|None=None
    completed_at:str|None=None
    evidence_note:str|None=None
    history:list[TaskHistory]|None=None

class EditableTask(Contract):
    id:Key
    title:str
    instructions:Text
    description:Text|None=Field(default=None,description='Detailed numbered steps, practical guidance and how to check the result; null for older tasks.')
    completion_outcome:Text
    estimated_minutes:int=Field(strict=True,ge=1,le=60000)
    requirement_refs:list[str]=Field(default_factory=list)
    requirement_source_hash:str|None=None
    requirement_source_id:str|None=None
    goal_skill_version:int|None=None
    prerequisites:list[str]=Field(default_factory=list)
    milestone_key:str|None=None
    schedule:list[SavedTaskSlot]=Field(default_factory=list)
    status:Literal['not_started','in_progress','completed']
    completed_at:str|None=None
    completed_sessions:list[str]=Field(default_factory=list,description='Ids of the finished sessions of a task with several sessions that is not yet complete.')
    evidence_note:str|None=None
    notes:NotesDocument|None=None
    notes_updated_at:str|None=None
    history:list[TaskHistory]=Field(default_factory=list)
    removed:bool=False
    definition_review_required:bool=False
    removal:TaskRemoval|None=None
    generated_key:str|None=None
    routine_rule_id:str|None=None
    origin:Literal['generated','user']
    overrides:list[str]=Field(default_factory=list)
    source_assignment:SourceAssignment|None=None
    skills:list[TaskSkill]|None=Field(default=None,description='Chosen skills; null derives them from the task\'s requirement links.')
    skill_gains:list[TaskSkillGain]|None=Field(default=None,description='The planned points of each skill this task improves; null uses a default from its length.')
    anytime_date:date|None=Field(default=None,description='The day of a task without a set time; its schedule is then empty.')
    original:TaskOriginal|None=None
    self_rating:SelfRating|None=None
    backlog_moved_at:str|None=None
    week_start:str|None=Field(default=None,description='The planned week this generated task was written for.')
    brief_item_id:str|None=Field(default=None,description='The weekly brief item this generated task carries out.')
    checkpoint_key:str|None=Field(default=None,description='The capstone checkpoint of its milestone this generated task is a part of.')
    plan_ref:str|None=Field(default=None,description='The closing plan this task works on.')
    step_id:str|None=Field(default=None,description='The closing-plan step this task works on.')
    deferred_week:str|None=Field(default=None,description='Set when a week review left this unfinished task in the backlog; it is offered again next week.')
    label:str|None=Field(default=None,description='What the task is for: the project, problem set or topic it belongs to. Steps of one project share a label.')
    materials:list[str]=Field(default_factory=list,description='Named resources to use, such as a LeetCode problem number and title or a documentation section.')
    category:TaskCategory|None=Field(default=None,description='The kind of work; null for older and user tasks.')
    outcome:str|None=Field(default=None,description='One sentence on what the user will have produced by the end; null for older tasks.')
    steps:list[TaskStep]|None=Field(default=None,description='Ordered steps with minutes; null for older tasks, whose description holds the steps.')
    check_questions:list[str]=Field(default_factory=list,description='Short questions to answer from memory after the task.')
    repeat_of:str|None=Field(default=None,description='The earlier task this one repeats because it was not done properly.')
    repeat_reason:str|None=Field(default=None,description='Why the earlier task is repeated.')

class ReadinessReason(Contract):
    code:str
    message:str
class TaskReadiness(Contract):
    actionable:bool
    reasons:list[ReadinessReason]
class TaskView(EditableTask):
    readiness:TaskReadiness
    unscheduled_minutes:int
    stale_requirement_refs:list[str]
class TaskWarning(Contract):
    code:str
    message:str
    task_ids:list[str]
class ChangedGoalSkill(Contract):
    ref:str
    name:str
    change:Literal['added','edited','removed']
class GoalAlignment(Contract):
    status:Literal['unknown','aligned','refined','misaligned']
    changes:list[ChangedGoalSkill]
class TaskList(Contract):
    goal_alignment:GoalAlignment
    version:int
    plan_id:str
    stale:bool
    source_unavailable:bool
    freshness:Literal['current','stale','not_ready','unavailable']
    tasks:list[TaskView]
    warnings:list[TaskWarning]
class RevisionReview(Contract):
    task_id:str
    removed_task_ids:list[str]=Field(default_factory=list)
    related_task_ids:list[str]=Field(default_factory=list)
