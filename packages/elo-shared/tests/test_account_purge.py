from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore, Problem, application


class Upstream:
    async def read(self, service, path, token, params=None):
        if token != 'Bearer mine':
            raise Problem('Sign in to continue.', 401, 'session')
        return {'id': 'mine'}


def test_the_account_route_erases_only_the_signed_in_owner():
    store = MemoryStore()
    for owner in ('mine', 'other'):
        store.data[owner] = {'_id': owner}
        store.results[(owner, 'result')] = {'id': 'result'}
    with TestClient(application('test', 'JOBS', store=store, upstream=Upstream(), model=object())) as client:
        assert client.delete('/internal/v1/jobs/account').status_code == 401
        assert client.delete('/internal/v1/jobs/account', headers={'Authorization': 'Bearer theirs'}).status_code == 401
        assert set(store.data) == {'mine', 'other'}
        assert client.delete('/internal/v1/jobs/account', headers={'Authorization': 'Bearer mine'}).status_code == 204
    assert set(store.data) == {'other'} and set(store.results) == {('other', 'result')}
