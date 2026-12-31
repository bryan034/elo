from unittest.mock import Mock
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

from elo_shared.admin_records import register_records


def test_presence_uses_records_permission_and_service_visibility(monkeypatch):
    app = FastAPI()
    collection = Mock()
    token = uuid4().hex
    keys = [str(uuid4()), str(uuid4())]
    monkeypatch.setenv('ADMIN_RECORDS_TOKEN', token)
    register_records(app, 'cv', lambda _: collection, [], filters={'deletion': {'$exists': False}}, presence=True)
    client = TestClient(app)
    path = '/internal/v1/cv/admin/presence'
    assert client.post(path, json={'account_ids': keys}).status_code == 404
    client.headers['X-Records-Token'] = token
    assert client.post(path, json={'account_ids': [keys[0]] * 501}).status_code == 422
    collection.distinct.assert_not_called()
    collection.distinct.return_value = keys[:1]
    assert client.post(path, json={'account_ids': keys}).json() == keys[:1]
    collection.distinct.assert_called_once_with('user_id', {'user_id': {'$in': keys}, 'deletion': {'$exists': False}})
