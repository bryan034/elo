import os
from uuid import uuid4

import mongomock
import pytest
from elo_shared.runtime import Problem
from fastapi.testclient import TestClient
from pymongo import MongoClient

from app.main import create_app
from app.store import Notifications

OWNER = 'owner-id'
OTHER = 'other-id'
TOKEN = 'synthetic-internal-token'


class Sessions:
    def __init__(self):
        self.accounts = {OWNER, OTHER}

    async def account(self, token):
        account_id = token.removeprefix('Bearer ')
        if account_id not in self.accounts:
            raise Problem('Sign in to continue.', 401, 'session')
        return {'id': account_id, 'email_verified': True, 'token': token}

    async def read(self, service, path, token):
        assert (service, path) == ('profile', '/api/v1/profile/auth/session')
        account_id = token.removeprefix('Bearer ')
        if account_id not in self.accounts:
            raise Problem('Sign in to continue.', 401, 'session')
        return {'id': account_id, 'email_verified': True}


@pytest.fixture(scope='session', params=['mongo' if os.getenv('MONGODB_TEST_URI') else 'memory'])
def notification_database(request):
    if request.param == 'memory':
        yield mongomock.MongoClient(tz_aware=True)['elo_notification_test']
        return
    with MongoClient(os.environ['MONGODB_TEST_URI'], tz_aware=True, serverSelectionTimeoutMS=5000) as mongo:
        database = mongo[f'elo_notification_test_{uuid4().hex}']
        try:
            yield database
        finally:
            mongo.drop_database(database.name)


@pytest.fixture
def stack(notification_database):
    store = Notifications(notification_database)
    try:
        with TestClient(create_app(store=store, upstream=Sessions(), internal_token=TOKEN)) as client:
            yield client, notification_database
    finally:
        notification_database.notifications.delete_many({})
        notification_database.notification_preferences.delete_many({})
