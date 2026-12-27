from copy import deepcopy
from datetime import timedelta
import logging
import smtplib
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
import pytest
from fastapi import HTTPException
from pymongo import ReturnDocument
from app.core.mail import MailSettings, SmtpMailer, _cli, code_email_bodies, mail_settings
from app.core.security import now
from app.repositories.expert_email import ExpertEmailRepository
from app.repositories.password_reset import PasswordResetRepository
from app.repositories.verification import VerificationRepository


def _matches(doc, query):
    for key, expected in query.items():
        if key == '$or':
            if not any(_matches(doc, branch) for branch in expected):
                return False
            continue
        present = key in doc
        value = doc.get(key)
        if isinstance(expected, dict):
            for op, operand in expected.items():
                if op == '$exists' and present != operand:
                    return False
                elif op == '$ne' and value == operand:
                    return False
                elif op == '$lt' and not (present and value < operand):
                    return False
                elif op == '$lte' and not (present and value <= operand):
                    return False
                elif op == '$gt' and not (present and value > operand):
                    return False
                elif op == '$gte' and not (present and value >= operand):
                    return False
        elif not present or value != expected:
            return False
    return True


def _apply_update(doc, update):
    for key, value in update.get('$set', {}).items():
        doc[key] = deepcopy(value)
    for key in update.get('$unset', {}):
        doc.pop(key, None)
    for key, delta in update.get('$inc', {}).items():
        doc[key] = doc.get(key, 0) + delta


class FakeCollection:
    def __init__(self):
        self.docs = []

    def create_index(self, *_args, **_kwargs):
        return None

    def insert_one(self, doc):
        self.docs.append(deepcopy(doc))

    def find_one(self, query, _projection=None):
        for doc in self.docs:
            if _matches(doc, query):
                return deepcopy(doc)
        return None

    def update_one(self, query, update, upsert=False):
        for doc in self.docs:
            if _matches(doc, query):
                _apply_update(doc, update)
                return SimpleNamespace(matched_count=1, modified_count=1)
        if upsert:
            created = {k: deepcopy(v) for k, v in query.items() if not k.startswith('$')}
            for key, value in update.get('$setOnInsert', {}).items():
                created.setdefault(key, deepcopy(value))
            _apply_update(created, update)
            self.docs.append(created)
            return SimpleNamespace(matched_count=0, modified_count=0)
        return SimpleNamespace(matched_count=0, modified_count=0)

    def find_one_and_update(self, query, update, return_document=ReturnDocument.BEFORE):
        for doc in self.docs:
            if _matches(doc, query):
                before = deepcopy(doc)
                _apply_update(doc, update)
                return before if return_document == ReturnDocument.BEFORE else deepcopy(doc)
        return None

    def find_one_and_replace(self, query, replacement, upsert=False):
        for idx, doc in enumerate(self.docs):
            if _matches(doc, query):
                before = deepcopy(doc)
                self.docs[idx] = deepcopy(replacement)
                return before
        if upsert:
            self.docs.append(deepcopy(replacement))
            return None
        return None

    def replace_one(self, query, replacement):
        for idx, doc in enumerate(self.docs):
            if _matches(doc, query):
                self.docs[idx] = deepcopy(replacement)
                return SimpleNamespace(matched_count=1)
        return SimpleNamespace(matched_count=0)

    def delete_one(self, query):
        for idx, doc in enumerate(self.docs):
            if _matches(doc, query):
                self.docs.pop(idx)
                return SimpleNamespace(deleted_count=1)
        return SimpleNamespace(deleted_count=0)


class FakeDatabase:
    def __init__(self):
        self.auth_flows = FakeCollection()
        self.auth_limits = FakeCollection()
        self.accounts = FakeCollection()
        self.password_resets = FakeCollection()
        self.expert_email_challenges = FakeCollection()


def test_mail_settings_trims_whitespace_normalizes_gmail_app_password_and_checks_ports(monkeypatch):
    monkeypatch.setenv('SMTP_HOST', ' smtp.gmail.com ')
    monkeypatch.setenv('SMTP_PORT', ' 587 ')
    monkeypatch.setenv('SMTP_SECURITY', ' STARTTLS ')
    monkeypatch.setenv('SMTP_FROM', ' elosupportsg@gmail.com ')
    monkeypatch.setenv('SMTP_USERNAME', ' elosupportsg@gmail.com ')
    monkeypatch.setenv('SMTP_PASSWORD', ' abcd efgh ijkl mnop ')
    parsed = mail_settings('production')
    assert parsed == MailSettings(
        host='smtp.gmail.com', port=587, security='starttls',
        username='elosupportsg@gmail.com', password='abcdefghijklmnop', sender='elosupportsg@gmail.com',
    )

    monkeypatch.setenv('SMTP_PORT', '465')
    with pytest.raises(RuntimeError, match='SMTP_PORT does not match SMTP_SECURITY'):
        mail_settings('production')

    monkeypatch.setenv('SMTP_SECURITY', 'ssl')
    assert mail_settings('production').port == 465

    monkeypatch.setenv('SMTP_PORT', '587')
    with pytest.raises(RuntimeError, match='SMTP_PORT does not match SMTP_SECURITY'):
        mail_settings('production')


