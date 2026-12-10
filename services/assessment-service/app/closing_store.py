"""Saved roadmap assessments, and a workspace for their operations apart from the Evaluation's."""
import copy
from elo_shared.runtime import MemoryStore, Problem, Store

FIELDS = ('id', 'evaluation_id', 'evaluation_input_hash', 'input_hash', 'created_at', 'status', 'plans')


def assessment_view(saved):
    return saved and {key: saved[key] for key in FIELDS}


class ClosingStore(Store):
    def __init__(self, database):
        super().__init__(database, 'roadmap_assessments')
        self.rows = database['roadmap_assessment_workspaces'] if database is not None else None

    def latest(self, owner):
        if self.results_collection is None:
            raise Problem('This isn’t available right now. Please try again later.', 503, 'storage')
        return assessment_view(self.results_collection.find_one({'user_id': owner}, sort=[('created_at', -1)]))

    def evaluation_ids(self, owner):
        if self.results_collection is None:
            raise Problem('This isn’t available right now. Please try again later.', 503, 'storage')
        return set(self.results_collection.distinct('evaluation_id', {'user_id': owner}))


class MemoryClosingStore(MemoryStore):
    def latest(self, owner):
        with self.lock:
            saved = [row for (key, _), row in self.results.items() if key == owner]
            return copy.deepcopy(assessment_view(max(saved, key=lambda row: row['created_at']))) if saved else None

    def evaluation_ids(self, owner):
        with self.lock:
            return {row['evaluation_id'] for (key, _), row in self.results.items() if key == owner}


def closing_store(store):
    return MemoryClosingStore() if isinstance(store, MemoryStore) else ClosingStore(getattr(store, 'database', None))
