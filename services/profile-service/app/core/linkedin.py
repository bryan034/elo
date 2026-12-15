import os
from base64 import urlsafe_b64encode
from dataclasses import dataclass, field, replace
from hashlib import sha256
from secrets import compare_digest
from urllib.parse import urlencode, urlsplit, urlunsplit

import httpx
import jwt
from fastapi import HTTPException

KEYS = jwt.PyJWKClient('https://www.linkedin.com/oauth/openid/jwks', timeout=5)
ISSUERS = ('https://www.linkedin.com/oauth', 'https://www.linkedin.com')


@dataclass(frozen=True)
class LinkedInSettings:
    client_id: str
    client_secret: str = field(repr=False)
    redirect_uri: str

    def authorization_url(self, state):
        return 'https://www.linkedin.com/oauth/v2/authorization?' + urlencode({
            'response_type': 'code', 'client_id': self.client_id, 'redirect_uri': self.redirect_uri,
            'scope': 'openid profile email', 'state': state,
        })


def linkedin_settings(environment):
    client_id, secret, redirect = (os.getenv(key, '').strip() for key in (
        'LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET', 'LINKEDIN_REDIRECT_URI'))
    if not any((client_id, secret, redirect)):
        return None
    if not all((client_id, secret, redirect)):
        raise RuntimeError('Set LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET and LINKEDIN_REDIRECT_URI together.')
    uri = urlsplit(redirect)
    local = environment == 'development' and uri.hostname in ('127.0.0.1', 'localhost') and uri.scheme == 'http'
    if (not uri.hostname or uri.username is not None or uri.query or uri.fragment or '\\' in redirect
        or uri.path != '/linkedin-oauth.html' or (uri.scheme != 'https' and not local)):
        raise RuntimeError('LINKEDIN_REDIRECT_URI must be the HTTPS elo origin followed by /linkedin-oauth.html.')
    return LinkedInSettings(client_id, secret, redirect)


LOOPBACK = ('127.0.0.1', 'localhost')


def for_browser_host(settings, environment, host):
    uri = urlsplit(settings.redirect_uri)
    browser = urlsplit('//' + (host or '')).hostname
    if environment != 'development' or uri.hostname not in LOOPBACK or browser not in LOOPBACK or browser == uri.hostname:
        return settings
    port = f':{uri.port}' if uri.port else ''
    return replace(settings, redirect_uri=urlunsplit((uri.scheme, browser + port, uri.path, '', '')))


def verify_linkedin(code, settings):
    try:
        with httpx.Client(timeout=8, trust_env=False) as client:
            response = client.post('https://www.linkedin.com/oauth/v2/accessToken', data={
                'grant_type': 'authorization_code', 'code': code, 'client_id': settings.client_id,
                'client_secret': settings.client_secret, 'redirect_uri': settings.redirect_uri,
            })
            if response.status_code in (400, 401):
                raise ValueError
            response.raise_for_status()
            tokens = response.json()
            token = tokens['id_token']
            if not isinstance(token, str) or len(token) > 12000:
                raise ValueError
            key = KEYS.get_signing_key_from_jwt(token)
            claims = jwt.decode(token, key.key, algorithms=['RS256'], audience=settings.client_id, issuer=ISSUERS,
                                options={'require': ['exp', 'iat', 'sub'], 'strict_aud': True})
            if claims.get('azp', settings.client_id) != settings.client_id:
                raise ValueError
            access = tokens['access_token']
            if not isinstance(access, str) or not access:
                raise ValueError
            if 'at_hash' in claims:
                expected = urlsafe_b64encode(sha256(access.encode('ascii')).digest()[:16]).rstrip(b'=').decode('ascii')
                if not compare_digest(claims['at_hash'], expected):
                    raise ValueError
            if 'email' not in claims or 'email_verified' not in claims or 'name' not in claims:
                info = client.get('https://api.linkedin.com/v2/userinfo', headers={'Authorization': 'Bearer ' + access})
                info.raise_for_status()
                member = info.json()
                if member['sub'] != claims['sub']:
                    raise ValueError
                if 'email' not in claims or 'email_verified' not in claims:
                    if ('email' in claims and claims['email'] != member.get('email')) or claims.get('email_verified', True) is not True:
                        raise ValueError
                    claims.update(email=member.get('email'), email_verified=member.get('email_verified'))
                claims.setdefault('name', member.get('name'))
            return {key: claims.get(key) for key in ('sub', 'email', 'email_verified', 'name')}
    except (httpx.HTTPError, jwt.PyJWKClientConnectionError):
        raise HTTPException(503, 'We couldn’t reach LinkedIn. Try again or use email.') from None
    except (jwt.PyJWTError, KeyError, ValueError, TypeError, AttributeError, OverflowError):
        raise HTTPException(401, 'LinkedIn sign-in didn’t work. Try again or use email.') from None
