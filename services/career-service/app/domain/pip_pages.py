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
    has_cv: bool | None = None
    cv_review_needed: bool | None = None
    unrated_skills: int | None = None
    has_roadmap: bool | None = None
    open_sessions_today: int | None = None
    next_session_today: str | None = None
    missed_sessions: int | None = None
    open_applications: int | None = None
    is_premium: bool | None = None
    roadmap_version: int | None = None
    sessions: tuple[dict, ...] = ()
    applications: tuple[dict, ...] = ()


@dataclass(frozen=True)
class Suggestion:
    id: str
    text: str
    offer: str | Callable[[PipFacts], str]
    target: PipTarget
    href: Callable[[PipFacts], str] | None = None
    handoff: str | None = None
    listed: bool = True


@dataclass(frozen=True)
class Page:
    id: PipTarget
    paths: tuple[str, ...]
    summary: str
    explanation: str
    suggestions: tuple[Suggestion, ...]
    next_task: Callable[[PipFacts], str | None]


def open_today_offer(facts):
    if facts.next_session_today:
        return f'open today’s sessions in your Roadmap, starting with “{facts.next_session_today}”'
    return 'open today’s sessions in your Roadmap'


def roadmap_day(facts):
    return f'/roadmap?view=day&date={facts.today.isoformat()}' if facts.today else '/roadmap?view=day'


def roadmap_progress(facts):
    return '/roadmap?view=progress'


def new_job_description(facts):
    return '/career-goal/job-description?new=1'


def refine_goal(facts):
    return '/career-goal/chat?refine=1'


def saved_jobs(facts):
    return '/jobs#saved-jobs'


SET_GOAL = Suggestion('set_goal', 'Set your career goal', 'take you to set your career goal', PipTarget.career_goal, listed=False)
ADD_CV = Suggestion('add_cv', 'Add your CV to build your Skills Profile', 'take you to add your CV', PipTarget.skills_profile, listed=False)
REVIEW_CV = Suggestion('review_cv', 'Finish reviewing your CV so your skills are accurate', 'take you to finish your CV review',
    PipTarget.skills_profile, listed=False)
GENERATE_ROADMAP = Suggestion('generate_roadmap', 'Create your study roadmap', 'take you to create your roadmap', PipTarget.roadmap, listed=False)
OPEN_TODAY = Suggestion('open_today', 'Work on today’s study sessions', open_today_offer, PipTarget.roadmap,
    href=roadmap_day, listed=False)
REPLAN = Suggestion('replan', 'Ask Pip to replan your missed sessions', 'help you replan your missed sessions',
    PipTarget.roadmap_adviser_chat, handoff='Help me replan the sessions I missed.', listed=False)
VIEW_GOAL = Suggestion('view_goal', 'See the skills your goal asks for and where you stand', 'show you the skills your goal asks for',
    PipTarget.career_goal, listed=False)
PASTE_JD = Suggestion('paste_jd', 'Paste a job description to set your goal', 'take you to paste a job description',
    PipTarget.job_description)
EXPLORE = Suggestion('explore', 'Explore career options in a chat with Pip', 'help you explore career options',
    PipTarget.career_discovery_chat, handoff='Help me explore career options.')
ASK_INTERVIEW = Suggestion('ask_interview', 'Ask Pip how to prepare for this interview', 'help you prepare for this interview',
    PipTarget.career_goal_chat, handoff='How do I prepare for this interview?')


def setup_task(facts):
    if facts.has_goal is False:
        return 'set_goal'
    if facts.has_cv is False:
        return 'add_cv'
    if facts.cv_review_needed:
        return 'review_cv'
    return None


def study_task(facts):
    if facts.has_roadmap is False:
        return 'generate_roadmap'
    if facts.missed_sessions:
        return 'replan'
    if facts.open_sessions_today:
        return 'open_today'
    return None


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


def career_goal_next(facts):
    if facts.has_goal is False:
        return 'paste_jd'
    if setup := setup_task(facts):
        return setup
    if facts.unrated_skills:
        return 'rate_skills'
    if facts.has_roadmap is False:
        return 'generate_roadmap'
    return 'interview'


