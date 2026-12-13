import os
from uuid import uuid4

import pytest
from pymongo import MongoClient


@pytest.fixture(scope='session')
def socials_database():
    uri = os.getenv('MONGODB_TEST_URI')
    if not uri:
        pytest.skip('Set an explicit disposable MONGODB_TEST_URI.')
    with MongoClient(uri, tz_aware=True, serverSelectionTimeoutMS=5000) as mongo:
        database = mongo[f'elo_socials_test_{uuid4().hex}']
        try:
            yield database
        finally:
            mongo.drop_database(database.name)
