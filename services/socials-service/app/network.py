from uuid import uuid4

from elo_shared.runtime import Problem, digest
from pymongo.errors import DuplicateKeyError

from app.listings import require_accepting
from app.profiles import is_member_id
from app.schedules import RETRIES, busy, save_revision
from app.schemas import Connection, IncomingConnection


def view(row):
    return Connection(id=row['_id'], version=row['version'], expert_id=row['expert_id'], status=row['status'])


def incoming(row):
    return IncomingConnection(**view(row).model_dump(), member_name=row['member_name'])


def conflict():
    return Problem('This connection has changed. Refresh and try again.', 409, 'connection_changed')


def peer_pair(row):
    return digest(sorted((row['member_id'], row['expert_account_id'])))


def replayed(row, command):
    payload = digest(command.model_dump(mode='json'))
    if row.get('mutation_id') == str(command.mutation_id):
        if row['payload'] != payload:
            raise conflict()
        return True
    if row['version'] != command.expected_version:
        raise conflict()
    row.update(mutation_id=str(command.mutation_id), payload=payload)
    return False


class Network:
    def __init__(self, database, profiles):
        self.profiles = profiles
        self.saved = database.saved_experts
        self.connections = database.connections
        self.experts = database.experts
        self.messages = database.direct_messages

    def delete_account(self, account_id, listing_ids):
        involved = {'$or': [{'member_id': account_id}, {'expert_account_id': account_id},
                            {'expert_id': {'$in': listing_ids}}]}
        channels = [identifier for row in self.connections.find(involved)
                    for identifier in (row.get('channel', row['_id']), *row.get('past_channels', ()))]
        self.messages.delete_many({'channel': {'$in': channels}})
        self.connections.delete_many(involved)
        self.saved.delete_many({'$or': [{'member_id': account_id}, {'expert_id': {'$in': listing_ids}}]})

    def ensure_indexes(self):
        for collection in (self.saved, self.connections):
            collection.create_index([('member_id', 1), ('expert_id', 1)], unique=True)
        self.connections.create_index([('expert_account_id', 1), ('status', 1)])
        self.connections.create_index('peer_pair', sparse=True, unique=True)
        legacy = {'peer': True, 'status': {'$in': ['connected', 'pending']}, 'peer_pair': {'$exists': False}}
        for row in self.connections.find(legacy).sort([('status', 1), ('_id', 1)]):
            match = {**legacy, '_id': row['_id'], 'version': row['version']}
            try:
                self.connections.update_one(match, {'$set': {'peer_pair': peer_pair(row)}})
            except DuplicateKeyError:
                self.connections.update_one(match, {'$set': {'status': 'withdrawn'}, '$inc': {'version': 1}})

    def summary(self, account_id, experts, suggestions, *, enabled, peer_access):
        received = {'expert_account_id': account_id, 'status': {'$in': ['pending', 'connected']}}
        if not peer_access:
            received['peer'] = {'$ne': True}
        inbox = [incoming(row) for row in self.connections.find(received)]
        if not enabled:
            return {'incoming': inbox, 'saved_expert_ids': [], 'connections': [],
                    'members': [], 'saved_members': [], 'connected_members': []}

        visible = {expert['_id'] for expert in experts}
        saved = self.saved.distinct('expert_id', {'member_id': account_id})
        outgoing = self.connections.find({'member_id': account_id})
        connections = [view(row) for row in outgoing if row['expert_id'] in visible or row.get('peer')]
        connected = [item.expert_id for item in connections
                     if item.status in ('pending', 'connected') and is_member_id(item.expert_id)]
        directory = self.profiles.directory(account_id, suggestions, [key for key in saved if is_member_id(key)], connected)
        visible.update(item.id for item in directory['saved_members'])
        return {
            **directory, 'incoming': inbox, 'connections': connections,
            'saved_expert_ids': [key for key in saved if key in visible],
        }

    def save(self, member_id, expert_id, saved):
        match = {'member_id': member_id, 'expert_id': expert_id}
        if saved:
            try:
                self.saved.insert_one(dict(match))
            except DuplicateKeyError:
                pass
        else:
            self.saved.delete_one(match)
        return {'saved': saved}

    def change(self, account, target, command):
        if command.action == 'request':
            require_accepting(target)
        pair = {'member_id': account['id'], 'expert_id': target['_id']}
        for _ in range(RETRIES):
            previous = self.connections.find_one(pair)
            row = dict(previous) if previous else {
                **pair, '_id': str(uuid4()), 'expert_account_id': target['account_id'],
                'peer': is_member_id(target['_id']),
                'version': 0, 'status': 'withdrawn',
            }
            if replayed(row, command):
                return view(row)
            if command.action == 'request' and row['status'] == 'withdrawn':
                if row.get('peer'):
                    row['peer_pair'] = peer_pair(row)
                    reverse = {'peer_pair': row['peer_pair'], 'member_id': target['account_id']}
                    if self.connections.find_one(reverse, {'_id': 1}):
                        raise conflict()
                if 'channel' in row:
                    row['past_channels'] = [*row.get('past_channels', []), row['channel']]
                row.update(member_name=account['name'][:120], status='pending', channel=str(uuid4()))
            elif command.action == 'withdraw' and row['status'] == 'pending':
                row['status'] = 'withdrawn'
                row.pop('peer_pair', None)
            else:
                raise conflict()
            if save_revision(self.connections, previous, row):
                return view(row)
        raise busy()

    def decide(self, account_id, connection_id, command, peer_access):
        for _ in range(RETRIES):
            previous = self.connections.find_one({'_id': str(connection_id), 'expert_account_id': account_id})
            if previous is None:
                raise Problem('Connection request not found.', 404, 'connection_not_found')
            if previous.get('peer') and not peer_access:
                raise Problem('Networking access is required.', 403, 'access_required')
            row = dict(previous)
            if replayed(row, command):
                return incoming(row)
            if row['status'] != 'pending':
                raise conflict()
            if command.decision == 'accept' and not row.get('peer') and not self.experts.find_one(
                {'_id': row['expert_id'], 'account_id': account_id, 'active': True}, {'_id': 1},
            ):
                raise Problem('This listing is paused.', 403, 'expert_inactive')
            row['status'] = 'connected' if command.decision == 'accept' else 'declined'
            if row['status'] == 'declined':
                row.pop('peer_pair', None)
            if save_revision(self.connections, previous, row):
                return incoming(row)
        raise busy()
