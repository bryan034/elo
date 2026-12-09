import logging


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
    }


def gate_reply(outcome: str, *, has_active_question: bool = True) -> str | None:
    if outcome not in GATE_REPLIES:
        return None
    return GATE_REPLIES[outcome][0 if has_active_question else 1]


def log_gate_event(mode: str, outcome: str, *, kind: str | None = None, enforced: bool = False,
                   injection_blocked: bool = False, failed_open: bool = False, reason: str | None = None) -> None:
    logger.info(
        'cv_input_gate mode=%s outcome=%s kind=%s enforced=%s injection_blocked=%s failed_open=%s reason=%s',
        mode, outcome, kind or 'none', enforced, injection_blocked, failed_open, reason or 'none',
    )