def goal_chat_next(facts):
    if facts.has_goal is False:
        return 'paste_jd'
    if setup := setup_task(facts):
        return setup
    if facts.has_roadmap is False:
        return 'generate_roadmap'
    return 'view_goal'


def discovery_next(facts):
    if facts.has_goal:
        return 'view_goal'
    return 'paste_jd'


def interview_next(facts):
    if facts.has_goal is False:
        return 'paste_jd'
    if setup := setup_task(facts):
        return setup
    if facts.has_roadmap is False:
        return 'generate_roadmap'
    return 'ask_interview'


def role_next(facts):
    if facts.has_goal is False:
        return 'paste_jd'
    if setup := setup_task(facts):
        return setup
    return 'interview'


def job_description_next(facts):
    if facts.has_goal:
        return 'view_goal'
    return 'explore'


def skills_next(facts):
    if facts.has_goal is False:
        return 'set_goal'
    if facts.has_cv is False or facts.cv_review_needed:
        return 'view_goal'
    if facts.unrated_skills:
        return 'rate_skills'
    return study_task(facts) or 'view_goal'


def roadmap_next(facts):
    if setup := setup_task(facts):
        return setup
    if facts.has_roadmap is False:
        return 'plan_with_pip'
    if facts.missed_sessions:
        return 'replan'
    if facts.open_sessions_today:
        return 'see_calendar'
    return 'adjust_study'


def jobs_next(facts):
    if setup := setup_task(facts):
        return setup
    if facts.open_applications:
        return 'track'
    return 'job_as_goal'


def socials_next(facts):
    if facts.is_premium is False:
        return 'network_premium'
    if facts.has_goal is False:
        return 'set_goal'
    return 'matches'


def application_next(facts):
    return 'back_to_network'


def profile_next(facts):
    if setup := setup_task(facts):
        return setup
    if facts.is_premium is False:
        return 'billing'
    return 'edit_profile'


def profile_edit_next(facts):
    return setup_task(facts) or 'back_to_profile'


def billing_next(facts):
    if facts.is_premium is False:
        return 'buy_week'
    if facts.is_premium:
        return study_task(facts) or 'open_roadmap'
    return 'back_to_profile'


def buy_week_next(facts):
    if facts.has_roadmap is False:
        return 'generate_roadmap'
    if facts.is_premium is False:
        return 'billing'
    return 'open_roadmap'


def settings_next(facts):
    return study_task(facts) or 'open_roadmap'


def reviews_next(facts):
    return study_task(facts) or 'check_progress'


