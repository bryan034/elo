"""Saved Pip chats, each expiring a fixed time after its last message; the in-memory store serves apps without a database."""
from collections import Counter
from contextlib import suppress
from copy import deepcopy
from datetime import timedelta
from hashlib import sha256
from bson import ObjectId
from bson.codec_options import CodecOptions
from pymongo import ReturnDocument
from app.core.user_messages import NOT_FOUND
from app.repositories.goals import GoalError, now
from app.repositories.pip_turns import MemoryPipTurns, MongoPipTurns

RETENTION = timedelta(days=90)
MAX_CHATS = 50
MAX_MESSAGES = 200


class PipChatNotFound(GoalError):
    code = 'not_found'

    def __init__(self):
        super().__init__(NOT_FOUND, 404)


def chat_message(role, content, at, target=None):
    return {'id': str(ObjectId()), 'role': role, 'content': content, 'target': target, 'created_at': at}


def record_id(owner, kind, subject):
    return sha256(f'{owner}\n{kind}\n{subject or ""}'.encode()).hexdigest()[:32]


def merged(saved, recorded):
    """Keep every saved turn and add the recorded ones not saved yet, so a screen re-recording keeps Pip's follow-ups."""
    unmatched = Counter((item['role'], item['content']) for item in saved)
    added = []
    for item in recorded:
        key = item['role'], item['content']
        if unmatched[key]:
            unmatched[key] -= 1
        else:
            added.append(item)
    return [*saved, *added][-MAX_MESSAGES:]


def new_chat(owner, title, messages):
    at = messages[-1]['created_at']
    return {'_id': messages[0]['id'], 'user_id': owner, 'title': title, 'messages': messages[-MAX_MESSAGES:],
        'created_at': at, 'updated_at': at, 'expires_at': at + RETENTION}


def forget_source(store, owner, kind, subject):
    with suppress(PipChatNotFound):
        store.delete(owner, record_id(owner, kind, subject))


class MongoPipChatStore:
    def __init__(self, database):
        self.rows = database.career_pip_chats.with_options(codec_options=CodecOptions(tz_aware=True))
        self.turns = MongoPipTurns(database)

    def ensure_indexes(self):
        self.turns.ensure_indexes()
        self.rows.create_index([('user_id', 1), ('updated_at', -1)])
        self.rows.create_index([('expires_at', 1)], expireAfterSeconds=0)

    def forget_discovery(self, owner, subject):
        forget_source(self, owner, 'discovery', subject)

    def get(self, owner, chat_id):
        row = self.rows.find_one({'_id': chat_id, 'user_id': owner, 'expires_at': {'$gt': now()}})
        if row is None:
            raise PipChatNotFound()
        return row

    def recent(self, owner):
        rows = self.rows.find({'user_id': owner, 'expires_at': {'$gt': now()}}, {'messages': 0})
        return list(rows.sort([('updated_at', -1), ('_id', -1)]).limit(MAX_CHATS))

    def create(self, owner, title, messages):
        row = new_chat(owner, title, messages)
        self.rows.update_one({'_id': row['_id'], 'user_id': owner}, {'$setOnInsert': row}, upsert=True)
        return row

    def record(self, owner, kind, subject, title, messages):
        at = now()
        changes = {'kind': kind, 'subject': subject, 'title': title, 'updated_at': at, 'expires_at': at + RETENTION}
        key = {'_id': record_id(owner, kind, subject), 'user_id': owner}
        if messages:
            saved = self.rows.find_one(key, {'messages': 1})
            changes['messages'] = merged(saved['messages'] if saved else [], messages)
        created = {'created_at': at} if messages else {'created_at': at, 'messages': []}
        return self.rows.find_one_and_update(key,
            {'$set': changes, '$setOnInsert': created}, upsert=True,
            projection={'messages': 0}, return_document=ReturnDocument.AFTER)

    def append(self, owner, chat_id, messages):
        at = messages[-1]['created_at']
        row = self.rows.find_one_and_update({'_id': chat_id, 'user_id': owner, 'expires_at': {'$gt': now()},
            'messages.id': {'$ne': messages[0]['id']}},
            {'$push': {'messages': {'$each': messages, '$slice': -MAX_MESSAGES}},
             '$max': {'updated_at': at, 'expires_at': at + RETENTION}},
            projection={'messages': 0}, return_document=ReturnDocument.AFTER)
        if row is None:
            return self.get(owner, chat_id)
        return row

    def delete(self, owner, chat_id):
        self.turns.forget(owner, chat_id)
        if self.rows.delete_one({'_id': chat_id, 'user_id': owner}).deleted_count == 0:
            raise PipChatNotFound()


class MemoryPipChatStore:
    def __init__(self):
        self.rows = {}
        self.turns = MemoryPipTurns()

    def live(self, owner, chat_id):
        row = self.rows.get(chat_id)
        if row is None or row['user_id'] != owner or row['expires_at'] <= now():
            raise PipChatNotFound()
        return row

    def get(self, owner, chat_id):
        return deepcopy(self.live(owner, chat_id))

    def recent(self, owner):
        rows = (row for row in self.rows.values() if row['user_id'] == owner and row['expires_at'] > now())
        return deepcopy(sorted(rows, key=lambda row: (row['updated_at'], row['_id']), reverse=True)[:MAX_CHATS])

    def create(self, owner, title, messages):
        row = new_chat(owner, title, messages)
        self.rows.setdefault(row['_id'], deepcopy(row))
        return row

    def record(self, owner, kind, subject, title, messages):
        at, chat_id = now(), record_id(owner, kind, subject)
        row = self.rows.setdefault(chat_id, {'_id': chat_id, 'user_id': owner, 'created_at': at, 'messages': []})
        row.update(kind=kind, subject=subject, title=title, updated_at=at, expires_at=at + RETENTION)
        if messages:
            row['messages'] = merged(row['messages'], deepcopy(messages))
        return deepcopy(row)

    def append(self, owner, chat_id, messages):
        row = self.live(owner, chat_id)
        if any(item['id'] == messages[0]['id'] for item in row['messages']):
            return deepcopy(row)
        at = messages[-1]['created_at']
        row['messages'] = [*row['messages'], *deepcopy(messages)][-MAX_MESSAGES:]
        row['updated_at'] = max(row['updated_at'], at)
        row['expires_at'] = max(row['expires_at'], at + RETENTION)
        return deepcopy(row)

    def delete(self, owner, chat_id):
        row = self.rows.get(chat_id)
        if row is None or row['user_id'] != owner:
            raise PipChatNotFound()
        self.turns.forget(owner, chat_id)
        del self.rows[chat_id]
