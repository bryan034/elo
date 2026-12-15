from time import time
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import HTTPException

from app.core.auth import auth_settings
from app.core.linkedin import LinkedInSettings, verify_linkedin

CONFIG = LinkedInSettings('synthetic-client', 'synthetic-secret', 'https://elo.example.test/linkedin-oauth.html')
MEMBER = {'sub': 'synthetic-subject', 'name': 'Synthetic Member', 'email': 'member@example.test', 'email_verified': True}


@pytest.fixture(scope='module')
def signing_key():
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


def signed(key, **updates):
    payload = {'iss': 'https://www.linkedin.com/oauth', 'aud': CONFIG.client_id, 'exp': int(time()) + 60,
               'iat': int(time()), **MEMBER, 'picture': 'unused', **updates}
    return jwt.encode({k: v for k, v in payload.items() if v is not None}, key, algorithm='RS256', headers={'kid': 'test'})


@pytest.fixture
def exchange(signing_key):
    with patch('app.core.linkedin.httpx.Client') as client, patch('app.core.linkedin.KEYS.get_signing_key_from_jwt') as jwk:
        jwk.return_value = SimpleNamespace(key=signing_key.public_key())
        yield client.return_value.__enter__.return_value


def test_configuration_and_minimal_scopes(monkeypatch):
    monkeypatch.setenv('AUTH_MODE', 'email')
    assert auth_settings().linkedin is None
    monkeypatch.setenv('LINKEDIN_CLIENT_ID', CONFIG.client_id)
    with pytest.raises(RuntimeError):
        auth_settings()
    monkeypatch.setenv('LINKEDIN_CLIENT_SECRET', CONFIG.client_secret)
    for bad in ('http://example.test/linkedin-oauth.html', 'https://elo.example.test/other', CONFIG.redirect_uri + '?to=other'):
        monkeypatch.setenv('LINKEDIN_REDIRECT_URI', bad)
        with pytest.raises(RuntimeError):
            auth_settings()
    monkeypatch.setenv('LINKEDIN_REDIRECT_URI', CONFIG.redirect_uri)
    assert auth_settings().linkedin == CONFIG
    url = CONFIG.authorization_url('state')
    assert CONFIG.client_secret not in url
    assert parse_qs(urlsplit(url).query) == {'scope': ['openid profile email'], 'response_type': ['code'],
                                             'client_id': [CONFIG.client_id], 'redirect_uri': [CONFIG.redirect_uri],
                                             'state': ['state']}
    monkeypatch.setenv('AUTH_MODE', 'local_test')
    assert auth_settings().linkedin is None


def test_signed_token_returns_only_identity_claims(exchange, signing_key):
    exchange.post.return_value.json.return_value = {'access_token': 'synthetic-access', 'id_token': signed(signing_key)}
    assert verify_linkedin('single-use-code', CONFIG) == MEMBER
    exchange.post.assert_called_once_with('https://www.linkedin.com/oauth/v2/accessToken', data={
        'grant_type': 'authorization_code', 'client_id': CONFIG.client_id, 'client_secret': CONFIG.client_secret,
        'redirect_uri': CONFIG.redirect_uri, 'code': 'single-use-code'})
    exchange.get.assert_not_called()


@pytest.mark.parametrize('updates', [
    {'iss': 'https://www.linkedin.com.invalid'}, {'aud': 'other'}, {'azp': 'other'}, {'exp': 1},
    {'iat': int(time()) + 300}, {'iat': None}, {'sub': None}, {'at_hash': 'wrong'},
])
def test_invalid_id_token_never_uses_userinfo(exchange, signing_key, updates):
    exchange.post.return_value.json.return_value = {'access_token': 'synthetic-access', 'id_token': signed(signing_key, **updates)}
    with pytest.raises(HTTPException) as error:
        verify_linkedin('single-use-code', CONFIG)
    assert error.value.status_code == 401
    exchange.get.assert_not_called()


def test_signature_and_network_errors_are_safe(exchange):
    exchange.post.return_value.json.return_value = {'access_token': 'synthetic-access', 'id_token': signed(rsa.generate_private_key(public_exponent=65537, key_size=2048))}
    with pytest.raises(HTTPException) as error:
        verify_linkedin('single-use-code', CONFIG)
    assert error.value.status_code == 401
    exchange.post.side_effect = httpx.TimeoutException('sensitive details')
    with pytest.raises(HTTPException) as error:
        verify_linkedin('single-use-code', CONFIG)
    assert error.value.status_code == 503 and 'sensitive' not in error.value.detail


def test_missing_optional_claims_use_only_matching_member(exchange, signing_key):
    token = signed(signing_key, iss='https://www.linkedin.com', email=None, email_verified=None, name=None)
    exchange.post.return_value.json.return_value = {'id_token': token, 'access_token': 'synthetic-access'}
    exchange.get.return_value.json.return_value = {**MEMBER, 'picture': 'ignored'}
    assert verify_linkedin('code', CONFIG) == MEMBER
    exchange.get.assert_called_once_with('https://api.linkedin.com/v2/userinfo', headers={'Authorization': 'Bearer synthetic-access'})
    exchange.get.return_value.json.return_value = {**MEMBER, 'sub': 'other-subject'}
    with pytest.raises(HTTPException) as error:
        verify_linkedin('code', CONFIG)
    assert error.value.status_code == 401
