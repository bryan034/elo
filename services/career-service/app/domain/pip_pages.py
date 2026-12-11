"""Fixed guides for every workspace page Pip can sit on, and the next task Pip offers on each from live facts."""
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from urllib.parse import urlsplit
from app.schemas.pip import DESTINATIONS, PipAction, PipDestination, PipOffer, PipTarget


@dataclass(frozen=True)
class PipFacts:
    """Live account state read from the owning services; None means unknown because that read failed."""
    today: date | None = None
    has_goal: bool | None = None
    goal_title: str | None = None
    goal_confirmed: bool | None = None
    has_cv: bool | None = None
    cv_review_needed: bool | None = None
    unrated_skills: int | None = None
    has_roadmap: bool | None = None
    open_sessions_today: int | None = None
    next_session_today: str | None = None
    missed_sessions: int | None = None
    open_applications: int | None = None
    is_premium: bool | None = None


@dataclass(frozen=True)
class Suggestion:
    id: str
    text: str
    offer: str
    target: PipTarget
    href: Callable[[PipFacts], str] | None = None
    handoff: str | None = None


@dataclass(frozen=True)
class Page:
    id: PipTarget
    paths: tuple[str, ...]
    summary: str
    explanation: str
    suggestions: tuple[Suggestion, ...]
    next_task: Callable[[PipFacts], str | None]


def roadmap_day(facts):
    return f'/roadmap?view=day&date={facts.today.isoformat()}' if facts.today else '/roadmap?view=day'


def calendar_next(facts):
    if facts.has_roadmap is False:
        return 'generate_roadmap'
    if facts.missed_sessions:
        return 'replan'
    if facts.open_sessions_today:
        return 'open_today'
    return 'plan_ahead'


def home_next(facts):
    if facts.has_goal is False:
        return 'set_goal'
    if facts.has_cv is False:
        return 'add_cv'
    if facts.has_roadmap is False:
        return 'generate_roadmap'
    if facts.open_sessions_today:
        return 'open_today'
    return 'check_skills'


PAGES = {page.id: page for page in (
    Page(PipTarget.calendar, ('/calendar',),
        'Study calendar: roadmap sessions by day, week or month, target date and milestones, .ics export.',
        'This is your study calendar. It shows the sessions from your roadmap by day, week or month, with your target date and milestones.',
        (Suggestion('open_today', 'Open a day in your Roadmap to work on its sessions', 'open today’s sessions in your Roadmap',
                    PipTarget.roadmap, href=roadmap_day),
         Suggestion('replan', 'Replan missed sessions with the Roadmap chat', 'help you replan your missed sessions',
                    PipTarget.roadmap_adviser_chat, handoff='Help me replan the sessions I missed.'),
         Suggestion('plan_ahead', 'Change when you study in the Roadmap chat', 'help you adjust when you study',
                    PipTarget.roadmap_adviser_chat, handoff='Help me adjust when I study.'),
         Suggestion('generate_roadmap', 'Create a roadmap so sessions appear here', 'take you to create your roadmap',
                    PipTarget.roadmap),
         Suggestion('export', 'Add your sessions to your own calendar with the .ics button', 'help you add your sessions to your own calendar',
                    PipTarget.calendar)),
        calendar_next),
    Page(PipTarget.dashboard, ('/dashboard',),
        'Home: overview of the career goal, skills, roadmap progress and what to do next.',
        'This is your Home page. It brings together your career goal, your skills and your roadmap progress in one place.',
        (Suggestion('set_goal', 'Set your career goal', 'help you set your career goal', PipTarget.career_goal),
         Suggestion('add_cv', 'Add your CV to build your Skills Profile', 'take you to add your CV', PipTarget.skills_profile),
         Suggestion('generate_roadmap', 'Create your study roadmap', 'take you to create your roadmap', PipTarget.roadmap),
         Suggestion('open_today', 'Work on today’s study sessions', 'open today’s sessions in your Roadmap', PipTarget.roadmap, href=roadmap_day),
         Suggestion('check_skills', 'See which skills to work on next', 'show you which skills to work on next', PipTarget.skills_profile)),
        home_next),
)}


def page_for(path):
    """Match a browser path (with optional query) to a known page; anything else is unknown."""
    if not path:
        return None
    route = urlsplit(path).path.rstrip('/') or '/'
    return next((page for page in PAGES.values() if route in page.paths), None)


def help_reply(page):
    lines = '\n'.join(f'• {suggestion.text}' for suggestion in page.suggestions)
    return f'{page.explanation}\n\nHere you can:\n{lines}'


def offer_for(page, facts):
    chosen = page.next_task(facts)
    suggestion = next((item for item in page.suggestions if item.id == chosen), None)
    if suggestion is None:
        return None
    base = DESTINATIONS[suggestion.target]
    destination = PipDestination(kind=base.kind, target=base.target, label=base.label,
        href=suggestion.href(facts) if suggestion.href else base.href)
    return PipOffer(text=f'Would you like me to {suggestion.offer}?',
        action=PipAction(label=suggestion.text, destination=destination, handoff=suggestion.handoff))
