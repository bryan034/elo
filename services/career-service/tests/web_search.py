"""Synthetic OpenAI Responses API bodies for native web search."""
import re

LINK = re.compile(r'\[[^\[\]]*\]\((https?://[^)]+)\)')


def citation(url, title=None, start=0, end=1):
    return {'type': 'url_citation', 'url': url, 'title': title, 'start_index': start, 'end_index': end}


def cited(text, titles=None):
    """One url_citation per distinct markdown link URL, spanning its first link, as the provider annotates them."""
    titles = titles or {}
    notes = {}
    for match in LINK.finditer(text):
        notes.setdefault(match.group(1), citation(match.group(1), titles.get(match.group(1)), match.start(), match.end()))
    return list(notes.values())


def response(text='', annotations=None, *, status='completed', usage=None):
    return {'id': 'resp_synthetic', 'object': 'response', 'model': 'gpt-6-luna', 'status': status, 'error': None,
            'output': [{'type': 'web_search_call', 'id': 'ws_synthetic', 'status': 'completed'},
                       {'type': 'message', 'role': 'assistant', 'content': [{'type': 'output_text', 'text': text,
                        'annotations': cited(text) if annotations is None else annotations}]}],
            'usage': usage or {'input_tokens': 10, 'output_tokens': 20, 'total_tokens': 30}}
