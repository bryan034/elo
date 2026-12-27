"""Detect and mask personal identifiers before text reaches a model provider."""
import re

_EDGE = r'(?<![\w/=+.#@$-])'
_TAIL = r'(?![\w/@])'
_GENERATED_UUID = r'(?i:[0-9a-f]{8}-[0-9a-f]{4}-[45][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\b'
_NUMBER_EDGE = _EDGE + r'(?<!\d[ .-])' + rf'(?!{_GENERATED_UUID})'
_NUMBER_TAIL = _TAIL + r'(?![ .-]\d)'

IDENTITY_NUMBER = re.compile(_EDGE + r'[STFGM][ ]?\d{7}[ ]?[A-Z]' + _TAIL, re.IGNORECASE)
_EMAIL = re.compile(r'(?<![\w.+-])[\w.+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+')
_LABELLED_DATE_OF_BIRTH = re.compile(
    r'(?i)\b(date\s+of\s+birth|d\.?o\.?b\.?|birth\s*date|born(?:\s+on)?)(\s*[:\-]?\s*)'
    r'(\d{1,2}(?:st|nd|rd|th)?[\s/.-]+(?:\d{1,2}|[A-Za-z]{3,9})[\s/.,-]+\d{2,4}|\d{4}-\d{2}-\d{2})')
_LABELLED_PASSPORT = re.compile(r'(?i)\b(passport(?:\s*(?:no\.?|number|#))?)(\s*[:\-]?\s*)([A-Z]{1,2}\d{6,8}[A-Z]?)\b')
_CARD = re.compile(_NUMBER_EDGE + r'\d(?:[ -]?\d){12,18}' + _NUMBER_TAIL)
_PHONE = re.compile(_NUMBER_EDGE + r'(?:(?:\+|00)\d{1,3}[ .-]?(?:\(\d{1,4}\)[ .-]?)?\d(?:[ .-]?\d){6,11}'
                    r'|\(?65\)?[ .-]?[3689]\d{3}[ .-]?\d{4}|[3689]\d{3}[ ]?\d{4})' + _NUMBER_TAIL)
_POSTAL = re.compile(r'(?i)\b(?:singapore|s)[ ]?\(?\d{6}\)?(?!\d)')
_UNIT = re.compile(r'(?<![\w/])#\d{1,3}-\d{1,5}[A-Z]?\b')
_BLOCK = re.compile(r'(?i)\bblk\.?[ ]?\d{1,4}[A-Z]?\b')
_STREET = re.compile(r'\b\d{1,4}[A-Z]?(?: [A-Z][a-z]+){1,4} (?:Street|St|Road|Rd|Avenue|Ave|Drive|Dr|Lane|Crescent|Close|Walk|Link|Rise|Terrace)\b(?: \d{1,2}\b)?')
_CONTENT_KEYS = ('messages', 'input', 'instructions', 'prompt')


def _luhn(digits):
    total = 0
    for index, digit in enumerate(reversed(digits)):
        value = int(digit) * (2 if index % 2 else 1)
        total += value - 9 if value > 9 else value
    return total % 10 == 0


def _card(match):
    digits = re.sub(r'\D', '', match.group())
    return '[CARD NUMBER]' if _luhn(digits) else match.group()


def contains_identity_number(text):
    """Return True when text holds a Singapore NRIC or FIN number."""
    return bool(IDENTITY_NUMBER.search(text or ''))


def mask_text(text):
    """Replace NRIC/FIN, email, phone, card, passport, date of birth and street address details with placeholders."""
    if not isinstance(text, str) or not text:
        return text
    text = IDENTITY_NUMBER.sub('[NRIC/FIN]', text)
    text = _EMAIL.sub('[EMAIL]', text)
    text = _LABELLED_DATE_OF_BIRTH.sub(lambda match: match.group(1) + match.group(2) + '[DATE OF BIRTH]', text)
    text = _LABELLED_PASSPORT.sub(lambda match: match.group(1) + match.group(2) + '[PASSPORT NUMBER]', text)
    text = _CARD.sub(_card, text)
    text = _PHONE.sub('[PHONE]', text)
    text = _POSTAL.sub('[POSTAL CODE]', text)
    text = _UNIT.sub('[UNIT]', text)
    text = _STREET.sub('[ADDRESS]', text)
    return _BLOCK.sub('[BLOCK]', text)


def mask_value(value):
    """Mask every string inside a JSON-like value, leaving keys and other types unchanged."""
    if isinstance(value, str):
        return mask_text(value)
    if isinstance(value, list):
        return [mask_value(item) for item in value]
    if isinstance(value, dict):
        return {key: mask_value(item) for key, item in value.items()}
    return value


def mask_model_payload(payload):
    """Mask the user-supplied content fields of a Chat Completions, Responses or Decisions request body."""
    if not isinstance(payload, dict):
        return payload
    return {key: mask_value(item) if key in _CONTENT_KEYS else item for key, item in payload.items()}
