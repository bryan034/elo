"""Pip's workspace helper: one message in, a short reply and a whitelisted destination out, kept as a chat."""
from datetime import datetime
from enum import StrEnum
from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

PipMessage = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class Model(BaseModel):
    model_config = ConfigDict(extra='forbid')


class PipTarget(StrEnum):
    dashboard = 'dashboard'
    career_goal = 'career_goal'
    interview_preparation = 'interview_preparation'
    about_the_role = 'about_the_role'
    skills_profile = 'skills_profile'
    roadmap = 'roadmap'
    jobs = 'jobs'
    chats_socials = 'chats_socials'
    calendar = 'calendar'
    profile = 'profile'
    settings = 'settings'
    billing = 'billing'
    career_goal_chat = 'career_goal_chat'
    career_discovery_chat = 'career_discovery_chat'
    roadmap_adviser_chat = 'roadmap_adviser_chat'


class PipDestination(Model):
    kind: Literal['chat', 'page']
    target: PipTarget
    href: str
    label: str


DESTINATIONS = {target: PipDestination(kind=kind, target=target, href=href, label=label) for target, kind, href, label in (
    (PipTarget.dashboard, 'page', '/dashboard', 'Home'),
    (PipTarget.career_goal, 'page', '/career-goal', 'Career Goal'),
    (PipTarget.interview_preparation, 'page', '/career-goal/interview', 'Interview preparation'),
    (PipTarget.about_the_role, 'page', '/career-goal/role', 'About the role'),
    (PipTarget.skills_profile, 'page', '/cv', 'Skills Profile'),
    (PipTarget.roadmap, 'page', '/roadmap', 'Roadmap'),
    (PipTarget.jobs, 'page', '/jobs', 'Search Jobs'),
    (PipTarget.chats_socials, 'page', '/chats-socials', 'Chats & Socials'),
    (PipTarget.calendar, 'page', '/calendar', 'Calendar'),
    (PipTarget.profile, 'page', '/profile', 'Profile'),
    (PipTarget.settings, 'page', '/settings', 'Settings'),
    (PipTarget.billing, 'page', '/profile/billing', 'Billing'),
    (PipTarget.career_goal_chat, 'chat', '/career-goal/chat', 'Career goal chat'),
    (PipTarget.career_discovery_chat, 'chat', '/career-goal/discovery', 'Career discovery chat'),
    (PipTarget.roadmap_adviser_chat, 'chat', '/roadmap?chat=1', 'Roadmap chat'),
)}


class PipRouteCommand(Model):
    message: PipMessage
    chat_id: str | None = None


class PipRouteView(Model):
    reply: str = Field(min_length=1, max_length=400)
    destination: PipDestination | None


class PipChatKind(StrEnum):
    helper = 'helper'
    skill = 'skill'
    roadmap = 'roadmap'
    goal = 'goal'
    goal_refine = 'goal_refine'
    discovery = 'discovery'
    cv_review = 'cv_review'
    quiz = 'quiz'
    task = 'task'


class PipChatTurn(Model):
    role: Literal['user', 'pip']
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


class PipChatRecord(Model):
    """A chat held on another screen; `subject` tells apart the chats of one kind."""
    kind: Literal['skill', 'roadmap', 'goal', 'goal_refine', 'discovery', 'cv_review', 'quiz', 'task']
    subject: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)] | None = None
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    messages: list[PipChatTurn] = Field(default_factory=list, max_length=20)


class PipChatSummary(Model):
    id: str
    kind: PipChatKind
    href: str | None
    title: str
    created_at: datetime
    updated_at: datetime


class PipRoutedView(PipRouteView):
    chat: PipChatSummary


class PipChatList(Model):
    chats: list[PipChatSummary]


class PipChatMessage(Model):
    id: str
    role: Literal['user', 'pip']
    content: str
    destination: PipDestination | None
    created_at: datetime


class PipChat(PipChatSummary):
    messages: list[PipChatMessage]
