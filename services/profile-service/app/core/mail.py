"""SMTP transport for account email."""
import argparse
import logging
import os
import smtplib
import ssl
import sys
from contextlib import contextmanager
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
from html import escape
from email_validator import validate_email, EmailNotValidError
from fastapi import HTTPException

logger = logging.getLogger(__name__)
SENDER_NAME = 'elo'
SUPPORT_EMAIL = 'elosupportsg@gmail.com'
MAIL_UNAVAILABLE = 'We couldn’t send your email right now. Try again in a few minutes.'


def normalize_email(value):
    try:
        return validate_email(value, check_deliverability=False, test_environment=True).normalized.casefold()
    except (EmailNotValidError, TypeError) as exc:
        raise ValueError('Enter a valid email address.') from exc


def normalize_work_email(value):
    try:
        email = normalize_email(value.strip())
    except ValueError as exc:
        raise HTTPException(422, 'Enter a valid email address.') from exc
    return email


@dataclass(frozen=True)
class MailSettings:
    host: str
    port: int
    security: str
    username: str
    password: str
    sender: str


def mail_settings(environment):
    host = os.getenv('SMTP_HOST', 'localhost' if environment == 'development' else '').strip()
    security = os.getenv('SMTP_SECURITY', 'plain' if environment == 'development' else 'starttls').strip().casefold()
    if security not in {'plain', 'starttls', 'ssl'}:
        raise RuntimeError('SMTP_SECURITY must be plain, starttls or ssl.')
    try:
        port = int(os.getenv('SMTP_PORT', '1025' if environment == 'development' else '587').strip())
        if not 1 <= port <= 65535:
            raise ValueError
        sender = normalize_email(os.getenv('SMTP_FROM', 'no-reply@elo.test' if environment == 'development' else '').strip())
    except ValueError as exc:
        raise RuntimeError('Set a valid SMTP_PORT and SMTP_FROM.') from exc
    if (security == 'starttls' and port == 465) or (security == 'ssl' and port == 587):
        raise RuntimeError('SMTP_PORT does not match SMTP_SECURITY (use 587 with starttls or 465 with ssl).')
    username = os.getenv('SMTP_USERNAME', '').strip()
    password = os.getenv('SMTP_PASSWORD', '').strip()
    if host.casefold() == 'smtp.gmail.com':
        password = ''.join(password.split())
    if bool(username) != bool(password):
        raise RuntimeError('SMTP_USERNAME and SMTP_PASSWORD must be configured together.')
    if host.casefold() == 'smtp.gmail.com' and (not username or security == 'plain'):
        raise RuntimeError('Gmail requires an App Password, SMTP_USERNAME and encrypted SMTP, including in development.')
    if environment == 'production' and (not host or not username or security == 'plain' or host in {'localhost', '127.0.0.1'}):
        raise RuntimeError('Production requires an external SMTP host, authentication and encrypted SMTP.')
    return MailSettings(host, port, security, username, password, sender)


def code_email_bodies(purpose, code):
    text = (
        f'Your elo {purpose} code is: {code}\n\n'
        'Enter this one-time code in elo within 10 minutes.\n\n'
        'If you did not request this code, you can ignore this email.\n'
        f'Need help? Contact {SUPPORT_EMAIL}.'
    )
    safe_purpose = escape(purpose)
    safe_code = escape(code)
    html = (
        '<!doctype html><html lang="en"><body style="margin:0;padding:24px;background:#f7f7f5;'
        'font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;color:#1f2933;">'
        '<div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;'
        'border-radius:12px;padding:28px;">'
        '<p style="margin:0 0 12px;font-size:14px;font-weight:600;letter-spacing:0.02em;color:#4b5563;">elo</p>'
        f'<p style="margin:0 0 16px;font-size:15px;line-height:1.5;">Your elo {safe_purpose} code is:</p>'
        '<div style="margin:0 0 18px;padding:14px 18px;background:#f3f4f6;border-radius:8px;'
        'font-size:28px;font-weight:700;letter-spacing:0.22em;text-align:center;color:#111827;">'
        '<span style="display:inline-block;white-space:nowrap;-webkit-user-select:all;user-select:all;">'
        f'{safe_code}</span></div>'
        '<p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#374151;">'
        'To copy the code, double-click it or press and hold it, then choose Copy.</p>'
        '<p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#374151;">'
        'Enter this one-time code in elo within 10 minutes.</p>'
        '<p style="margin:0;font-size:13px;line-height:1.5;color:#6b7280;">'
        'If you did not request this code, you can ignore this email. '
        f'Need help? Reply to this email or contact {SUPPORT_EMAIL}.</p>'
        '</div></body></html>'
    )
    return text, html


