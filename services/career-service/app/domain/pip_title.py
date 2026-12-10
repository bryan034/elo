import re

TITLE_LIMIT = 60
LEADING_FILLERS = re.compile(r'^(?:(?:' + '|'.join((
    'please', 'kindly', r'(?:can|could|would) you', r'help me(?: to)?',
    r"i(?: want| need|['’]d like| would like) to", r'how (?:do|can|should) i',
)) + r')\b[\s,]*)+', re.IGNORECASE)


def capped(title):
    text = ' '.join(title.split())
    if len(text) <= TITLE_LIMIT:
        return text
    head = text[:TITLE_LIMIT + 1]
    cut = head.rsplit(' ', 1)[0] if ' ' in head else head[:TITLE_LIMIT]
    return cut.rstrip(' ,;:-') or cut


def derived_title(message):
    asked = LEADING_FILLERS.sub('', ' '.join(message.split()))
    task = ' '.join(re.sub(r'\bmy\b', '', asked, flags=re.IGNORECASE).split()).rstrip(' ?.!,;:')
    text = task or ' '.join(message.split())
    return capped(text[0].upper() + text[1:])


def chat_title(suggested, message):
    return capped(suggested or '') or derived_title(message)
