import os
import re
from datetime import UTC, datetime

from bson import ObjectId
from elo_shared.runtime import Problem
from pymongo import ASCENDING, DESCENDING
from pymongo.errors import DuplicateKeyError

OWNER_CAP = 200
EVENT_LINK = re.compile(r'^/events(?:[/?#]|$)')
NEWEST = [('created_at', DESCENDING), ('_id', DESCENDING)]
PREFERENCES = ('week_ready', 'missed_sessions', 'pip_replies', 'direct_messages', 'message_previews', 'coffee_chats')
PREFERENCE_FOR = {'week_ready': 'week_ready', 'missed_sessions': 'missed_sessions', 'pip_reply': 'pip_replies',
                  'chat_requested': 'coffee_chats', 'chat_accepted': 'coffee_chats', 'direct_message': 'direct_messages'}
HIDDEN_PREVIEW = 'Open the conversation to read it.'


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
        self.settings = database.notification_preferences
        self.hosting = os.getenv('APP_ENV') == 'development' and os.getenv('ELO_EVENT_HOSTING') == 'true'

    def visible(self, owner):
        if self.hosting:
            return {'owner': owner}
        return {'owner': owner, 'link': {'$not': EVENT_LINK}}

    def ensure_indexes(self):
        self.rows.create_index([('owner', ASCENDING), ('created_at', DESCENDING)])
        self.rows.create_index([('owner', ASCENDING), ('dedupe_key', ASCENDING)], unique=True)
        self.rows.create_index([('owner', ASCENDING), ('section', ASCENDING)])

    def page(self, owner, limit, before=None):
        query = self.visible(owner)
        if before is not None:
            anchor = self.rows.find_one({**query, '_id': before}, {'created_at': 1})
            if not anchor:
                raise Problem('This notification was not found.', 404, 'not_found')
            query['$or'] = [{'created_at': {'$lt': anchor['created_at']}},
                            {'created_at': anchor['created_at'], '_id': {'$lt': before}}]
        rows = self.rows.find(query).sort(NEWEST).limit(limit)
        return {'items': [view(row) for row in rows], 'unread_count': self.unread(owner)}

    def unread(self, owner):
        return self.rows.count_documents({**self.visible(owner), 'read_at': None})

    def mark_read(self, owner, identifier):
        target = {**self.visible(owner), '_id': identifier}
        result = self.rows.update_one({**target, 'read_at': None}, {'$set': {'read_at': now()}})
        if not result.matched_count and not self.rows.count_documents(target, limit=1):
            raise Problem('This notification was not found.', 404, 'not_found')

    def mark_all_read(self, owner):
        self.rows.update_many({**self.visible(owner), 'read_at': None}, {'$set': {'read_at': now()}})

    def delete(self, owner, identifier):
        self.rows.delete_one({**self.visible(owner), '_id': identifier})

    def clear(self, owner, section=None):
        criteria = self.visible(owner)
        if section is not None:
            criteria['section'] = section
        self.rows.delete_many(criteria)

    def preferences(self, owner):
        saved = self.settings.find_one({'_id': owner}) or {}
        return {name: saved.get(name, True) for name in PREFERENCES}

    def save_preferences(self, owner, changes):
        self.settings.update_one({'_id': owner}, {'$set': changes}, upsert=True)
        return self.preferences(owner)

    def create(self, command):
        """Insert once per (owner, dedupe_key) unless the owner turned that kind off; return the row and whether it
        is new, or (None, False) when muted."""
        if not self.hosting and EVENT_LINK.match(command.link):
            return None, False
        body = command.body
        if command.kind is not None:
            chosen = self.preferences(command.account_id)
            if not chosen[PREFERENCE_FOR[command.kind]]:
                return None, False
            if command.kind == 'direct_message' and not chosen['message_previews']:
                body = HIDDEN_PREVIEW
        row = {'_id': str(ObjectId()), 'owner': command.account_id, 'section': command.section, 'title': command.title,
               'body': body, 'action_label': command.action_label, 'link': command.link,
               'dedupe_key': command.dedupe_key, 'created_at': now(), 'read_at': None}
        for _ in range(3):
            try:
                self.rows.insert_one(row)
            except DuplicateKeyError:
                existing = self.rows.find_one({**self.visible(command.account_id), 'dedupe_key': command.dedupe_key})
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
        self.settings.delete_one({'_id': owner})
