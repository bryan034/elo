from datetime import UTC, datetime

from bson import ObjectId
from elo_shared.runtime import Problem
from pymongo.errors import DuplicateKeyError

from app.network import conflict
from app.notifications import message_sent
from app.schemas import Conversation, DirectMessage, MessagePage

PAGE_SIZE = 40


def channel(row):
    return row.get('channel', row['_id'])


def message_view(row, viewer):
    mine = row['sender'] == viewer
    return DirectMessage(id=str(row['_id']), text=row['text'], sent_at=row['sent_at'],
                         mine=mine, unread=not mine and not row['read'])


def missing():
    return Problem('Conversation not found.', 404, 'conversation_not_found')


class Messages:
    def __init__(self, database):
        self.messages = database.direct_messages
        self.connections = database.connections
        self.experts = database.experts
        self.profiles = database.member_profiles

    def ensure_indexes(self):
        self.messages.create_index('pending_connection', sparse=True)
        self.messages.create_index([('channel', 1), ('_id', -1)])
        self.messages.create_index([('channel', 1), ('sender', 1), ('mutation_id', 1)], unique=True)
        self.messages.create_index('channel', unique=True, partialFilterExpression={'introduction': True})

    def conversations(self, account_id, member, peer_access):
        viewers = [{'expert_account_id': account_id}]
        if member:
            viewers.append({'member_id': account_id})
        if not peer_access:
            viewers[0]['peer'] = {'$ne': True}
        rows = list(self.connections.find({'$or': viewers, 'status': {'$in': ['pending', 'connected']}}))
        if not rows:
            return []
        listings = {expert['_id']: expert for expert in self.experts.find(
            {'active': True, '_id': {'$in': [row['expert_id'] for row in rows]}}, {'name': 1, 'account_id': 1},
        )}
        peers = [row['expert_id'] for row in rows if row.get('peer')]
        if peers:
            listings.update({row['_id']: row for row in self.profiles.find(
                {'_id': {'$in': peers}}, {'name': 1, 'account_id': 1},
            )})
        summaries = {item['_id']: item for item in self.messages.aggregate([
            {'$match': {'channel': {'$in': [channel(row) for row in rows]}, 'pending_connection': {'$exists': False}}},
            {'$sort': {'channel': 1, '_id': -1}},
            {'$group': {'_id': '$channel', 'latest': {'$first': '$$ROOT'},
                        'unread': {'$addToSet': {'$cond': ['$read', None, '$sender']}}}},
        ])}
        result = []
        for row in rows:
            listing = listings.get(row['expert_id'])
            if not listing or listing['account_id'] != row['expert_account_id']:
                continue
            host = row['expert_account_id'] == account_id
            viewer, other = ('expert', 'member') if host else ('member', 'expert')
            summary = summaries.get(channel(row))
            if not summary and row['status'] == 'pending':
                continue
            result.append(Conversation(
                id=row['_id'], expert_id=row['expert_id'], version=row['version'], status=row['status'],
                as_expert=host, name=row['member_name'] if host else listing['name'],
                latest=message_view(summary['latest'], viewer) if summary else None,
                unread=bool(summary and other in summary['unread']),
            ))
        return sorted(result, key=lambda item: item.latest.id if item.latest else '', reverse=True)

    def participant(self, account_id, connection_id):
        row = self.connections.find_one({
            '_id': str(connection_id), 'status': {'$in': ['pending', 'connected']},
            '$or': [{'expert_account_id': account_id}, {'member_id': account_id}],
        })
        if not row:
            raise missing()
        target = {'_id': row['expert_id'], 'account_id': row['expert_account_id']}
        if row.get('peer'):
            listing = self.profiles.find_one(target, {'name': 1})
        else:
            listing = self.experts.find_one({**target, 'active': True}, {'name': 1})
        if not listing:
            raise missing()
        return {**row, 'listing_name': listing.get('name')}, 'expert' if row['expert_account_id'] == account_id else 'member'

    def page(self, participant, before):
        row, viewer = participant
        criteria = {'channel': channel(row), 'pending_connection': {'$exists': False}}
        if before:
            criteria['_id'] = {'$lt': ObjectId(before)}
        messages = list(self.messages.find(criteria).sort('_id', -1).limit(PAGE_SIZE + 1))
        return MessagePage(messages=[message_view(item, viewer) for item in reversed(messages[:PAGE_SIZE])],
                           more=len(messages) > PAGE_SIZE)

    def send(self, participant, command, notify=None):
        row, viewer = participant
        key = {'channel': channel(row), 'sender': viewer, 'mutation_id': str(command.mutation_id)}
        existing = self.messages.find_one(key)
        if not existing:
            if row['version'] != command.expected_version:
                raise conflict()
            pending = row['status'] == 'pending'
            if pending and viewer != 'member':
                raise Problem('Accept this connection before replying.', 409, 'connection_pending')
            stamp = datetime.now(UTC)
            message = {**key, 'pending_connection': row['_id'], 'text': command.text,
                       'sent_at': stamp.replace(microsecond=stamp.microsecond // 1000 * 1000),
                       'introduction': pending, 'read': False}
            try:
                self.messages.insert_one(message)
                if not self.finish_send(message):
                    raise missing()
                if notify:
                    sender = row['member_name'] if viewer == 'member' else row['listing_name'] or 'Your contact'
                    notify(message_sent(row, viewer, sender, message))
                return message_view(message, viewer)
            except DuplicateKeyError:
                existing = self.messages.find_one(key)
                if not existing:
                    raise Problem('Wait for your request to be accepted.', 409, 'connection_pending') from None
        if existing['text'] != command.text:
            raise Problem('This message has changed. Try sending again.', 409, 'mutation_reused')
        if 'pending_connection' in existing and not self.finish_send(existing):
            raise missing()
        return message_view(existing, viewer)

    def finish_send(self, message):
        """Publish only if the original channel is still open after the message insert."""
        key = {'_id': message['_id'], 'pending_connection': message['pending_connection']}
        row = self.connections.find_one({'_id': message['pending_connection'],
                                         'status': {'$in': ['pending', 'connected']}}, {'channel': 1})
        if row is None or channel(row) != message['channel']:
            self.messages.delete_one(key)
            return False
        return self.messages.update_one(
            {'_id': message['_id']}, {'$unset': {'pending_connection': ''}},
        ).matched_count == 1

    def recover(self):
        pending = self.messages.find({'pending_connection': {'$exists': True}}, {'channel': 1, 'pending_connection': 1})
        for message in pending:
            self.finish_send(message)

    def mark_read(self, participant, command):
        row, viewer = participant
        result = self.messages.update_many({
            'channel': channel(row), 'sender': {'$ne': viewer}, 'read': False,
            '_id': {'$in': [ObjectId(key) for key in command.message_ids]},
        }, {'$set': {'read': True}})
        return {'updated': result.modified_count}
