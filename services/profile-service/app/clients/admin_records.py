import os
from uuid import UUID

import httpx
from elo_shared.admin_records import RecordPage
from fastapi import HTTPException
from pydantic import TypeAdapter, ValidationError

SERVICES = {'cv': 'CV', 'career': 'CAREER', 'roadmaps': 'ROADMAP', 'assessments': 'ASSESSMENT', 'jobs': 'JOBS'}


def saved_records(query):
    body = query.model_dump(mode='json', exclude={'section', 'purpose'})
    return records_request(query.section, 'records', body, RecordPage)


def matching_accounts(section, identifiers):
    return records_request(section, 'presence', {'account_ids': identifiers}, list[UUID])


def records_request(section, operation, body, schema):
    url = os.getenv(SERVICES[section] + '_SERVICE_URL')
    token = os.getenv('ADMIN_RECORDS_TOKEN', '')
    if not url or len(token) < 32 or token == os.getenv('ADMIN_INTERNAL_TOKEN'):
        raise HTTPException(503, 'Record access is not configured.')
    try:
        response = httpx.post(f'{url}/internal/v1/{section}/admin/{operation}',
                              headers={'X-Records-Token': token}, timeout=5, trust_env=False,
                              json=body)
        response.raise_for_status()
        return TypeAdapter(schema).validate_json(response.content)
    except (httpx.HTTPError, ValidationError):
        raise HTTPException(503, 'This section is unavailable.') from None
