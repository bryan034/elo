"""Remove one account's Career data, including rows and graph checkpoints keyed by something other than the owner."""
import re
from elo_shared.owner_data import delete_owner_data

CHECKPOINTS = ('career_checkpoints', 'career_checkpoint_writes')
OWNER_PREFIXED = ('interview_prep_suggestions', 'role_summaries', 'research_briefs')


def delete_account_data(database, owner):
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
