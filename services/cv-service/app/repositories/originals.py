"""Private original upload bytes, one document per CV. Each is far below MongoDB's document limit."""
from time import time
from pymongo.errors import DuplicateKeyError
from pymongo.write_concern import WriteConcern


class OriginalRepository:
    def __init__(self, database):
        self.collection = database.cv_originals.with_options(write_concern=WriteConcern(w=1, j=True))

    def insert(self, identifier, data):
        try: self.collection.insert_one({'_id': identifier, 'data': data, 'size': len(data), 'saved_at': time()})
        except DuplicateKeyError: return False
        return True

    def read(self, identifier):
        row = self.collection.find_one({'_id': identifier}, {'data': 1})
        return bytes(row['data']) if row else None

    def describe(self, identifier):
        return self.collection.find_one({'_id': identifier}, {'size': 1, 'saved_at': 1})

    def listing(self, after=None, limit=0):
        """Sizes and save times in identifier order, without the file bytes."""
        query = {'_id': {'$gt': after}} if after else {}
        return list(self.collection.find(query, {'size': 1, 'saved_at': 1}).sort('_id', 1).limit(limit))

    def delete(self, identifier):
        self.collection.delete_one({'_id': identifier})
