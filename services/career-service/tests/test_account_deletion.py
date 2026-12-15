import os
from uuid import uuid4

import pytest
from pymongo import MongoClient

from app.repositories.account_deletion import delete_account_data

pytestmark = pytest.mark.skipif(not os.getenv('MONGODB_TEST_URI'), reason='Set MONGODB_TEST_URI for real MongoDB integration tests')


def test_deletion_reaches_rows_and_checkpoints_not_keyed_by_owner():
    with MongoClient(os.environ['MONGODB_TEST_URI']) as mongo:
        database = mongo['elo_career_deletion_' + uuid4().hex]
        try:
            for owner in ('mine', 'other'):
                database.career_goals.insert_one({'user_id': owner})
                database.career_state.insert_one({'_id': owner})
                database.research_contexts.insert_one({'_id': f'oi-job:{owner}', 'owner': owner})
                database.role_summaries.insert_one({'_id': f'{owner}:goal'})
                for thread in (f'career-v2:{owner}:session:run', f'oi-job:{owner}:token', f'discovery:oi-job:{owner}:run'):
                    database.career_checkpoints.insert_one({'thread_id': thread})
            database.interview_research.insert_one({'context_key': 'shared'})

            delete_account_data(database, 'mine')

            assert [row['user_id'] for row in database.career_goals.find()] == ['other']
            assert [row['_id'] for row in database.career_state.find()] == ['other']
            assert [row['owner'] for row in database.research_contexts.find()] == ['other']
            assert [row['_id'] for row in database.role_summaries.find()] == ['other:goal']
            assert all('other' in row['thread_id'] for row in database.career_checkpoints.find())
            assert database.career_checkpoints.count_documents({}) == 3
            assert database.interview_research.count_documents({}) == 1
        finally:
            mongo.drop_database(database.name)
