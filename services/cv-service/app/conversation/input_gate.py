import logging

from elo_shared.content_safety import EXPLICIT_CONTENT, LEGAL_ADVICE, safety_reply


GATE_LOGGER_NAME = 'uvicorn.error.cv_input_gate'
logger = logging.getLogger(GATE_LOGGER_NAME)

INJECTION_THRESHOLD = 0.80
FILTER_CONFIDENCE_THRESHOLD = 0.80
RECENT_GATE_MESSAGES = 2
RECENT_MESSAGE_CHARS = 300
PLACEHOLDER_TEXT = 'Your message is saved. Working on it…'

GATE_REPLIES = {
    'block_injection': (
        'Please reply with only your actual experience details for the current question, without extra instructions.',
        'Please reply with only your actual CV experience details, without extra instructions.',
    ),
    'filter_off_topic': (
        'Let’s stay focused on your CV review. Your current question is still open — you can answer it or skip.',
        'Let’s stay focused on your CV review. Share a detail about your experience or continue the review.',
    ),
    'filter_nonsense': (
        'I couldn’t read that as an answer to the current question. Please share your experience details, or skip this question.',
        'I couldn’t read that clearly. Please share a detail about your CV experience or continue the review.',
    ),
}

CANONICAL_COMMAND_TEXT = {
    'review': 'Continue CV review.',
    'continue': 'Continue CV review.',
    'skip': 'Skip this question.',
    'finish': 'Pause CV review.',
    'skip_topic': 'Skip this topic.',
    'skip_remaining': 'Skip remaining topics.',
    'review_topic': 'Review this topic.',
}


def model_message_text(message: dict) -> str:
    command = message.get('_command')
    if command in CANONICAL_COMMAND_TEXT:
        return CANONICAL_COMMAND_TEXT[command]
    return message['text']


def set_turn_excluded(current, action, message, excluded):
    """Legacy routes without a message ID can match only the adjacent user message."""
    user_id = action.get('_message_id')
    user = next((m for m in current['messages'] if m['role'] == 'user' and m['id'] == user_id), None) if user_id else None
    if user_id is None:
        index = next((idx for idx, m in enumerate(current['messages']) if m is message), None)
        if index:
            previous = current['messages'][index - 1]
            if previous['role'] == 'user' and previous['text'] == action.get('_text'):
                user = previous
    for entry in (message, user):
        if entry is None:
            continue
        if excluded:
            entry['_exclude_from_model'] = True
        else:
            entry.pop('_exclude_from_model', None)


def build_gate_input(conversation: dict, route: dict) -> dict:
    active = conversation.get('active_question')
    active_context = None
    if active:
        targets = [
            {'field': target['field'], **({'skill_name': target['skill_name']} if target.get('skill_name') else {})}
            for target in (conversation.get('interview_targets') or [])
            if isinstance(target, dict) and target.get('field')
        ]
        active_context = {'title': active.get('title'), 'question': active.get('question'),
                          **({'targets': targets} if targets else {})}
    recent = [m for m in conversation.get('messages', [])
              if m.get('text') != PLACEHOLDER_TEXT and not m.get('_exclude_from_model')
              and m.get('id') != route.get('_message_id')]
    return {
        'latest_user_message': route['_text'],
        'active_question': active_context,
        'recent_messages': [{'role': m['role'], 'text': model_message_text(m)[:RECENT_MESSAGE_CHARS]}
                            for m in recent[-RECENT_GATE_MESSAGES:]],
    }


def decide_gate_outcome(classification: dict) -> dict:
    if classification.get('safety_blocked'):
        category = classification.get('safety_category')
        return {
            'outcome': 'block_explicit' if category == EXPLICIT_CONTENT else 'block_legal_advice',
            'filtered': True,
            'kind': classification.get('kind', 'off_topic'),
            'injection_blocked': False,
            'safety_blocked': True,
            'safety_category': category,
            'safety_source': classification.get('safety_source'),
        }
    kind = classification['kind']
    if classification['injection_probability'] >= INJECTION_THRESHOLD:
        outcome = 'block_injection'
    elif kind in {'off_topic', 'nonsense'} and classification['kind_confidence'] >= FILTER_CONFIDENCE_THRESHOLD:
        outcome = f'filter_{kind}'
    else:
        outcome = 'allow'
    return {
        'outcome': outcome,
        'filtered': outcome != 'allow',
        'kind': kind,
        'injection_blocked': outcome == 'block_injection',
        'safety_blocked': False,
    }


def gate_reply(outcome: str, *, has_active_question: bool = True) -> str | None:
    if outcome == 'block_explicit':
        return safety_reply(EXPLICIT_CONTENT)
    if outcome == 'block_legal_advice':
        return safety_reply(LEGAL_ADVICE)
    if outcome not in GATE_REPLIES:
        return None
    return GATE_REPLIES[outcome][0 if has_active_question else 1]


def log_gate_event(mode: str, outcome: str, *, kind: str | None = None, enforced: bool = False,
                   injection_blocked: bool = False, failed_open: bool = False, reason: str | None = None) -> None:
    logger.info(
        'cv_input_gate mode=%s outcome=%s kind=%s enforced=%s injection_blocked=%s failed_open=%s reason=%s',
        mode, outcome, kind or 'none', enforced, injection_blocked, failed_open, reason or 'none',
    )
