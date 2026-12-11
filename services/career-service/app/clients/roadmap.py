"""Read the owner's roadmap workspace and change its sessions through the Roadmap API."""
from app.clients.owner_api import WRITE_TIMEOUT_SECONDS, read_json, send_json

MAX_WORKSPACE_BYTES = 8 * 1024 * 1024
PLANNER = '/api/v1/roadmaps/planner/'
CURATE_TIMEOUT_SECONDS = 180


class RoadmapClient:
    def __init__(self, client):
        self.client = client

    async def workspace(self, token, time_zone):
        return await read_json(self.client, '/api/v1/roadmaps/workspace', token,
            limit=MAX_WORKSPACE_BYTES, params={'time_zone': time_zone})

    async def free_times(self, token, duration_minutes, session_id=None):
        return await self.change(token, 'sessions/free-times',
            {'duration_minutes': duration_minutes, 'session_id': session_id})

    async def change(self, token, operation, body):
        timeout = CURATE_TIMEOUT_SECONDS if operation == 'tasks/curate' else WRITE_TIMEOUT_SECONDS
        return await send_json(self.client, 'POST', PLANNER + operation, token, body, limit=MAX_WORKSPACE_BYTES,
            timeout=timeout)
