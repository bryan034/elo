import os

import httpx
from elo_shared.admin_records import RecordPage
from fastapi import HTTPException
from pydantic import ValidationError

SERVICES = {'cv': 'CV', 'career': 'CAREER', 'roadmaps': 'ROADMAP', 'assessments': 'ASSESSMENT', 'jobs': 'JOBS'}


def saved_records(query):
    url = os.getenv(SERVICES[query.section] + '_SERVICE_URL')
    token = os.getenv('ADMIN_RECORDS_TOKEN', '')
    if not url or len(token) < 32 or token == os.getenv('ADMIN_INTERNAL_TOKEN'):
        raise HTTPException(503, 'Record access is not configured.')
    try:
        response = httpx.post(f'{url}/internal/v1/{query.section}/admin/records',
                              headers={'X-Records-Token': token}, timeout=5, trust_env=False,
                              json=query.model_dump(mode='json', exclude={'section', 'purpose'}))
        response.raise_for_status()
        return RecordPage.model_validate_json(response.content)
    except (httpx.HTTPError, ValidationError):
        raise HTTPException(503, 'This section is unavailable.') from None
