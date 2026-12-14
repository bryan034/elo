"""Answer one workspace message: a fixed page guide, or a model reply with actions and a whitelisted destination."""
import json
import logging
import re
from app.ai.adapter import Operation
from app.ai.contracts import AIInput, Message
from app.ai.errors import AIError
from app.ai.routing import chat_models
from app.clients.decisions import DecisionsError, DecisionsVerdict
from app.domain.pip_network import NETWORK_REPLIES, network_guide, network_reply, network_target
from app.domain.pip_pages import PAGES, PipFacts, cv_review_reply, help_reply, offer_for
from app.domain.pip_plans import PLAN_FACTS, plan_reply
from app.schemas.pip import DESTINATIONS, PipRouteView, PipTarget
from app.workflows.pip_context import actionable

logger = logging.getLogger('uvicorn.error.pip_route')

REVISION = 'pip_route'
MAX_TURN_CHARS = 4000
PLAN_NEXT_WEEK_REPLY = 'I don’t plan whole weeks in this chat. Open your Roadmap and use the Plan next week button to plan next week with your preferences.'
PLAN_NEXT_WEEK_ON_ROADMAP_REPLY = 'I don’t plan whole weeks in this chat. Use the Plan next week button on this page to plan next week with your preferences.'
NO_MATCH = 'I’m not sure where that fits yet. Pick one of the options below and I’ll take you there.'
KEYWORDS = tuple((target, re.compile(r'\b(?:' + '|'.join(words) + r')\b')) for target, words in (
    (PipTarget.billing, ('premium', 'billing', 'subscriptions?', 'subscribe', 'payments?', 'upgrade', 'refund', 'invoice', r'buy(?:ing)? (?:a |an extra |extra )?weeks?')),
    (PipTarget.calendar, ('calendar',)),
    (PipTarget.interview_preparation, ('interviews?', 'interviewing')),
    (PipTarget.about_the_role, ('salary', 'pay', 'benefits', 'culture', 'about the role', 'what the role involves')),
    (PipTarget.jobs, ('jobs?', 'openings?', 'vacanc(?:y|ies)', 'hiring', 'apply', 'applications?', 'listings?')),
    (PipTarget.skills_profile, ('cv', 'resume', 'résumé', 'skills?', 'skill gaps?', 'skills profile')),
    (PipTarget.roadmap_adviser_chat, ('roadmap', 'study', 'studying', 'study plan', r'(?:re)?schedule', r're-?plan(?:ning)?', 'learn', 'learning')),
    (PipTarget.career_discovery_chat, ('explore', 'exploring', 'directions?', 'not sure what', 'which career', 'unsure')),
    (PipTarget.career_goal_chat, ('career goal', 'goals?', 'career')),
    (PipTarget.chats_socials, ('coffee chats?', 'experts?', 'mentors?', 'mentorship', 'networking', 'socials?')),
    (PipTarget.settings, ('settings',)),
    (PipTarget.profile, ('profile', 'account', 'email', 'password')),
    (PipTarget.dashboard, ('dashboard', 'progress', 'overview', 'home')),
))


def elsewhere(target, page):
    """The destination for a target, unless there is none or the user is already on it."""
    if target is None or (page is not None and DESTINATIONS[target].href in page.paths):
        return None
    return DESTINATIONS[target]


def keyword_route(message, page=None, facts=PipFacts()):
    if target := network_target(message, page):
        return network_reply(target, facts)
    text = message.casefold()
    target = next((target for target, pattern in KEYWORDS if pattern.search(text)), None)
    if target is None:
        return PipRouteView(reply=NO_MATCH, destination=None)
    if target in NETWORK_REPLIES:
        return network_reply(target, facts)
    destination = elsewhere(target, page)
    label = DESTINATIONS[target].label
    if destination is None:
        reply = f'You’re already on {label}, so you can do that right here.'
    elif destination.kind == 'chat':
        reply = f'The {label.lower()} can help with that. Use the button below to open it.'
    else:
        reply = f'That’s on {label}. Use the button below to go there.'
    return PipRouteView(reply=reply, destination=destination)


def page_guide(page):
    return {'target': page.id.value, 'label': DESTINATIONS[page.id].label, 'summary': page.summary}


async def classify(request, message, page):
    """Skip classification for explicit networking shortcuts and fixed guides."""
    if network_guide(message, page) or network_target(message, page):
        return None
    try:
        return await request.app.state.decisions.classify(message,
            {'label': DESTINATIONS[page.id].label, 'summary': page.summary} if page else None)
    except DecisionsError as error:
        if error.reason != 'unconfigured':
            logger.warning('pip_decisions_failed reason=%s', error.reason)
        return None


