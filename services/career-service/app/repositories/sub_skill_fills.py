"""Per-goal sub-skill fill state: a lease so one pass runs at a time and the attempt made for each skill version."""
from datetime import timedelta
from bson.codec_options import CodecOptions
from pymongo.errors import DuplicateKeyError
from app.repositories.goals import now

LEASE_SECONDS = 150


class SubSkillFillStore:
    def __init__(self, database):
        self.rows = database.with_options(codec_options=CodecOptions(tz_aware=True)).sub_skill_fills

    def attempts(self, goal_id):
        row = self.rows.find_one({'_id': goal_id}, {'attempts': 1})
        return (row or {}).get('attempts', {})

    def claim(self, goal_id, owner, token):
        stamp = now()
        try:
            claimed = self.rows.update_one(
                {'_id': goal_id, '$or': [{'lease_until': {'$exists': False}}, {'lease_until': {'$lte': stamp}}]},
                {'$set': {'owner': owner, 'lease': token, 'lease_until': stamp + timedelta(seconds=LEASE_SECONDS)},
                 '$setOnInsert': {'attempts': {}}}, upsert=True)
        except DuplicateKeyError:
            return False
        return bool(claimed.matched_count or claimed.upserted_id is not None)

    def renew(self, goal_id, token):
        self.rows.update_one({'_id': goal_id, 'lease': token}, {'$set': {'lease_until': now() + timedelta(seconds=LEASE_SECONDS)}})

    def release(self, goal_id, token):
        self.rows.update_one({'_id': goal_id, 'lease': token}, {'$set': {'lease_until': now()}})

    def record(self, goal_id, token, results, keep):
        """Merge `results` into the attempts and drop attempts of skill versions outside `keep`; only the lease holder writes."""
        merged = {key: value for key, value in self.attempts(goal_id).items() if key in keep}
        merged.update(results)
        return bool(self.rows.update_one({'_id': goal_id, 'lease': token}, {'$set': {'attempts': merged}}).matched_count)
