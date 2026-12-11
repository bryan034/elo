from datetime import date
from typing import Annotated

from pydantic import Field, StringConstraints

from .base import Contract, Mutation
from .planner import Workspace
from .tasks import Clock, Key, TaskCategory, TaskCuration, TaskTitle
from .weeks import TaskDraft, WeekStep


class CurateTasks(Mutation, TaskCuration):
    pass


class CuratedTask(Contract):
    task_id:Key
    title:TaskTitle
    date:date
    start_time:Clock|None
    duration_minutes:int


class CuratedWorkspace(Workspace):
    message:str
    curated:list[CuratedTask]


class DatedTask(TaskDraft):
    date:date
    category:TaskCategory
    outcome:Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=400)]
    steps:list[WeekStep]=Field(min_length=1,max_length=20)


class CurationDraft(Contract):
    tasks:list[DatedTask]=Field(max_length=40)
