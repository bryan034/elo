from datetime import timedelta
from uuid import uuid4

from pymongo.errors import DuplicateKeyError, PyMongoError

from app.core.security import keyed, now


class Conflict(Exception):
    pass


class Missing(Exception):
    pass


class Unconfirmed(Exception):
    pass


class FeedbackRepository:
    def __init__(self, database):
        self.rows = database.product_feedback
        self.rows.create_index([('owner', 1), ('mutation_id', 1)], unique=True)
        self.rows.create_index([('area', 1), ('created_at', -1)])
        self.rows.create_index('pending_until', expireAfterSeconds=0)
        self.rows.create_index('decision.created_topic', unique=True,
                               partialFilterExpression={'decision.created_topic': {'$type': 'string'}})

    def receive(self, owner, command, masked, source, at, *, screening=None):
        key = {'owner': owner, 'mutation_id': str(command.mutation_id)}
        receipt = str(uuid4())

        def signature(identifier):
            return keyed(identifier, command.area, command.kind, command.text)

        row = {'_id': receipt, **key, 'signature': signature(receipt), 'created_at': at or now()}
        content = {'text': masked, 'area': command.area, 'kind': command.kind, 'source': source,
                   'state': 'new', 'revision': 1}
        if screening is not None:
            content['screening'] = screening.model_dump()
        if source == 'settings':
            self.check_owner(owner)
            row.update(state='receiving', pending_until=now() + timedelta(minutes=10))
        else:
            row.update(content)
        try:
            self.rows.insert_one(row)
        except DuplicateKeyError:
            saved = self.rows.find_one(key, {'signature': 1})
            if not saved or saved['signature'] != signature(saved['_id']):
                raise Conflict
            receipt = saved['_id']
        finally:
            if source == 'settings':
                self.check_owner(owner)
        if source == 'settings':
            published = self.rows.update_one({'_id': receipt, 'state': 'receiving'},
                                             {'$set': content, '$unset': {'pending_until': ''}})
            if not published.matched_count:
                self.get(receipt)
        return receipt

    def check_owner(self, owner):
        if not self.rows.database.accounts.find_one(
                {'id': owner, 'provider': 'local_test', 'email_verified': True, 'feedback_erasing': {'$ne': True}},
                {'_id': 1}):
            erase_feedback(self.rows.database, owner)
            raise Missing

    def get(self, receipt):
        row = self.rows.find_one({'_id': receipt, 'state': {'$nin': ['erasing', 'receiving']}})
        if not row:
            raise Missing
        return row

    def update(self, row, **changes):
        expected = {'_id': row['_id'], 'revision': row['revision'], 'state': row['state']}
        try:
            result = self.rows.update_one(expected, {'$inc': {'revision': 1}, '$set': changes})
            if not result.matched_count:
                raise Conflict
        except DuplicateKeyError:
            raise Conflict from None
        except PyMongoError:
            raise Unconfirmed from None
        try:
            saved = self.get(row['_id'])
            if saved['revision'] != row['revision'] + 1:
                raise Conflict
            return saved
        except PyMongoError:
            raise Unconfirmed from None

    def earlier(self, row, days):
        query = {'area': row['area'], '_id': {'$ne': row['_id']}, 'state': {'$ne': 'erasing'},
                 'created_at': {'$lt': row['created_at'], '$gte': row['created_at'] - timedelta(days=days)}}
        return self.rows.find(query, {'text': 1}).sort([('created_at', -1), ('_id', 1)]).limit(200)

    def events(self, *, created_in=None):
        query = {'state': 'approved', 'decision.issue': {'$type': 'string'}}
        if created_in:
            query.update({'area': created_in, 'decision.created_topic': {'$type': 'string'}})
        return self.rows.find(query,
                              {'decision': 1, 'area': 1, 'revision': 1, 'refs': 1})

    def inbox(self, filters):
        filters = {'state': {'$nin': ['erasing', 'receiving']}, **filters}
        return list(self.rows.find(filters, {'area': 1, 'created_at': 1, 'text': 1, 'state': 1, 'source': 1})
                    .sort([('created_at', -1), ('_id', 1)]).limit(100))

    def check_sources(self, row):
        refs = row.get('refs') or []
        if refs and self.rows.count_documents({'_id': {'$in': refs}, 'state': {'$ne': 'erasing'}}) != len(refs):
            self.update(row, **INVALIDATED)
            raise Conflict


INVALIDATED = {'state': 'invalidated', 'review': None, 'decision': None, 'refs': []}


def erase_feedback(database, owner):
    rows = database.product_feedback
    rows.update_many({'owner': owner}, {'$set': {'state': 'erasing'}, '$inc': {'revision': 1}})
    receipts = [row['_id'] for row in rows.find({'owner': owner}, {'_id': 1})]
    if receipts:
        rows.update_many({'refs': {'$in': receipts}}, {'$inc': {'revision': 1}, '$set': INVALIDATED})
        rows.delete_many({'owner': owner})
