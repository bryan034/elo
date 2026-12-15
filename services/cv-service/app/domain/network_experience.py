"""Owner-only drafts from the selected CV's effective work history."""
import re
import unicodedata

from app.domain.capabilities import effective_items
from app.schemas.cv import date_bounds


_CONTACT = re.compile(
    r'@|https?://|www\.|\b[\w-]+\.(?:com|net|org|sg|io|me|co|dev|app|info)\b|'
    r'\b\w+\s*(?:\[at\]|\(at\)| at )\s*[\w.-]+\s*(?:\[dot\]|\(dot\)| dot )\s*\w+\b|'
    r'\b(?:e-?mail|tel|mobile|phone|whatsapp|linkedin|address|contact)\s*[:=]|'
    r'\b(?:singapore|sg)\s*\d{6}\b|#\d{1,3}-\d{1,5}\b|'
    r'\b\d+\w?\s+(?:[\w-]+\s+){0,4}(?:street|road|avenue|lane|drive|st|rd|ave)\b|'
    r'\d(?:[\s.()+/–—-]*\d){6}', re.IGNORECASE)
_ROLE_SEPARATOR = re.compile(r'\s+(?:at|[|–—-])\s+', re.IGNORECASE)


def _clean(value, limit):
    text = unicodedata.normalize('NFKC', value or '')
    lines = []
    for line in text.splitlines():
        line = ' '.join(''.join(c for c in line if c.isprintable() or c.isspace()).split())
        if line and not _CONTACT.search(line):
            lines.append(line)
    result = ' '.join(lines)
    return '' if _CONTACT.search(result) else result[:limit].rstrip()


def _dates(item):
    start, end = item.get('start_date'), item.get('end_date')
    try:
        date_bounds(start)
        date_bounds(end)
    except ValueError:
        return ''
    return ' – '.join(filter(None, (start, 'Present' if item.get('ongoing') else end)))


def suggestions(repository, owner):
    selected = repository.selection(owner)['selected_cv_id']
    document = repository.get(owner, selected) if selected else None
    if not document or document['operation']['status'] != 'ready' or document.get('candidate'):
        return []
    results = []
    for item in effective_items(document):
        if item['kind'] != 'experience' or item['removed'] or item.get('validation_issue'):
            continue
        title = _clean(item['title'], 200)
        parts = _ROLE_SEPARATOR.split(title, maxsplit=1)
        role, company = parts[0], parts[1] if len(parts) > 1 else ''
        if 'title' not in document.get('overlays', {}).get(item['id'], {}):
            role = item.get('role') or role
            company = item.get('company') or company
        role = _clean(role, 120)
        if role:
            results.append({'role': role, 'company': _clean(company, 120), 'dates': _dates(item),
                            'description': _clean(item['description'], 1000)})
    return results
