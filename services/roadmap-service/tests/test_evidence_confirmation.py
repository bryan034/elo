import asyncio
import threading
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from elo_shared.runtime import Problem
from test_editable_tasks import definition, save
from test_planner_flow import H, PREFIX, Scripted, Sources, accepted, client_for, draft, read, restarted


class Declarations(Sources):
    def __init__(self):
        super().__init__()
        self.receipts = {}
        self.calls = []
        self.existing = []
        self.saved = threading.Event()
        self.release = threading.Event()
        self.release.set()
        self.interrupt = None

    async def read(self, service, path, token, params=None):
        if path.endswith('/capabilities'):
            return {'version': len(self.receipts), 'declarations': self.existing}
        return await super().read(service, path, token, params)

    async def write(self, service, path, token, body):
        if not path.endswith('/capabilities'):
            return await super().write(service, path, token, body)
        self.calls.append(dict(body))
        if self.interrupt == 'before':
            raise Problem('Profile unavailable.', 503, 'upstream')
        key = body['mutation_id']
        if key in self.receipts and self.receipts[key] != body:
            raise Problem('The declaration command changed.', 409, 'mutation_conflict')
        if self.existing and body.get('attach_to_id') != self.existing[0]['id']:
            raise Problem('Select a declaration first.', 409, 'matching_capability')
        self.receipts[key] = dict(body)
        self.saved.set()
        assert await asyncio.to_thread(self.release.wait, 8)
        if self.interrupt == 'after':
            raise Problem('Response unavailable.', 503, 'upstream')
        return {'version': len(self.receipts)}


def proposals(client):
    response = client.get(PREFIX + '/evidence-proposals', headers=H)
    assert response.status_code == 200
    return response.json()


def command(client):
    view = proposals(client)
    item, = view['items']
    return {'url': PREFIX + '/evidence-proposals/' + item['id'] + '/confirm', 'headers': H, 'json': {
        'mutation_id': str(uuid4()), 'proposal_hash': item['proposal_hash'],
        'expected_declarations_version': view['declarations_version'], 'expected_version': view['version']}}


def completed(client):
    state = accepted(client)
    task = state['planner']['active']['editable_tasks'][0]
    return save(client, 'status', state, task_id=task['id'], status='completed', evidence_note='I ran a small Python project.')


def test_other_edits_during_profile_save_survive_and_do_not_reoffer_the_proposal():
    source = Declarations()
    source.release.clear()
    with client_for(Scripted([draft()]), source) as client, ThreadPoolExecutor(1) as pool:
        state = completed(client)
        request = command(client)
        future = pool.submit(client.post, **request)
        try:
            assert source.saved.wait(5)
            saved = save(client, 'add', state, task=definition())
        finally:
            source.release.set()
        assert future.result(timeout=8).status_code == 200
        assert read(client)['planner']['active'] == saved['planner']['active']
        assert client.post(**request).status_code == 200
        assert len(source.calls) == 1 and proposals(client)['items'] == []


@pytest.mark.parametrize('interruption', ['before', 'after', 'local'])
def test_recover_the_original_command_after_an_interruption_and_restart(interruption, monkeypatch):
    source = Declarations()
    source.interrupt = interruption
    with client_for(Scripted([draft()]), source) as client:
        completed(client)
        store = client.app.state.store
        with monkeypatch.context() as patch:
            if interruption == 'local':
                def unavailable(*args):
                    raise Problem('Roadmap unavailable.', 503, 'storage')
                patch.setattr(store, 'cas', unavailable)
            assert client.post(**command(client)).status_code == 503
    source.interrupt = None
    with restarted(store, sources=source) as client:
        assert client.post(**command(client)).status_code == 200
        assert len(source.receipts) == 1 and proposals(client)['items'] == []
        assert source.calls == [source.calls[0]] * (1 if interruption == 'local' else 2)


def test_one_matching_declaration_receives_the_note_but_ambiguous_matches_do_not():
    source = Declarations()
    with client_for(Scripted([draft()]), source) as client:
        completed(client)
        source.existing = [{'id': 'a', 'name': 'Python'}, {'id': 'b', 'name': 'PYTHON'}]
        assert client.post(**command(client)).status_code == 409 and source.calls == []
        source.existing.pop()
        assert client.post(**command(client)).status_code == 200
        assert source.calls[0]['mode'] == 'attach' and source.calls[0]['attach_to_id'] == 'a'


def test_stale_workspace_or_profile_version_does_not_publish_a_declaration():
    source = Declarations()
    with client_for(Scripted([draft()]), source) as client:
        state = completed(client)
        for key in ('expected_version', 'expected_declarations_version'):
            request = command(client)
            request['json'][key] += 1
            assert client.post(**request).status_code == 409
        assert not source.calls and read(client)['version'] == state['version']
