import os
from uuid import UUID

import httpx
from fastapi import HTTPException
from pydantic import ValidationError
from app.schemas.admin import BrowserErrors, Identity, Performance, Traffic, UmamiStatus

from app.clients.waitlist import WAITLIST_ERRORS
from app.schemas.analytics import Overview, Requests
from app.schemas.accounts import Done
from app.schemas.premium_access import Directory
from app.schemas.records import UserRecords, UserResults


def profile(client, path, *, params=None, body=None):
    try:
        result = client.request('POST' if body else 'GET', 'http://profile-service:8000/internal/v1/profile/admin/' + path,
                                params=params, json=body, timeout=30, headers={'X-Admin-Token': os.environ['ADMIN_INTERNAL_TOKEN']})
        if path in {'users', 'records'} and result.status_code >= 400:
            raise HTTPException(503, 'Records unavailable. Check the account and service access, then retry.')
        if result.status_code == 503 and path in {'requests', 'grant'}:
            try:
                detail = result.json().get('detail')
            except (ValueError, AttributeError):
                detail = None
            if detail in WAITLIST_ERRORS.values():
                raise HTTPException(503, detail)
            raise HTTPException(503, 'Waitlist unavailable. Check Profile and refresh.')
        if path == 'premium-change' and result.status_code == 409:
            if body['action'] == 'add_email':
                raise HTTPException(409, 'This address already has an email grant.')
            if body['action'] == 'add':
                raise HTTPException(409, 'This domain already has Premium access.')
            raise HTTPException(409, 'Access changed. Refresh and check before retrying.')
        if result.status_code == 409:
            if body and 'email' in body:
                raise HTTPException(409, 'No eligible submitted waitlist form for this account.')
            raise HTTPException(409, 'This request has changed or is ineligible. Refresh and try again.')
        if result.status_code == 422:
            raise HTTPException(422, 'Check the date and request details.')
        result.raise_for_status()
        return {'identity': Identity, 'overview': Overview, 'requests': Requests, 'grant': Done,
                'premium': Directory, 'premium-change': Done, 'users': UserResults, 'records': UserRecords}[path].model_validate_json(result.content)
    except (httpx.HTTPError, ValidationError) as exc:
        raise HTTPException(503, 'Profile is unavailable. Refresh before retrying.') from exc


def traffic(client, overview, *, all_time=False) -> tuple[Traffic | None, UmamiStatus]:
    try:
        website = UUID(os.getenv('UMAMI_WEBSITE_ID', '').strip())
    except ValueError:
        return None, 'website'

    token = os.getenv('UMAMI_REPORT_API_KEY', '').strip()
    try:
        if not token:
            username = os.getenv('UMAMI_REPORT_USER', '').strip()
            password = os.getenv('UMAMI_REPORT_PASSWORD')
            if not username or not password:
                return None, 'credentials'
            auth = client.post('http://umami:3000/api/auth/login', json={'username': username, 'password': password})
            if auth.status_code in (400, 401, 403):
                return None, 'login'
            data = auth.raise_for_status().json()
            if not isinstance(data, dict):
                return None, 'invalid_report'
            if data.get('requiresTwoFactor'):
                return None, 'two_factor'
            token = data.get('token')
        if not isinstance(token, str) or not token.isascii() or not token.isprintable() or not token:
            return None, 'login'

        params = {'startAt': 0 if all_time else int(overview.start.timestamp() * 1000), 'endAt': int(overview.end.timestamp() * 1000)}

        def stats(path, schema):
            report = client.get(f'http://umami:3000/api/websites/{website}/{path}',
                                headers={'Authorization': f'Bearer {token}'}, params=params, timeout=3)
            return schema.model_validate_json(report.raise_for_status().content)

        def optional_stats(path, schema):
            try:
                return stats(path, schema)
            except (ValidationError, httpx.HTTPError):
                return None

        result = stats('stats', Traffic)
        return result.model_copy(update={
            'performance': optional_stats('performance/stats', Performance),
            'errors': optional_stats('errors/stats', BrowserErrors),
        }), 'connected'
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in (401, 403, 404):
            return None, 'access'
        return None, 'unavailable'
    except httpx.HTTPError:
        return None, 'unavailable'
    except ValueError:
        return None, 'invalid_report'
