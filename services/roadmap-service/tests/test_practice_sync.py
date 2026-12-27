import asyncio
import threading
from concurrent.futures import ThreadPoolExecutor

from app.planning.practice import practice_digest
from test_editable_tasks import save
from test_planner_flow import Scripted, Sources, accepted, client_for, draft, read


class Projection(Sources):
    def __init__(self):
        super().__init__()
        self.points = []
        self.versions = []
        self.pause = False
        self.waiting = threading.Event()
        self.release = threading.Event()

    async def read(self, service, path, token, params=None):
        response = await super().read(service, path, token, params)
        if path.endswith('/context'):
            if self.pause:
                self.pause = False
                self.waiting.set()
                assert await asyncio.to_thread(self.release.wait, 8)
            response['practice_digest'] = practice_digest(self.points)
        return response

    async def write(self, service, path, token, body):
        if path.endswith('/skill-practice'):
            assert body['expected_digest'] == practice_digest(self.points)
            self.points = body['skills']
            self.versions.append(body.get('roadmap_version'))
            return {'digest': practice_digest(self.points)}
        return await super().write(service, path, token, body)


def test_earlier_workspace_read_does_not_republish_old_points_with_the_latest_digest():
    source = Projection()
    with client_for(Scripted([draft()]), source) as client, ThreadPoolExecutor(1) as pool:
        state = accepted(client)
        task = state['planner']['active']['editable_tasks'][0]
        source.pause = True
        older = pool.submit(read, client)
        try:
            assert source.waiting.wait(5)
            updated = save(client, 'status', state, task_id=task['id'], status='completed')
            expected = list(source.points)
            assert expected and expected[0]['points'] > 0
        finally:
            source.release.set()
        older.result(timeout=8)
        assert source.points == expected
        assert source.versions == [updated['version']]