def test_mail_settings_keeps_internal_spaces_for_non_gmail_passwords_and_rejects_blank_creds(monkeypatch):
    monkeypatch.setenv('SMTP_HOST', 'smtp.resend.com')
    monkeypatch.setenv('SMTP_PORT', '587')
    monkeypatch.setenv('SMTP_SECURITY', 'starttls')
    monkeypatch.setenv('SMTP_FROM', 'no-reply@mail.elocareers.com')
    monkeypatch.setenv('SMTP_USERNAME', 'resend')
    monkeypatch.setenv('SMTP_PASSWORD', ' synthetic key ')
    assert mail_settings('production').password == 'synthetic key'

    monkeypatch.setenv('SMTP_PASSWORD', '   ')
    with pytest.raises(RuntimeError, match='configured together'):
        mail_settings('production')


def test_otp_message_includes_deliverability_headers_and_multipart_body():
    import importlib.util
    from pathlib import Path

    settings = MailSettings(
        host='smtp.resend.com', port=587, security='starttls',
        username='resend', password='synthetic-password', sender='no-reply@mail.elocareers.com',
    )
    mailer = SmtpMailer(settings)
    sent = []

    fake_smtp = MagicMock()
    fake_smtp.__enter__.return_value = fake_smtp
    fake_smtp.send_message.side_effect = sent.append

    with patch('app.core.mail.smtplib.SMTP', return_value=fake_smtp):
        mailer.send_otp('user@example.test', '482913')

    assert len(sent) == 1
    msg = sent[0]
    assert msg['From'] == 'elo <no-reply@mail.elocareers.com>'
    assert msg['To'] == 'user@example.test'
    assert msg['Reply-To'] == 'elosupportsg@gmail.com'
    assert msg['Subject'] == 'Verify your elo account'
    assert msg['Auto-Submitted'] == 'auto-generated'
    assert msg['Date']
    assert msg['Message-ID'].endswith('@mail.elocareers.com>')
    assert msg.is_multipart()
    plain = msg.get_body(preferencelist=('plain',)).get_content()
    html = msg.get_body(preferencelist=('html',)).get_content()
    assert 'Your elo verification code is: 482913' in plain
    assert '482913' in html

    inbox_path = Path(__file__).resolve().parents[3] / 'infrastructure/testing/gmail_test_inbox.py'
    spec = importlib.util.spec_from_file_location('gmail_test_inbox', inbox_path)
    inbox_mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(inbox_mod)
    assert inbox_mod.verification_code(msg.as_bytes(), 'no-reply@mail.elocareers.com', 'user@example.test') == '482913'


def test_admin_reset_code_is_selectable_as_one_value():
    plain, html = code_email_bodies('Admin password reset', '001234')

    assert 'Your elo Admin password reset code is: 001234' in plain
    assert 'user-select:all;' in html
    assert '>001234</span>' in html
    assert 'choose Copy' in html
    for body in (plain, html):
        assert body.count('001234') == 1
        assert '10 minutes' in body


def test_mailer_retries_disconnect_once_and_logs_failures_without_secrets(caplog):
    settings = MailSettings(
        host='smtp.resend.com', port=587, security='starttls',
        username='resend', password='top-secret-password', sender='no-reply@mail.elocareers.com',
    )
    mailer = SmtpMailer(settings)

    first = MagicMock()
    first.__enter__.return_value = first
    first.send_message.side_effect = smtplib.SMTPServerDisconnected('dropped')
    second = MagicMock()
    second.__enter__.return_value = second

    with patch('app.core.mail.smtplib.SMTP', side_effect=[first, second]):
        mailer.send_otp('recipient@example.test', '654321')
    assert second.send_message.call_count == 1

    failing = MagicMock()
    failing.__enter__.return_value = failing
    failing.login.side_effect = smtplib.SMTPAuthenticationError(535, b'5.7.8 Bad credentials')

    with caplog.at_level(logging.WARNING, logger='app.core.mail'):
        with patch('app.core.mail.smtplib.SMTP', return_value=failing):
            with pytest.raises(HTTPException) as exc:
                mailer.send_otp('recipient@example.test', '654321')
    assert exc.value.status_code == 503
    assert 'SMTPAuthenticationError' in caplog.text
    assert 'smtp_code=535' in caplog.text
    assert 'host=smtp.resend.com' in caplog.text
    assert 'top-secret-password' not in caplog.text
    assert '654321' not in caplog.text
    assert 'recipient@example.test' not in caplog.text


