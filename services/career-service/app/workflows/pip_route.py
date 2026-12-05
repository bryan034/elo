"""Route one workspace message to a whitelisted page or chat, with a keyword fallback when the model cannot."""
import asyncio
import re
from app.ai.adapter import Operation
from app.ai.contracts import AIInput, Message
from app.ai.errors import AIError
from app.ai.routing import chat_models
from app.schemas.pip import DESTINATIONS, PipRouteView, PipTarget

MODEL_SECONDS = 15
REVISION = 'pip_route'
NO_MATCH = 'I’m not sure where that fits yet. Pick one of the options below and I’ll take you there.'
KEYWORDS = tuple((target, re.compile(r'\b(?:' + '|'.join(words) + r')\b')) for target, words in (
    (PipTarget.billing, ('premium', 'billing', 'subscriptions?', 'subscribe', 'payments?', 'upgrade', 'refund', 'invoice', r'buy(?:ing)? (?:a |an extra |extra )?weeks?')),
    (PipTarget.calendar, ('calendar',)),
    (PipTarget.interview_preparation, ('interviews?', 'interviewing')),
    (PipTarget.about_the_role, ('salary', 'pay', 'benefits', 'culture', 'about the role', 'what the role involves')),
    (PipTarget.chats_socials, ('coffee chats?', 'experts?', 'mentors?', 'mentorship', 'networking', 'socials?')),
    (PipTarget.jobs, ('jobs?', 'openings?', 'vacanc(?:y|ies)', 'hiring', 'apply', 'applications?', 'listings?')),
    (PipTarget.skills_profile, ('cv', 'resume', 'résumé', 'skills?', 'skill gaps?', 'skills profile')),
    (PipTarget.roadmap_adviser_chat, ('roadmap', 'study', 'studying', 'study plan', 'schedule', 'learn', 'learning')),
    (PipTarget.career_discovery_chat, ('explore', 'exploring', 'directions?', 'not sure what', 'which career', 'unsure')),
    (PipTarget.career_goal_chat, ('career goal', 'goals?', 'career')),
    (PipTarget.settings, ('settings',)),
    (PipTarget.profile, ('profile', 'account', 'email', 'password')),
    (PipTarget.dashboard, ('dashboard', 'progress', 'overview', 'home')),
))


def keyword_route(message):
    text = message.casefold()
    target = next((target for target, pattern in KEYWORDS if pattern.search(text)), None)
    if target is None:
        return PipRouteView(reply=NO_MATCH, destination=None)
    destination = DESTINATIONS[target]
    reply = f'Let’s continue in your {destination.label.lower()}.' if destination.kind == 'chat' else f'I’ll take you to {destination.label}.'
    return PipRouteView(reply=reply, destination=destination)


async def model_route(request, account, message):
    try:
        async with asyncio.timeout(MODEL_SECONDS):
            result = await chat_models(request.app.state).generate(
                AIInput(stage='pip_route', conversation=[Message(role='user', content=message)]),
                Operation(account, REVISION, 'pip_route'), current_revision=lambda: REVISION)
    except (AIError, TimeoutError):
        return None
    return result.data


async def route(request, account, message):
    chosen = await model_route(request, account, message)
    target = getattr(chosen, 'target', None)
    if target not in DESTINATIONS:
        return keyword_route(message)
    return PipRouteView(reply=chosen.reply, destination=DESTINATIONS[target])
