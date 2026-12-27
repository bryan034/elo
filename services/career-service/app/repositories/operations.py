"""Career's background operation records. MongoDB expires them; the in-memory store serves apps without a database."""
from copy import deepcopy
from datetime import datetime, timezone
from bson.codec_options import CodecOptions
from app.repositories.account_deletion import guard_admission

ACTIVE = ('running', 'repairing', 'waiting_quota')


def stamp():
    return datetime.now(timezone.utc)


class MongoOperationStore:
    def __init__(self, database):
        self.rows = database.career_operations.with_options(codec_options=CodecOptions(tz_aware=True))

    def ensure_indexes(self):
        self.rows.create_index([('user_id', 1), ('created_at', 1)])
        self.rows.create_index([('expires_at', 1)], expireAfterSeconds=0)
        self.rows.database.account_erasures.create_index('expires_at', expireAfterSeconds=0)

    def get(self, owner, id, *, projection=None):
        return self.rows.find_one({'_id': id, 'user_id': owner, 'expires_at': {'$gt': stamp()}}, projection)

    def exists(self, owner, id):
        return self.get(owner, id, projection={'_id': 1}) is not None

    def owned(self, owner):
        return list(self.rows.find({'user_id': owner, 'expires_at': {'$gt': stamp()}}).sort('created_at', 1))

    def insert(self, record):
        inserted = {'_id': record['_id'], 'worker': record['worker']}
        with guard_admission(self.rows, record['user_id'], inserted, record['expires_at']):
            self.rows.insert_one(deepcopy(record))

    def update(self, id, changes, *, worker=None):
        """With `worker`, write only while that worker still holds the record."""
        query = {'_id': id} if worker is None else {'_id': id, 'worker': worker}
        return bool(self.rows.update_one(query, {'$set': changes}).matched_count)

    def claim(self, id, worker, lease_until):
        return bool(self.rows.update_one({'_id': id, 'status': {'$in': list(ACTIVE)}, 'lease_until': {'$lte': stamp()}},
            {'$set': {'worker': worker, 'lease_until': lease_until}}).matched_count)

    def delete(self, id):
        self.rows.delete_one({'_id': id})


class MemoryOperationStore:
    def __init__(self):
        self.rows = {}

    def ensure_indexes(self):
        return None

    def get(self, owner, id):
        row = self.rows.get(id)
        return deepcopy(row) if row and row['user_id'] == owner and row['expires_at'] > stamp() else None

    def exists(self, owner, id):
        return self.get(owner, id) is not None

    def owned(self, owner):
        rows = (row for row in self.rows.values() if row['user_id'] == owner and row['expires_at'] > stamp())
        return deepcopy(sorted(rows, key=lambda row: row['created_at']))

    def insert(self, record):
        self.rows[record['_id']] = deepcopy(record)

    def update(self, id, changes, *, worker=None):
        row = self.rows.get(id)
        if row is None or worker is not None and row['worker'] != worker: return False
        row.update(deepcopy(changes))
        return True

    def claim(self, id, worker, lease_until):
        row = self.rows.get(id)
        if row is None or row['status'] not in ACTIVE or row['lease_until'] > stamp(): return False
        row.update(worker=worker, lease_until=lease_until)
        return True

    def delete(self, id):
        self.rows.pop(id, None)
