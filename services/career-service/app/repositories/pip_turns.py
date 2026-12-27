"""Owner-scoped receipts for Pip messages and the writes they dispatch."""
from copy import deepcopy
from datetime import timedelta
from threading import Lock

from bson.codec_options import CodecOptions
from pymongo.errors import DuplicateKeyError

from app.core.user_messages import UPDATED_ELSEWHERE
from app.repositories.goals import GoalError, fingerprint, now

RETENTION = timedelta(days=1)


def receipt(owner, command, message_id):
    digest = fingerprint(command.model_dump(mode='json'))
    identity = str(command.turn_id) if command.turn_id else digest
    return {'_id': fingerprint([owner, identity]), 'user_id': owner, 'digest': digest,
            'chat_id': command.chat_id or message_id, 'expires_at': now() + RETENTION}


def replay(saved, turn):
    if saved['digest'] != turn['digest']:
        raise GoalError(UPDATED_ELSEWHERE)
    if not saved.get('result'):
        raise GoalError('This message is still pending. Check your latest changes before sending another.')
    turn.update(chat_id=saved['chat_id'], expires_at=saved['expires_at'])
    return saved['result']


class MongoPipTurns:
    def __init__(self, database):
        self.rows = database.career_pip_turns.with_options(codec_options=CodecOptions(tz_aware=True))

    def ensure_indexes(self):
        self.rows.create_index([('expires_at', 1)], expireAfterSeconds=0)
        self.rows.create_index([('user_id', 1), ('chat_id', 1)])

    def claim(self, turn):
        try:
            self.rows.insert_one(turn)
        except DuplicateKeyError:
            saved = self.rows.find_one({'_id': turn['_id'], 'user_id': turn['user_id']})
            if not saved or saved['expires_at'] <= now():
                raise GoalError(UPDATED_ELSEWHERE) from None
            return replay(saved, turn)
        return None

    def save(self, turn, result):
        if not self.rows.update_one(turn, {'$set': {'result': result}}).matched_count:
            raise GoalError(UPDATED_ELSEWHERE)

    def release(self, turn):
        self.rows.delete_one(turn)

    def forget(self, owner, chat_id):
        self.rows.update_many({'user_id': owner, 'chat_id': chat_id},
                              {'$unset': {'result': ''}, '$set': {'digest': None}})


class MemoryPipTurns:
    def __init__(self):
        self.rows = {}
        self.lock = Lock()

    def claim(self, turn):
        with self.lock:
            self.rows = {key: row for key, row in self.rows.items() if row['expires_at'] > now()}
            if turn['_id'] in self.rows:
                return deepcopy(replay(self.rows[turn['_id']], turn))
            self.rows[turn['_id']] = turn.copy()
            return None

    def save(self, turn, result):
        with self.lock:
            if self.rows.get(turn['_id'], {}).get('digest') != turn['digest']:
                raise GoalError(UPDATED_ELSEWHERE)
            self.rows[turn['_id']]['result'] = deepcopy(result)

    def release(self, turn):
        with self.lock:
            self.rows.pop(turn['_id'], None)

    def forget(self, owner, chat_id):
        with self.lock:
            for row in self.rows.values():
                if row['user_id'] == owner and row['chat_id'] == chat_id:
                    row.pop('result', None)
                    row['digest'] = None
