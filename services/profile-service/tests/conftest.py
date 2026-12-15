from types import SimpleNamespace
import pytest
import requests


@pytest.fixture(autouse=True)
def isolated_development_environment(monkeypatch):
    monkeypatch.setenv('APP_ENV', 'development')
    for name in ('LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET', 'LINKEDIN_REDIRECT_URI', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURITY', 'SMTP_USERNAME', 'SMTP_PASSWORD', 'SMTP_FROM', 'OTP_HASH_SECRET'):
        monkeypatch.delenv(name, raising=False)
    for name in ('STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PREMIUM_PRICE_ID', 'STRIPE_APP_ORIGIN', 'STRIPE_WEEK_PRICE_ID'):
        monkeypatch.delenv(name, raising=False)


@pytest.fixture(autouse=True)
def assessment_notifications(monkeypatch):
    calls = []

    def post(_session, url, **kwargs):
        calls.append({'url': url, **kwargs})
        return SimpleNamespace(status_code=202)

    monkeypatch.setattr(requests.Session, 'post', post)
    return calls
