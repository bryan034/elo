"""Remove one account's Career data, including rows and graph checkpoints keyed by something other than the owner."""
import re
from contextlib import contextmanager
from datetime import timedelta
from elo_shared.owner_data import delete_owner_data
from elo_shared.runtime import digest
from app.core.user_messages import UPDATED_ELSEWHERE
from app.repositories.goals import GoalError, now

CHECKPOINTS = ('career_checkpoints', 'career_checkpoint_writes')
OWNER_PREFIXED = ('interview_prep_suggestions', 'role_summaries', 'research_briefs')
OPERATION_LIFETIME = timedelta(hours=24)


def erasure_key(owner):
    return digest(['career-erasure', owner])


@contextmanager
def guard_admission(rows, owner, inserted, expires_at):
    """Reject late first writes even when the server committed but the caller lost its reply."""
    markers = rows.database.account_erasures
    key = erasure_key(owner)

    def revoked():
        at = now()
        return (expires_at is not None and expires_at <= at
                or markers.find_one({'_id': key, 'expires_at': {'$gt': at}}, {'_id': 1}) is not None)

    if revoked():
        raise GoalError(UPDATED_ELSEWHERE)
    try:
        yield
    finally:
        if revoked():
            rows.delete_one(inserted)
            raise GoalError(UPDATED_ELSEWHERE)


def delete_account_data(database, owner):
    database.account_erasures.update_one({'_id': erasure_key(owner)},
        {'$max': {'expires_at': now() + OPERATION_LIFETIME}}, upsert=True)
    database.career_state.delete_one({'_id': owner})
    escaped = re.escape(owner)
    patterns = ['^career-v2:' + escaped + ':']
    for row in database.research_contexts.find({'owner': owner}, {'_id': 1}):
        identifier = re.escape(str(row['_id']))
        patterns += ['^discovery(-conversation)?:' + identifier + ':', '^' + identifier + ':']
    for name in CHECKPOINTS:
        for pattern in patterns:
            database[name].delete_many({'thread_id': {'$regex': pattern}})
    for name in OWNER_PREFIXED:
        database[name].delete_many({'_id': {'$regex': '^' + escaped + ':'}})
    delete_owner_data(database, owner)
