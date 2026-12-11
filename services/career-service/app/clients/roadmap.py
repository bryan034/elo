"""Read the owner's roadmap workspace through the Roadmap API."""
from app.clients.owner_api import read_json

MAX_WORKSPACE_BYTES = 8 * 1024 * 1024


class RoadmapClient:
    def __init__(self, client):
        self.client = client

    async def workspace(self, token, time_zone):
        return await read_json(self.client, '/api/v1/roadmaps/workspace', token,
            limit=MAX_WORKSPACE_BYTES, params={'time_zone': time_zone})
