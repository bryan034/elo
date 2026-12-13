"""Pip's workspace helper: one message in; a reply, action outcomes and a whitelisted destination or offer out."""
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
    expert_matches = 'expert_matches'
    expert_connections = 'expert_connections'
    expert_messages = 'expert_messages'
    expert_coffee = 'expert_coffee'
    expert_saved = 'expert_saved'
    expert_application = 'expert_application'
    expert_inbox = 'expert_inbox'
    network_premium = 'network_premium'
    calendar = 'calendar'
    profile = 'profile'
    settings = 'settings'
    billing = 'billing'
    upgrade_premium = 'upgrade_premium'
    career_goal_chat = 'career_goal_chat'
    career_discovery_chat = 'career_discovery_chat'
    roadmap_adviser_chat = 'roadmap_adviser_chat'
    job_description = 'job_description'
    getting_started = 'getting_started'
    profile_edit = 'profile_edit'
    buy_week = 'buy_week'
    roadmap_settings = 'roadmap_settings'
    reviews = 'reviews'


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
    (PipTarget.chats_socials, 'page', '/chats-socials', 'Network with an Expert'),
    (PipTarget.expert_matches, 'page', '/chats-socials?tab=discover', 'Discover experts'),
    (PipTarget.expert_connections, 'page', '/chats-socials?tab=connections', 'My connections'),
    (PipTarget.expert_messages, 'page', '/chats-socials?tab=messages', 'Messages'),
    (PipTarget.expert_coffee, 'page', '/chats-socials?tab=coffee', 'Coffee chats'),
    (PipTarget.expert_saved, 'page', '/chats-socials?tab=saved', 'Saved experts'),
    (PipTarget.expert_application, 'page', '/chats-socials/apply', 'Expert application'),
    (PipTarget.expert_inbox, 'page', '/chats-socials?tab=expert', 'Expert inbox'),
    (PipTarget.network_premium, 'page', '/profile/billing', 'Upgrade to Premium'),
    (PipTarget.calendar, 'page', '/calendar', 'Calendar'),
    (PipTarget.profile, 'page', '/profile', 'Profile'),
    (PipTarget.settings, 'page', '/settings', 'Settings'),
    (PipTarget.billing, 'page', '/profile/billing', 'Billing'),
    (PipTarget.upgrade_premium, 'page', '/profile/billing', 'Upgrade to Premium'),
    (PipTarget.career_goal_chat, 'chat', '/career-goal/chat', 'Career goal chat'),
    (PipTarget.career_discovery_chat, 'chat', '/career-goal/discovery', 'Career discovery chat'),
    (PipTarget.roadmap_adviser_chat, 'page', '/roadmap', 'Roadmap'),
    (PipTarget.job_description, 'page', '/career-goal/job-description', 'Job description'),
    (PipTarget.getting_started, 'page', '/getting-started', 'Getting started'),
    (PipTarget.profile_edit, 'page', '/profile/edit', 'Edit profile'),
    (PipTarget.buy_week, 'page', '/profile/buy-week', 'Buy a roadmap week'),
    (PipTarget.roadmap_settings, 'page', '/settings/roadmap', 'Roadmap settings'),
    (PipTarget.reviews, 'page', '/reviews', 'Progress reviews'),
)}


class PipRouteCommand(Model):
    message: PipMessage
    chat_id: str | None = None
    path: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] | None = None
    time_zone: Annotated[str, StringConstraints(strip_whitespace=True, max_length=64)] | None = None


class PipAction(Model):
    label: Annotated[str, StringConstraints(min_length=1, max_length=80)]
    destination: PipDestination
    handoff: Annotated[str, StringConstraints(min_length=1, max_length=1000)] | None = None


class PipOffer(Model):
    text: Annotated[str, StringConstraints(min_length=1, max_length=300)]
    action: PipAction


PipActionKind = Literal['add_task', 'plan_task', 'move_task', 'remove_task', 'complete_task', 'skip_task', 'application_status']
PipApplicationStatus = Literal['saved', 'applied', 'interviewing', 'offer', 'rejected', 'withdrawn']
MAX_ACTIONS = 5
MAX_PLAN_DATES = 14
MAX_SUMMARY_CHARS = 300
MAX_REPLY_CHARS = 1500


class PipActionResult(Model):
    kind: PipActionKind
    status: Literal['done', 'failed']
    summary: str = Field(min_length=1, max_length=MAX_SUMMARY_CHARS)
    service: Literal['roadmap', 'jobs']


class PipRouteView(Model):
    reply: str = Field(min_length=1, max_length=MAX_REPLY_CHARS)
    destination: PipDestination | None
    offer: PipOffer | None = None
    actions: list[PipActionResult] = Field(default_factory=list, max_length=MAX_ACTIONS)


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