async def model_route(request, account, message, page, live, facts, history):
    turns = [Message(role='assistant' if turn['role'] == 'pip' else 'user', content=turn['content'][:MAX_TURN_CHARS])
        for turn in history]
    context = {'plan_facts': PLAN_FACTS, 'current_page': page_guide(page) if page else None,
        'pages': [page_guide(item) for item in PAGES.values()], 'live': live, 'actionable': actionable(facts)}
    if history and history[-1].get('task_session') in {item['id'] for item in facts.sessions}:
        context['last_task_session'] = history[-1]['task_session']
    try:
        result = await chat_models(request.app.state).generate(
            AIInput(stage='pip_route', conversation=[*turns, Message(role='user', content=message)],
                context=json.dumps(context, separators=(',', ':'), ensure_ascii=False)),
            Operation(account, REVISION, 'pip_route'), current_revision=lambda: REVISION)
    except (AIError, TimeoutError):
        return None
    return result.data


def guide(page, facts):
    view = PipRouteView(reply=help_reply(page), destination=None, offer=offer_for(page, facts))
    return view, f'What I can do on {DESTINATIONS[page.id].label}', [], None


def plan_answer(reply):
    view = PipRouteView(reply=reply, destination=DESTINATIONS[PipTarget.upgrade_premium])
    return view, 'Explore elo plans', [], None


async def route(request, account, message, *, page=None, verdict=None, facts=PipFacts(), live='', history=()):
    """Return the view, a suggested chat title, the actions to run and the planner to answer, if any.

    `verdict` is the Decisions answer, None when it gave none. A request to plan next week is answered with a fixed reply that
    points to the Plan next week button on the Roadmap page, without calling the routing model, running actions or asking the
    Roadmap adviser, so nothing is generated or spent here. Requested actions win over the page guide.
    """
    if verdict is not None and verdict.plan_next_week:
        destination = elsewhere(PipTarget.roadmap, page)
        reply = PLAN_NEXT_WEEK_REPLY if destination else PLAN_NEXT_WEEK_ON_ROADMAP_REPLY
        return PipRouteView(reply=reply, destination=destination), None, [], None
    if network_guide(message, page):
        return guide(page, facts)
    if target := network_target(message, page):
        return network_reply(target, facts), DESTINATIONS[target].label, [], None
    question_kind = verdict.plan_question if verdict else None
    if message.casefold().strip(' .!') in {'yes', 'yes please', 'yes, please', 'sure', 'yep'}:
        question_kind = 'affirmative'
    if reply := plan_reply(question_kind, history):
        return plan_answer(reply)
    page_help = None if verdict is None else verdict.page_help
    chosen = await model_route(request, account, message, page, live, facts, history)
    intent = getattr(chosen, 'intent', None)
    target = getattr(chosen, 'target', None)
    if intent == 'cv_review':
        view = PipRouteView(reply=cv_review_reply(facts), destination=elsewhere(PipTarget.skills_profile, page))
        return view, 'Check CV review and skill ratings', [], None
    if target in NETWORK_REPLIES:
        return network_reply(target, facts), DESTINATIONS[target].label, [], None
    if question_kind == 'detail' or intent == 'detail':
        if chosen is None:
            return plan_answer(PLAN_FACTS)
        if chosen.target in (PipTarget.billing, PipTarget.buy_week):
            return PipRouteView(reply=chosen.reply, destination=elsewhere(chosen.target, page)), chosen.title, [], None
        return plan_answer(chosen.reply)
    if reply := plan_reply(intent, history):
        return plan_answer(reply)
    if question := getattr(chosen, 'task_question', None):
        return PipRouteView(reply=chosen.reply, destination=None), chosen.title, [], question
    requested = list(getattr(chosen, 'actions', ()))
    if page_help is None:
        page_help = intent == 'page_help'
    if page is not None and page_help and not requested:
        return guide(page, facts)
    title = getattr(chosen, 'title', None)
    if chosen is None or (target is not None and target not in DESTINATIONS):
        return keyword_route(message, page, facts), title, [], None
    if target == PipTarget.upgrade_premium:
        return plan_answer(chosen.reply)
    if page is not None and page.id == PipTarget.roadmap and target == PipTarget.roadmap_adviser_chat and not requested:
        return PipRouteView(reply=chosen.reply, destination=DESTINATIONS[target]), title, [], 'adviser'
    return PipRouteView(reply=chosen.reply, destination=elsewhere(target, page)), title, requested, None
