from datetime import UTC, datetime, timedelta

from elo_shared.runtime import digest


def deadline():
    return datetime.now(UTC) + timedelta(hours=1)


def key(account_id):
    return digest(['socials-erasure', account_id])


class Erasures:
    """Fence writes already authorised by Profile when account removal begins."""

    def __init__(self, database):
        self.records = database.account_erasures

    def ensure_indexes(self):
        self.records.create_index('expires_at', expireAfterSeconds=0)

    def start(self, account_id):
        self.records.update_one({'_id': key(account_id)}, {'$max': {'expires_at': deadline()}}, upsert=True)

    def active(self, *account_ids):
        return self.records.find_one({
            '_id': {'$in': [key(account_id) for account_id in account_ids]},
            'expires_at': {'$gt': datetime.now(UTC)},
        }, {'_id': 1}) is not None

    def active_accounts(self, account_ids):
        accounts = {key(actor): actor for actor in account_ids}
        return {accounts[row['_id']] for row in self.records.find({
            '_id': {'$in': list(accounts)}, 'expires_at': {'$gt': datetime.now(UTC)},
        }, {'_id': 1})}

    def publish(self, collection, row, *account_ids):
        """Check first inserts after the write in case a concurrent purge already ran."""
        if 'publish_by' not in row:
            return True
        pending = {'_id': row['_id'], 'publish_by': row['publish_by']}
        if 'version' in row:
            pending['version'] = row['version']
        if self.active(*account_ids) or row['publish_by'] <= datetime.now(UTC):
            collection.delete_one(pending)
            return False
        temporary = {key: '' for key in ('publish_by', 'expert_account_id') if key in row}
        result = collection.update_one(pending, {'$unset': temporary})
        for key in temporary:
            row.pop(key)
        return bool(result.matched_count or collection.find_one(
            {'_id': row['_id'], 'publish_by': {'$exists': False}}, {'_id': 1},
        ))

    def recover(self, collection, *account_keys):
        fields = {key: 1 for key in (*account_keys, 'version', 'publish_by')}
        for row in collection.find({'publish_by': {'$exists': True}}, fields):
            self.publish(collection, row, *(row[key] for key in account_keys))