def test_mail_cli_check_reports_ok_and_hides_secrets_on_failure(monkeypatch, capsys):
    monkeypatch.setenv('APP_ENV', 'production')
    monkeypatch.setenv('SMTP_HOST', 'smtp.resend.com')
    monkeypatch.setenv('SMTP_PORT', '587')
    monkeypatch.setenv('SMTP_SECURITY', 'starttls')
    monkeypatch.setenv('SMTP_FROM', 'no-reply@mail.elocareers.com')
    monkeypatch.setenv('SMTP_USERNAME', 'resend')
    monkeypatch.setenv('SMTP_PASSWORD', 'secret-token-value')

    ok_smtp = MagicMock()
    ok_smtp.__enter__.return_value = ok_smtp
    ok_smtp.noop.return_value = (250, b'OK')
    with patch('app.core.mail.smtplib.SMTP', return_value=ok_smtp):
        assert _cli(['--check']) == 0
    assert 'SMTP OK (host=smtp.resend.com, port=587, security=starttls, noop=250).' in capsys.readouterr().out

    ok_smtp.noop.return_value = (500, b'secret-token-value rejected')
    with patch('app.core.mail.smtplib.SMTP', return_value=ok_smtp):
        assert _cli(['--check']) == 1
    result = capsys.readouterr()
    assert 'SMTP OK' not in result.out and 'smtp_code=500' in result.err
    assert 'secret-token-value' not in result.err

    bad_smtp = MagicMock()
    bad_smtp.__enter__.return_value = bad_smtp
    bad_smtp.login.side_effect = smtplib.SMTPAuthenticationError(535, b'secret-token-value rejected')
    with patch('app.core.mail.smtplib.SMTP', return_value=bad_smtp):
        assert _cli(['--check']) == 1
    err = capsys.readouterr().err
    assert 'SMTPAuthenticationError' in err
    assert 'smtp_code=535' in err
    assert 'secret-token-value' not in err


def test_failed_otp_sends_do_not_burn_quota_and_failed_resend_preserves_valid_code():
    db = FakeDatabase()
    repo = VerificationRepository(db)
    settings = SimpleNamespace(otp_secret='0' * 64)
    account = {'id': 'acc-1', 'email': 'user@example.test', 'email_verified': False}
    flow_doc = {'_id': 'flow-1', 'attempt': 'att-1', 'status': 'pending'}
    db.auth_flows.insert_one(flow_doc)

    broken_mailer = MagicMock()
    broken_mailer.send_otp.side_effect = HTTPException(503, 'We couldn’t send your email right now. Try again in a few minutes.')

    for _ in range(6):
        with pytest.raises(HTTPException) as exc:
            repo.send(db.auth_flows.find_one({'_id': 'flow-1'}), account, settings, broken_mailer)
        assert exc.value.status_code == 503

    sent_codes = []
    working_mailer = MagicMock()
    working_mailer.send_otp.side_effect = lambda _email, code: sent_codes.append(code)
    first = repo.send(db.auth_flows.find_one({'_id': 'flow-1'}), account, settings, working_mailer)
    assert len(sent_codes) == 1

    db.auth_flows.update_one({'_id': 'flow-1'}, {'$set': {'resend_at': now() - timedelta(seconds=1)}})
    with pytest.raises(HTTPException) as exc:
        repo.send(db.auth_flows.find_one({'_id': 'flow-1'}), account, settings, broken_mailer, resend=True)
    assert exc.value.status_code == 503

    restored = db.auth_flows.find_one({'_id': 'flow-1'})
    assert restored['challenge_id'] == first['challenge_id']
    assert restored['delivery'] == 'sent'

    consumed = repo.consume(
        SimpleNamespace(challenge_id=first['challenge_id'], code=sent_codes[0], session_token='tok' * 16),
        restored, account, settings,
    )
    assert consumed['otp_verified'] is True


def test_password_reset_and_expert_email_release_quota_on_transport_503():
    db = FakeDatabase()
    verification = VerificationRepository(db)
    settings = SimpleNamespace(otp_secret='0' * 64, mode='email')
    db.accounts.insert_one({
        'id': 'acc-1', 'identity': 'email:user@example.test',
        'email_verified': True, 'password_hash': 'hashed',
    })

    broken = MagicMock()
    broken.send_password_reset.side_effect = HTTPException(503, 'We couldn’t send your email right now. Try again in a few minutes.')
    broken.send_expert_email_code.side_effect = HTTPException(503, 'We couldn’t send your email right now. Try again in a few minutes.')

    reset_repo = PasswordResetRepository(db, verification)
    for _ in range(6):
        with pytest.raises(HTTPException) as exc:
            reset_repo.request('user@example.test', settings, broken)
        assert exc.value.status_code == 503

    expert_repo = ExpertEmailRepository(db, verification)
    for _ in range(6):
        with pytest.raises(HTTPException) as exc:
            expert_repo.send('acc-1', SimpleNamespace(verification_id='ver-1', email='work@example.test'), settings, broken)
        assert exc.value.status_code == 503
