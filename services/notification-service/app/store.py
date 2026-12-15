from datetime import UTC, datetime

from bson import ObjectId
from elo_shared.runtime import Problem
from pymongo import ASCENDING, DESCENDING
from pymongo.errors import DuplicateKeyError

OWNER_CAP = 200
NEWEST = [('created_at', DESCENDING), ('_id', DESCENDING)]


def now():
    moment = datetime.now(UTC)
    return moment.replace(microsecond=moment.microsecond // 1000 * 1000)


def view(row):
    return {'id': row['_id'], 'section': row['section'], 'title': row['title'], 'body': row['body'],
            'action_label': row.get('action_label'), 'link': row['link'], 'created_at': row['created_at'],
            'read_at': row.get('read_at')}


class Notifications:
    def __init__(self, database):
        self.rows = database.notifications

    def ensure_indexes(self):
        self.rows.create_index([('owner', ASCENDING), ('created_at', DESCENDING)])
        self.rows.create_index([('owner', ASCENDING), ('dedupe_key', ASCENDING)], unique=True)
        self.rows.create_index([('owner', ASCENDING), ('section', ASCENDING)])

    def page(self, owner, limit):
        rows = self.rows.find({'owner': owner}).sort(NEWEST).limit(limit)
        return {'items': [view(row) for row in rows], 'unread_count': self.unread(owner)}

    def unread(self, owner):
        return self.rows.count_documents({'owner': owner, 'read_at': None})

    def mark_read(self, owner, identifier):
        result = self.rows.update_one({'_id': identifier, 'owner': owner, 'read_at': None}, {'$set': {'read_at': now()}})
        if not result.matched_count and not self.rows.count_documents({'_id': identifier, 'owner': owner}, limit=1):
            raise Problem('This notification was not found.', 404, 'not_found')

    def mark_all_read(self, owner):
        self.rows.update_many({'owner': owner, 'read_at': None}, {'$set': {'read_at': now()}})

    def delete(self, owner, identifier):
        self.rows.delete_one({'_id': identifier, 'owner': owner})

    def clear(self, owner, section=None):
        criteria = {'owner': owner}
        if section is not None:
            criteria['section'] = section
        self.rows.delete_many(criteria)

    def create(self, command):
        """Insert once per (owner, dedupe_key); return the row and whether it is new."""
        row = {'_id': str(ObjectId()), 'owner': command.account_id, 'section': command.section, 'title': command.title,
               'body': command.body, 'action_label': command.action_label, 'link': command.link,
               'dedupe_key': command.dedupe_key, 'created_at': now(), 'read_at': None}
        for _ in range(3):
            try:
                self.rows.insert_one(row)
            except DuplicateKeyError:
                existing = self.rows.find_one({'owner': command.account_id, 'dedupe_key': command.dedupe_key})
                if existing is not None:
                    return view(existing), False
                continue
            self.prune(command.account_id)
            return view(row), True
        raise Problem('This notification changed while it was being saved. Retry the request.', 409, 'conflict')

    def prune(self, owner):
        stale = [row['_id'] for row in self.rows.find({'owner': owner}, {'_id': 1}).sort(NEWEST).skip(OWNER_CAP)]
        if stale:
            self.rows.delete_many({'_id': {'$in': stale}, 'owner': owner})

    def delete_account(self, owner):
        self.rows.delete_many({'owner': owner})