PAGES = {page.id: page for page in (
    Page(PipTarget.calendar, ('/calendar',),
        'Study calendar: roadmap sessions by day, week or month, target date and milestones, .ics export.',
        'This is your study calendar. It shows the sessions from your roadmap by day, week or month, with your target date and milestones.',
        (Suggestion('open_today', 'Open a day in your Roadmap to work on its sessions', open_today_offer,
                    PipTarget.roadmap, href=roadmap_day),
         Suggestion('replan', 'Ask Pip to replan your missed sessions', 'help you replan your missed sessions',
                    PipTarget.roadmap_adviser_chat, handoff='Help me replan the sessions I missed.'),
         Suggestion('plan_ahead', 'Ask Pip to change when you study', 'help you adjust when you study',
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
         Suggestion('open_today', 'Work on today’s study sessions', open_today_offer, PipTarget.roadmap, href=roadmap_day),
         Suggestion('check_skills', 'See which skills to work on next', 'show you which skills to work on next', PipTarget.skills_profile)),
        home_next),
    Page(PipTarget.career_goal, ('/career-goal',),
        'Career Goal: the saved target role, the skills it needs with your level against each, and actions to refine or replace it.',
        'This is your Career Goal. It shows the role you’re working towards and the skills it asks for, with where you stand on each.',
        (PASTE_JD, EXPLORE,
         Suggestion('refine', 'Refine your goal in a chat with Pip', 'help you refine your goal', PipTarget.career_goal_chat,
                    href=refine_goal),
         Suggestion('open_skill', 'Open a skill to see your evidence or chat with Pip about it', 'help you look into a skill',
                    PipTarget.career_goal),
         Suggestion('interview', 'Prepare with the Interview preparation tab', 'take you to Interview preparation',
                    PipTarget.interview_preparation),
         Suggestion('rate_skills', 'Rate unrated skills so your gaps are clearer', 'take you to rate your unrated skills',
                    PipTarget.skills_profile),
         ADD_CV, REVIEW_CV, GENERATE_ROADMAP),
        career_goal_next),
    Page(PipTarget.career_goal_chat, ('/career-goal/chat',),
        'Goal conversation: chat with Pip to ask about the saved goal or change it.',
        'This is your goal conversation with Pip. You can ask about the role or tell Pip what should change in your goal.',
        (Suggestion('ask', 'Ask what to learn first or how to prepare', 'help you with a question about your goal',
                    PipTarget.career_goal_chat),
         Suggestion('change', 'Describe a change to your role, location or skills', 'help you change your goal',
                    PipTarget.career_goal_chat),
         VIEW_GOAL, PASTE_JD, ADD_CV, REVIEW_CV, GENERATE_ROADMAP),
        goal_chat_next),
    Page(PipTarget.career_discovery_chat, ('/career-goal/discovery',),
        'Career discovery chat: Pip asks about interests, suggests three directions and researches the chosen one into a goal.',
        'This is where you find your direction with Pip. After a few questions Pip suggests three directions, and the one you research is saved as your goal.',
        (Suggestion('answer', 'Tell Pip what you enjoy, what you avoid and where to work', 'help you answer Pip’s questions',
                    PipTarget.career_discovery_chat),
         Suggestion('research', 'Choose Research this on a direction that fits', 'help you pick a direction',
                    PipTarget.career_discovery_chat),
         Suggestion('more', 'Ask for three more directions if none fit', 'help you get more directions',
                    PipTarget.career_discovery_chat),
         PASTE_JD, VIEW_GOAL),
        discovery_next),
    Page(PipTarget.interview_preparation, ('/career-goal/interview',),
        'Interview preparation: researched interview rounds, likely questions, how to prepare and the public sources.',
        'This page gathers research on the interview for your target role: the rounds, what gets asked and how to prepare, with sources.',
        (Suggestion('read_rounds', 'Read what happens in each round and what they ask', 'help you go through the rounds',
                    PipTarget.interview_preparation),
         Suggestion('check_sources', 'Check the sources before relying on a detail', 'help you check the sources',
                    PipTarget.interview_preparation),
         ASK_INTERVIEW, PASTE_JD, ADD_CV, REVIEW_CV, GENERATE_ROADMAP),
        interview_next),
    Page(PipTarget.about_the_role, ('/career-goal/role',),
        'About the role: researched view of getting in, day-to-day work, people, pace, pay and what comes next, with sources.',
        'This page tells you about the role: getting in, the day-to-day, the people, the pace, the pay and what comes next, where research found it.',
        (Suggestion('read_role', 'Jump between sections to read what was found', 'help you go through the role',
                    PipTarget.about_the_role),
         Suggestion('check_sources', 'Check the sources before relying on a detail', 'help you check the sources',
                    PipTarget.about_the_role),
         Suggestion('interview', 'See how to prepare for the interview', 'take you to Interview preparation',
                    PipTarget.interview_preparation),
         PASTE_JD, ADD_CV, REVIEW_CV),
        role_next),
    Page(PipTarget.job_description, ('/career-goal/job-description',),
        'Job description intake: paste, import from a URL or upload a file, then extract a career goal.',
        'This is where you bring in one job opening. Pip reads the description and turns it into your career goal.',
        (Suggestion('paste', 'Paste the full job description, then choose Extract career goal', 'help you paste a job description',
                    PipTarget.job_description),
         Suggestion('import', 'Import a public job page with its URL', 'help you import a job page', PipTarget.job_description),
         Suggestion('upload', 'Upload a PDF, DOCX or TXT file of up to 2 MiB', 'help you upload a job description',
                    PipTarget.job_description),
         EXPLORE, VIEW_GOAL),
        job_description_next),
    Page(PipTarget.skills_profile, ('/cv',),
        'Skills Profile: upload and review CVs, choose the active CV and see skill levels against the career goal.',
        'This is your Skills Profile. It builds your skills from your CV and review answers, and compares them with your career goal.',
        (Suggestion('upload_cv', 'Upload a CV and finish its review with Pip', 'help you upload your CV', PipTarget.skills_profile),
         Suggestion('choose_cv', 'Choose which saved CV is your active one', 'help you choose your active CV',
                    PipTarget.skills_profile),
         Suggestion('chat_skill', 'Select a skill to chat with Pip about it', 'help you with a skill', PipTarget.skills_profile),
         VIEW_GOAL, SET_GOAL,
         Suggestion('rate_skills', 'Rate unrated skills so your gaps are clearer', 'take you to rate them on your Career Goal',
                    PipTarget.career_goal),
         GENERATE_ROADMAP, OPEN_TODAY, REPLAN),
        skills_next),
    Page(PipTarget.roadmap, ('/roadmap',),
        'Roadmap: study plan with Today, Week, Month, Week overview, Progress, Backlog and Overview views, plan settings and chat.',
        'This is your Roadmap. Once generated, it turns your skill gaps into timed study sessions you can tick off and reschedule.',
        (Suggestion('work_sessions', 'Tick off sessions in the Today, Week or Month views', 'help you work through your sessions',
                    PipTarget.roadmap),
         Suggestion('backlog', 'Reschedule missed sessions from the Backlog tab', 'help you with your backlog', PipTarget.roadmap),
         Suggestion('plan_settings', 'Change your study time in Plan settings', 'help you with your plan settings', PipTarget.roadmap),
         Suggestion('adjust_study', 'Ask Pip to change when you study', 'help you adjust when you study',
                    PipTarget.roadmap_adviser_chat, handoff='Help me adjust when I study.'),
         Suggestion('plan_with_pip', 'Plan your roadmap with Pip', 'help you plan your roadmap',
                    PipTarget.roadmap_adviser_chat, handoff='Help me plan my roadmap.'),
         REPLAN,
         Suggestion('see_calendar', 'See your sessions and target date on the Calendar', 'show you your sessions on the Calendar',
                    PipTarget.calendar),
         SET_GOAL, ADD_CV, REVIEW_CV),
        roadmap_next),
    Page(PipTarget.jobs, ('/jobs',),
        'Search Jobs: Singapore employer-board search with filters and a self-reported saved jobs tracker.',
        'This is Search Jobs, for openings in Singapore. You apply on the employer’s own site and keep track of your applications here.',
        (Suggestion('search', 'Search by job title or keywords and filter the results', 'help you search for jobs', PipTarget.jobs),
         Suggestion('track', 'Update your saved jobs with their status, dates and notes', 'take you to your saved jobs', PipTarget.jobs,
                    href=saved_jobs),
         Suggestion('job_as_goal', 'Use a job’s description as your career goal', 'take you to set a job as your goal',
                    PipTarget.job_description, href=new_job_description),
         SET_GOAL, ADD_CV, REVIEW_CV),
        jobs_next),
    Page(PipTarget.chats_socials, ('/chats-socials',),
        'Network with an Expert offers Premium discovery, private messaging and coffee chats. Anyone can apply to host.',
        'Network with an Expert helps you meet people who work in your target role. Discovery and outreach require Premium.',
        (Suggestion('matches', 'Find experts matched to your career goal', 'show you recommended experts', PipTarget.expert_matches),
         Suggestion('saved', 'Bookmark profiles and find them in Saved', 'open Saved', PipTarget.expert_saved),
         Suggestion('connections', 'Send or withdraw a connection request', 'open My connections', PipTarget.expert_connections),
         Suggestion('messages', 'Send an introduction and chat once connected', 'open Messages', PipTarget.expert_messages),
         Suggestion('coffee', 'Request a coffee chat for one credit per 30 minutes', 'open Coffee chats', PipTarget.expert_coffee),
         Suggestion('apply', 'Apply to be an expert on any plan', 'show you how to apply', PipTarget.expert_application),
         Suggestion('network_premium', 'Upgrade to Premium', 'show you the Premium plan', PipTarget.network_premium, listed=False),
         SET_GOAL),
        socials_next),
    Page(PipTarget.expert_application, ('/chats-socials/apply',),
        'Apply to be an expert, verify work email and check the elo team’s decision. Open to Free and Premium members.',
        'Use this page to apply to be an expert or check your progress. You keep your existing account and plan.',
        (Suggestion('details', 'Add your role, experience, bio and up to four skills', 'show you the form', PipTarget.expert_application),
         Suggestion('verify', 'Verify your work email with the six-digit code', 'help you verify', PipTarget.expert_application),
         Suggestion('submit', 'Review the public preview and submit for team review', 'show you the preview', PipTarget.expert_application),
         Suggestion('status', 'Check your status or revise an application after feedback', 'check your status', PipTarget.expert_application),
         Suggestion('back_to_network', 'Return to Network with an Expert', 'take you back to networking', PipTarget.chats_socials, listed=False)),
        application_next),
    Page(PipTarget.profile, ('/profile',),
        'Profile: background, plan and monthly usage, with links to edit, billing, buying weeks and password change.',
        'This is your Profile. It shows your background and your plan, including this month’s usage if you’re on the free plan.',
        (Suggestion('edit_profile', 'Edit your education and work details', 'take you to edit your profile', PipTarget.profile_edit),
         Suggestion('billing', 'See your plan, or upgrade to Premium at SGD 7.99 a month', 'take you to Plan and billing',
                    PipTarget.billing),
         Suggestion('buy_week', 'Buy an extra roadmap week for SGD 1.99 on the free plan', 'take you to buy an extra week',
                    PipTarget.buy_week),
         Suggestion('password', 'Change your password with an emailed code', 'help you change your password', PipTarget.profile),
         SET_GOAL, ADD_CV, REVIEW_CV),
        profile_next),
    Page(PipTarget.profile_edit, ('/profile/edit',),
        'Edit profile: occupational status, education, employment and planning preferences.',
        'This is where you edit your background. It also holds your planning preferences, such as your application date and weekly hours.',
        (Suggestion('update_background', 'Update your status, school and work, then save', 'help you update your background',
                    PipTarget.profile_edit),
         Suggestion('preferences', 'Set your application date and weekly availability', 'help you set your planning preferences',
                    PipTarget.profile_edit),
         Suggestion('back_to_profile', 'Go back to your profile', 'take you back to your profile', PipTarget.profile),
         SET_GOAL, ADD_CV, REVIEW_CV),
        profile_edit_next),
    Page(PipTarget.billing, ('/profile/billing',),
        'Plan and billing: current plan, Stripe checkout for Premium and billing management.',
        'This is Plan and billing. It shows your current plan; Premium is SGD 7.99 a month and payments go through Stripe.',
        (Suggestion('upgrade', 'Continue to Stripe Checkout to upgrade to Premium', 'help you upgrade', PipTarget.billing),
         Suggestion('manage', 'Choose Manage billing if you already subscribe', 'help you manage your billing', PipTarget.billing),
         Suggestion('buy_week', 'Buy a single extra roadmap week for SGD 1.99 instead', 'take you to buy an extra week',
                    PipTarget.buy_week),
         Suggestion('open_roadmap', 'Go to your Roadmap', 'take you to your Roadmap', PipTarget.roadmap),
         Suggestion('back_to_profile', 'Go back to your profile', 'take you back to your profile', PipTarget.profile),
         GENERATE_ROADMAP, OPEN_TODAY, REPLAN),
        billing_next),
    Page(PipTarget.buy_week, ('/profile/buy-week',),
        'Buy a roadmap week: one-time purchase of extra weeks for free plan accounts.',
        'This is where free plan members buy extra roadmap weeks, SGD 1.99 each as a one-time payment. Premium already includes every week.',
        (Suggestion('choose_weeks', 'Choose how many weeks you want, then pay through Stripe', 'help you choose how many weeks',
                    PipTarget.buy_week),
         Suggestion('billing', 'Compare with Premium at SGD 7.99 a month', 'take you to Plan and billing', PipTarget.billing),
         Suggestion('open_roadmap', 'Use your weeks in your Roadmap', 'take you to your Roadmap', PipTarget.roadmap),
         GENERATE_ROADMAP),
        buy_week_next),
    Page(PipTarget.settings, ('/settings',),
        'Settings: entry point to roadmap preferences, which may not be switched on.',
        'This is Settings. Its only section is for roadmap preferences, and it may not be switched on yet.',
        (Suggestion('roadmap_preferences', 'Open Roadmap preferences when the card is shown', 'help you with roadmap preferences',
                    PipTarget.settings),
         Suggestion('open_roadmap', 'Change your study time in your Roadmap', 'take you to your Roadmap', PipTarget.roadmap),
         Suggestion('edit_profile', 'Update your background in your profile', 'take you to edit your profile', PipTarget.profile_edit),
         GENERATE_ROADMAP, OPEN_TODAY, REPLAN),
        settings_next),
    Page(PipTarget.roadmap_settings, ('/settings/roadmap',),
        'Roadmap settings: week start, planning day, session and break lengths, rest days, carry-over and time zone.',
        'These are your roadmap settings, such as when your week starts, how long sessions run and how many rest days you take.',
        (Suggestion('weekly', 'Set your week start, session lengths and rest days', 'help you with your weekly settings',
                    PipTarget.roadmap_settings),
         Suggestion('save', 'Choose Save settings to apply them to future planning', 'help you save your settings',
                    PipTarget.roadmap_settings),
         Suggestion('open_roadmap', 'Change dates and weekly hours in your Roadmap', 'take you to your Roadmap', PipTarget.roadmap),
         GENERATE_ROADMAP, OPEN_TODAY, REPLAN),
        settings_next),
    Page(PipTarget.reviews, ('/reviews',),
        'Progress reviews: placeholder page; reviews are not available yet.',
        'Progress reviews are not available yet. Until then, your Roadmap shows how you’re getting on.',
        (Suggestion('check_progress', 'Check your pace in the Roadmap’s Progress tab', 'show you your progress', PipTarget.roadmap,
                    href=roadmap_progress),
         GENERATE_ROADMAP, OPEN_TODAY, REPLAN),
        reviews_next),
)}


def page_for(path):
    """Match a browser path (with optional query) to a known page; anything else is unknown."""
    if not path:
        return None
    route = urlsplit(path).path.rstrip('/') or '/'
    return next((page for page in PAGES.values() if route in page.paths), None)


def help_reply(page):
    lines = '\n'.join(f'• {suggestion.text}' for suggestion in page.suggestions if suggestion.listed)
    return f'{page.explanation}\n\nHere you can:\n{lines}'


def cv_review_reply(facts):
    if facts.has_cv is False:
        return 'Upload a CV on Skills Profile to see the skills I find and start your review.'
    if facts.cv_review_needed is None:
        return 'I couldn’t confirm your review status. On Skills Profile, look under “Your CV” for the latest details.'
    if facts.cv_review_needed:
        return ('Your active CV still needs review. On Skills Profile, choose View details to see the skills I found '
            'or Review CV to go through them with me.')
    return ('Your CV review is complete for the active version. On Skills Profile, choose View details under Your CV '
        'to see the skills I found. Select a skill on Skills Profile to see its rating and the evidence behind it.')


def offer_for(page, facts):
    chosen = page.next_task(facts)
    suggestion = next((item for item in page.suggestions if item.id == chosen), None)
    if suggestion is None:
        return None
    base = DESTINATIONS[suggestion.target]
    destination = PipDestination(kind=base.kind, target=base.target, label=base.label,
        href=suggestion.href(facts) if suggestion.href else base.href)
    offer = suggestion.offer(facts) if callable(suggestion.offer) else suggestion.offer
    return PipOffer(text=f'Would you like me to {offer}?',
        action=PipAction(label=suggestion.text, destination=destination, handoff=suggestion.handoff))
