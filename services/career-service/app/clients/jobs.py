"""Read the owner's self-reported job applications through the Jobs API."""
from app.clients.owner_api import read_json

MAX_APPLICATIONS_BYTES = 2 * 1024 * 1024


class JobsClient:
    def __init__(self, client):
        self.client = client

    async def applications(self, token):
        payload = await read_json(self.client, '/api/v1/jobs/applications', token, limit=MAX_APPLICATIONS_BYTES)
        return payload['items']
