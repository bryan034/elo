"""Read and update the owner's self-reported job applications through the Jobs API."""
from urllib.parse import quote
from app.clients.owner_api import read_json, send_json

MAX_APPLICATIONS_BYTES = 2 * 1024 * 1024


class JobsClient:
    def __init__(self, client):
        self.client = client

    async def applications(self, token):
        payload = await read_json(self.client, '/api/v1/jobs/applications', token, limit=MAX_APPLICATIONS_BYTES)
        return payload['items']

    async def set_status(self, token, application_id, expected_version, status):
        return await send_json(self.client, 'PATCH', f'/api/v1/jobs/applications/{quote(application_id, safe="")}',
            token, {'expected_version': expected_version, 'status': status}, limit=MAX_APPLICATIONS_BYTES)
