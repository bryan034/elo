import re

from app.schemas.pip import DESTINATIONS, PipRouteView, PipTarget

NETWORK_PAGES = {PipTarget.chats_socials, PipTarget.expert_application}
NETWORK_REPLIES = {
    PipTarget.chats_socials: (
        'Open Discover to find experts by role, field or skill. You can save a profile, connect or send an introduction. '
        'You can also apply to become an expert on any plan.'
    ),
    PipTarget.expert_matches: (
        'Discover suggests up to three experts based on your career goal. Open a profile to see what they can help with.'
    ),
    PipTarget.expert_connections: (
        'Choose Connect on an expert’s profile. My connections shows your accepted and pending requests. '
        'You can withdraw a pending request there.'
    ),
    PipTarget.expert_messages: (
        'Open Messages to continue a conversation. To start one, choose Message on a profile and introduce yourself. '
        'You can send one introduction before the expert accepts your request.'
    ),
    PipTarget.expert_coffee: (
        'Open Coffee chats to see bookings and available times. Choose Request a chat, pick a time and add a question. '
        'Each 30 minutes costs one chat credit. The expert shares a meeting link when they accept.'
    ),
    PipTarget.expert_saved: 'Use the bookmark on an expert’s profile. Only you can see those profiles in Saved.',
    PipTarget.expert_application: (
        'You can apply on any plan. Add your experience and skills, verify your work email with the six-digit code, '
        'then submit for the elo team to review. Check your status or feedback in My profile.'
    ),
    PipTarget.expert_inbox: (
        'Once approved, open Expert inbox to respond to requests. Use Edit expert profile to update your listing '
        'or Availability to set a weekly coffee chat or pause new requests.'
    ),
    PipTarget.network_premium: (
        'Finding and contacting experts requires Premium. You can still apply to be an expert and reply to members '
        'as a host on the Free plan.'
    ),
}


def network_guide(message, page):
    return page and page.id in NETWORK_PAGES and message.casefold().strip(' ?!.') in {
        'what can i do here', 'what can i do on this page', 'how do i use this page', 'what is this page',
    }


def network_target(message, page):
    text = ' '.join(message.casefold().split()).strip(' ?!.')
    here = page and page.id in NETWORK_PAGES
    if re.search(r'\b(?:billing|subscriptions?|refund|invoices?|tasks?|study sessions?|roadmap)\b', text):
        return None
    if re.search(r'\b(?:networking jobs?|job applications?|(?:be|become) an expert (?:in|at) (?!elo\b))\b', text):
        return None
    subject = re.search(r'\b(?:experts?|mentors?|mentorship)\b', text)
    if re.search(r'\b(?:expert application|host a coffee chat|apply to host|expert sign[- ]?up)\b', text) or re.search(
        r'\b(?:apply as|become|be|register as) (?:an? )?(?:expert|mentor)\b', text
    ):
        return PipTarget.expert_application
    if (subject or here) and re.search(r'\b(?:work email|verification code)\b', text):
        return PipTarget.expert_application
    if re.search(r'\b(?:expert inbox|expert listing|my expert profile|incoming requests|member requests)\b', text):
        return PipTarget.expert_inbox
    if (here or subject) and re.search(r'\b(?:my availability|manage requests|weekly coffee chat|pause requests|accept a request)\b', text):
        return PipTarget.expert_inbox
    if (here or subject) and re.search(r'\b(?:change|set|update|switch) (?:my |a )?(?:career )?goal\b', text):
        return PipTarget.career_goal
    if re.search(r'\b(?:coffee chats?|chat credits?|coffee meetings?)\b', text):
        return PipTarget.expert_coffee
    if re.search(r'\b(?:my connections|connection requests?)\b', text) or (subject and re.search(r'\bconnect(?:ing)?\b', text)):
        return PipTarget.expert_connections
    if (subject and re.search(r'\b(?:bookmarks?|bookmarking|saved?|saving)\b', text)) or (
        here and re.search(r'\b(?:my bookmarks|saved profiles|saved tab)\b', text)
    ):
        return PipTarget.expert_saved
    if re.search(r'\b(?:my messages|direct messages?|dms?|my conversations)\b', text) or (
        (here or subject) and re.search(r'\b(?:messages?|messaging|introduction|inbox|chat with|reply)\b', text)
    ):
        return PipTarget.expert_messages
    if re.fullmatch(r'who (?:should|can|could) i (?:talk|speak|reach out) to', text):
        return PipTarget.expert_matches
    if (here and re.search(r'\bmy matches\b', text)) or (
        subject and re.search(r'\b(?:match(?:es)?|recommend(?:ed|ations?)?|suggest|find|which expert|talk to|who should)\b', text)
    ):
        return PipTarget.expert_matches
    if re.search(r'\b(?:network with an expert|chats (?:and|&) socials|networking (?:locked|available|free))\b', text):
        return PipTarget.chats_socials
    return None


def network_reply(target, facts):
    if target == PipTarget.career_goal:
        reply = 'Set or update your target role in Career Goal. Discover uses your role, skills and field to recommend experts.'
    elif facts.is_premium is False and target in {
        PipTarget.chats_socials, PipTarget.expert_matches, PipTarget.expert_connections, PipTarget.expert_saved,
    }:
        target = PipTarget.network_premium
        reply = NETWORK_REPLIES[target]
    elif target == PipTarget.expert_matches and facts.has_goal is False:
        target = PipTarget.career_goal
        reply = 'What role are you working towards? Set your career goal so Discover can match you with relevant experts.'
    else:
        if target == PipTarget.network_premium and facts.is_premium:
            target = PipTarget.chats_socials
        reply = NETWORK_REPLIES[target]
    return PipRouteView(reply=reply, destination=DESTINATIONS[target])
