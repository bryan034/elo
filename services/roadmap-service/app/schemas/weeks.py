"""Request and model-output contracts for a separately reviewed week."""
from datetime import date
from typing import Annotated, ClassVar, Literal
from pydantic import Field, StringConstraints
from .base import Contract, Mutation, Salvageable, Text
from .roadmap import BriefItem, ClosingStep, Key, PlanLevel, SavedWeekObjective, WeekFeedback
from .tasks import CheckQuestion, Material, ReplanRequest, TaskCategory, TaskTitle, Title

class GenerateWeek(Mutation):
    week_start:date
    revision:bool=False
    feedback:WeekFeedback|None=None
    replan_request:ReplanRequest|None=Field(default=None,exclude_if=lambda value:not value,
        description='Reshape one task of the accepted week being revised; only valid with revision.')
    retry_first_week:bool=Field(default=False,exclude_if=lambda value:not value,
        description='Retry automatic publication for the saved outline after its first week failed.')
    confirm_token:bool=Field(default=False,strict=True,exclude_if=lambda value:not value,
        description='The user agreed to spend one week token when this Free window needs one. Without it such a window is refused with week_token_confirmation_required and nothing is spent.')
    confirmed_start_date:date|None=Field(default=None,exclude_if=lambda value:value is None,
        description='The displayed week_planning.start_date. Required when confirming a deferred first week that costs a token.')

class CarryChoice(Contract):
    task_id:Key
    action:Literal['carry','split','defer','drop']

class ReviewCarryover(Mutation):
    decisions:list[CarryChoice]=Field(min_length=1,max_length=60)

class SkillGain(Contract):
    skill:Title=Field(description='A name from skills, copied exactly.')
    points:float=Field(strict=True,ge=0.01,le=1.0,description='How much completing the task raises the level of this skill on the 1-10 scale.')

class WeekStep(Contract):
    text:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=600)]=Field(description='One concrete action, with enough context for someone new to the task to understand and do it.')
    minutes:int=Field(strict=True,ge=1,le=1200,description='How long this step takes; the steps add up to about duration_minutes.')

class TaskScope(Contract):
    key:Key
    title:TaskTitle
    label:Title=Field(description='What the task is for, such as the project, problem set or topic. Every step of one project uses the same label.')
    category:TaskCategory|None=Field(default=None,description='The kind of work: practice, learn, review, project or interview_prep.')
    prerequisites:list[Key]=Field(default_factory=list,max_length=8,description="The key of an earlier task of this week's list, or the task_id of an earlier week's task, that must be done first.")
    duration_minutes:int=Field(strict=True,ge=5,le=1200)
    kind:Literal['study','diagnostic']='study'
    skill_gains:list[SkillGain]=Field(default_factory=list,max_length=4,description='The skills a study task improves and by how much. Empty for a diagnostic.')

class TaskDraft(TaskScope):
    description:Text=Field(description='What the task is about and why it matters now, in a short paragraph that ends with how to check the result. Without steps, write numbered, concrete steps instead.')
    outcome:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=400)]|None=Field(default=None,description='One sentence on what the user will have produced by the end.')
    steps:list[WeekStep]=Field(default_factory=list,max_length=20,description='The ordered steps of the task, each with its minutes: as many as it takes to make the task clear and digestible.')
    check_questions:list[CheckQuestion]=Field(default_factory=list,max_length=3,description='Zero to three short questions the user answers from memory afterwards.')
    materials:list[Material]=Field(default_factory=list,max_length=8,description='Specific named resources for this task: exact problem numbers and titles, book chapters, documentation sections or datasets.')
    instructions:Text
    completion_outcome:Text

class WeekLinks(Contract):
    milestone_key:Key
    repeat_of:Key|None=Field(default=None,description='The task_id of an earlier task this task repeats because it was not done properly.')
    repeat_reason:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=400)]|None=Field(default=None,description='Why the earlier task is repeated, from the progress shown.')
    gap_id:Key|None=None
    brief_item_id:Key|None=Field(default=None,description='The id of the brief item this task carries out, copied exactly. Null for a capstone part.')
    checkpoint_key:Key|None=Field(default=None,description='For a part of a capstone in checkpoints: that checkpoint\'s key, copied exactly. Null for every other task.')

class TaskBrief(TaskScope,WeekLinks):
    instructions:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=600)]

class WeekTask(TaskDraft,WeekLinks):
    pass

