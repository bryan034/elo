import os
import re

from elo_shared.pii import mask_text

from app.schemas.product_feedback import FeedbackReceipt, plain_text


SEPARATOR = r'\s*(?:is\b\s*)?[:=]?\s*'
SECRET_VALUE = r"""(?:"[^"\r\n]*"|'[^'\r\n]*'|\S+)"""


def enabled():
    required = {'APP_ENV': 'development', 'AUTH_MODE': 'local_test', 'ELO_SYNTHETIC_TEST_FIXTURES': '1',
                'STRIPE_PAYMENTS_ENABLED': 'false', 'PRODUCT_FEEDBACK_ENABLED': '1'}
    return all(os.getenv(name) == value for name, value in required.items())


def redact(text):
    text = plain_text(text)
    text = re.sub(r'(?i)\b(?:authorization|(?:set-)?cookie)\s*:\s*[^\n\r]+', '[CREDENTIAL]', text)
    text = re.sub(r'(?i)(?:\b(?:(?:otp|2fa)(?: code)?|verification code|login code|one[ -]time (?:code|pin))\b|验证码)'
                  + SEPARATOR + r'["\x27]?\d(?:[ -]?\d){3,9}(?!\d)', '[CREDENTIAL]', text)
    text = re.sub(r'(?i)(?<!\[)\bpassword\b' + SEPARATOR + SECRET_VALUE, '[PASSWORD]', text)
    text = re.sub(r'(?i)\b(?:access[_ -]?token|refresh[_ -]?token|session[_ -]?(?:id|token|cookie)|elo_session)\b'
                  r'(?:\s+is\b(?:\s*[:=])?|\s*[:=])\s*' + SECRET_VALUE, '[CREDENTIAL]', text)
    text = re.sub(r'(?i)(?:https?://|www\.)\S+|\bsk-[\w-]{8,}', '[REDACTED]', text)
    text = re.sub(r'(?i)\b(?:bearer|api[_ -]?key|secret|token)\b' + SEPARATOR + SECRET_VALUE, '[REDACTED]', text)
    masked = mask_text(text)
    return masked if len(masked) <= 2000 else masked[:1989] + ' [REDACTED]'


def submit(repo, owner, command, *, source='settings', at=None, screening=None):
    receipt = repo.receive(owner, command, redact(command.text), source, at, screening=screening)
    return FeedbackReceipt(receipt_id=receipt)