class SmtpMailer:
    def __init__(self, settings):
        self.settings = settings

    def send_otp(self, destination, code):
        self.send_code(destination, code, subject='Verify your elo account', purpose='verification')

    def send_password_reset(self, destination, code):
        self.send_code(destination, code, subject='Your elo password reset code', purpose='password reset')

    def send_expert_email_code(self, destination, code):
        self.send_code(destination, code, subject='Verify your email for your elo expert application',
                       purpose='expert application')

    def send_code(self, destination, code, *, subject, purpose):
        text, html = code_email_bodies(purpose, code)
        self.send_message(destination, subject, text, html=html, purpose=purpose)

    def build_message(self, destination, subject, content, *, html=None):
        settings = self.settings
        sender_domain = settings.sender.split('@', 1)[1]
        message = EmailMessage()
        message['From'] = formataddr((SENDER_NAME, settings.sender))
        message['To'] = destination
        message['Reply-To'] = SUPPORT_EMAIL
        message['Subject'] = subject
        message['Date'] = formatdate(localtime=False)
        message['Message-ID'] = make_msgid(domain=sender_domain)
        message['Auto-Submitted'] = 'auto-generated'
        message.set_content(content)
        if html:
            message.add_alternative(html, subtype='html')
        return message

    @contextmanager
    def _open(self):
        settings = self.settings
        transport = smtplib.SMTP_SSL if settings.security == 'ssl' else smtplib.SMTP
        options = {'context': ssl.create_default_context()} if settings.security == 'ssl' else {}
        with transport(settings.host, settings.port, timeout=10, **options) as smtp:
            if settings.security == 'starttls':
                smtp.starttls(context=ssl.create_default_context())
            if settings.username:
                smtp.login(settings.username, settings.password)
            yield smtp

    def _deliver(self, message):
        for attempt in range(2):
            try:
                with self._open() as smtp:
                    smtp.send_message(message)
                return
            except smtplib.SMTPServerDisconnected:
                if attempt == 1:
                    raise

    def _log_failure(self, purpose, exc):
        settings = self.settings
        logger.warning(
            'Account email delivery failed (%s, purpose=%s, host=%s, port=%s, security=%s, smtp_code=%s).',
            type(exc).__name__, purpose, settings.host, settings.port, settings.security,
            getattr(exc, 'smtp_code', None),
        )

    def check_connection(self):
        with self._open() as smtp:
            return smtp.noop()

    def send_message(self, destination, subject, content, *, html=None, purpose='account'):
        settings = self.settings
        if not settings.host:
            logger.warning('Account email skipped because SMTP_HOST is empty (purpose=%s).', purpose)
            raise HTTPException(503, MAIL_UNAVAILABLE)
        message = self.build_message(destination, subject, content, html=html)
        try:
            self._deliver(message)
        except smtplib.SMTPRecipientsRefused as exc:
            self._log_failure(purpose, exc)
            raise HTTPException(503, 'We couldn’t send an email to that address. Check it’s typed correctly.') from exc
        except (smtplib.SMTPException, ssl.SSLError, OSError) as exc:
            self._log_failure(purpose, exc)
            raise HTTPException(503, MAIL_UNAVAILABLE) from exc


def _cli(argv=None):
    parser = argparse.ArgumentParser(description='Verify configured SMTP connectivity without sending mail.')
    parser.add_argument('--check', action='store_true', help='Connect, negotiate TLS, authenticate, and run NOOP.')
    args = parser.parse_args(argv)
    if not args.check:
        parser.print_help()
        return 2
    environment = os.getenv('APP_ENV', 'production').strip() or 'production'
    try:
        settings = mail_settings(environment)
        code, _ = SmtpMailer(settings).check_connection()
        if not 200 <= code < 300:
            raise smtplib.SMTPResponseException(code, b'NOOP failed')
    except Exception as exc:
        print(
            f'SMTP check failed ({type(exc).__name__}, smtp_code={getattr(exc, "smtp_code", None)}).',
            file=sys.stderr,
        )
        return 1
    print(f'SMTP OK (host={settings.host}, port={settings.port}, security={settings.security}, noop={code}).')
    return 0


if __name__ == '__main__':
    raise SystemExit(_cli())
