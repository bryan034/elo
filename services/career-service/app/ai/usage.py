"""Approximate request-size diagnostics."""
import json
import tiktoken

def input_tokens(payload):
    content={key:payload[key] for key in ('messages','instructions','input','response_format','tools') if key in payload}
    text=json.dumps(content,ensure_ascii=False,separators=(',',':'))
    return text_tokens(text)


def text_tokens(text):
    return len(tiktoken.get_encoding('o200k_harmony').encode(text, disallowed_special=()))