class TaskDesign(Contract):
    key:Key
    description:Text
    outcome:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=400)]
    steps:list[WeekStep]=Field(min_length=1,max_length=20)
    check_questions:list[CheckQuestion]=Field(default_factory=list,max_length=3)
    materials:list[Material]=Field(default_factory=list,max_length=8)
    completion_outcome:Text

class TaskDesignBatch(Salvageable):
    salvageable:ClassVar[tuple[str,...]]=('tasks',)
    tasks:list[TaskDesign]=Field(max_length=40)

class CarryDecision(Contract):
    task_id:Key
    action:Literal['carry','split','defer','drop']
    minutes:int|None=Field(default=None,strict=True,ge=5,le=1200,description='For split: the minutes to do this week.')
    reason:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=400)]

class ObjectiveChange(Contract):
    week_start:date
    objective:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=400)]
    expected_outcome:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=400)]
    estimated_minutes:int=Field(strict=True,ge=0,le=10080,description="The service replaces this with the total of the items' minutes.")
    milestone_key:Key
    focus:list[Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=100)]]=Field(default_factory=list,max_length=3,description='Up to three short points on what to concentrate on this week. Empty on outlines saved before focus points.')
    gap_ids:list[Key]=Field(default_factory=list,max_length=8)
    items:list[BriefItem]=Field(default_factory=list,max_length=10)
    planner_notes:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=600)]|None=None
    reason:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=400)]

class WeekDraft(Salvageable):
    salvageable:ClassVar[tuple[str,...]]=('tasks','carryover','objective_changes')
    summary:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=1000)]
    tasks:list[TaskBrief]=Field(default_factory=list,max_length=40)
    carryover:list[CarryDecision]=Field(default_factory=list,max_length=60)
    objective_changes:list[ObjectiveChange]=Field(default_factory=list,max_length=52)

class HandoffPlan(Contract):
    """A closing plan cut down to the steps this week's brief works on."""
    ref:str
    kind:str
    name:str
    baseline:PlanLevel
    target:PlanLevel
    steps:list[ClosingStep]
    sub_skills:list[dict]=Field(default_factory=list,exclude_if=lambda skills:not skills)
    planning_rank:int
    selected:bool
    importance:Literal['essential','important','supporting']|None
class StudySlot(Contract):
    start:str
    end:str
    kind:Literal['preferred','overflow']=Field(description='preferred is one of the days study blocks; overflow is extra time outside them.')
class StudyDay(Contract):
    date:str
    free_minutes:int=Field(description="The most this date can take: its free study time, within the user's daily hours less saved work.")
    slots:list[StudySlot]=Field(default_factory=list,description='The free windows of this date where study sessions can be placed.')
class WeekHandoff(Contract):
    """Everything the week agent sees: the brief, the plans it draws on, the time available and how last week went."""
    week_start:str
    start_date:str
    end_exclusive:str
    time_zone:str
    goal:dict|None
    brief:dict|None=Field(description="The window's brief: one saved weekly brief, or the briefs it plans merged into one with item minutes scaled to the window.")
    checkpoints:list[dict]=Field(default_factory=list,description='The capstone checkpoints dated in this window that still need their tasks: key, milestone_key, title, date, project, done_when, skills and minutes.')
    next_briefs:list[SavedWeekObjective]
    closing_plans:list[HandoffPlan]
    milestones:list[dict]
    gaps:list[dict]
    remaining_scope:dict[str,int]
    target_minutes:int
    new_task_minutes:int
    carry_limit_minutes:int
    session_minutes:int=Field(description='The longest study slot this week. Every task fits within it.')
    min_task_minutes:int=Field(description='The shortest task the service can place.')
    daily_limit_minutes:int=Field(description='The most study the user commits to on one day. No date takes more.')
    availability:list[StudyDay]
    routines:list[dict]
    diagnostics_needed:list[str]
    skills:list[str]
    skill_levels:list[dict]
    progress:dict
    other_weeks:dict
    replan_request:dict|None=None
    instruction:str|None=Field(default=None,description='What the user asked for this week in chat.')
    milestone_progress:list[dict]=Field(default_factory=list,description="Each milestone's estimate against the minutes completed, projected to be done before this window and left in the backlog, with its checkpoints reached.")
    previous_window:dict|None=None
    last_week:dict|None
    week_stats:dict|None=Field(default=None,description='How the week before this one went against the week before that: completion and reschedule rates, minutes, skill points per skill, carried-over tasks, days over the daily limit, the longest session and recent weekly history; null when it had no tasks.')
    feedback:dict|None
    settings:dict
