"""The inputs each owner's last Current or Context read captured, saved so a page can open before the live reads finish."""
import copy
from threading import Lock
from elo_shared.runtime import MemoryStore, Problem, stamp

CAPTURED = ('ready', 'issues', 'goal', 'cv', 'input_hash', 'planning_hash', 'inputs', 'research_coverage', 'evidence',
            'requirements', 'cv_reviewed', 'research_pending')


class ComparisonSnapshots:
    def __init__(self, database):
        self.collection = database['comparison_snapshots'] if database is not None else None

    def _rows(self):
        if self.collection is None:
            raise Problem('This isn’t available right now. Please try again later.', 503, 'storage')
        return self.collection

    def save(self, owner, captured):
        row = {'owner': owner, 'saved_at': stamp(), 'captured': {key: captured.get(key) for key in CAPTURED}}
        self._rows().replace_one({'_id': owner}, row, upsert=True)

    def read(self, owner):
        return self._rows().find_one({'_id': owner, 'owner': owner})


class MemoryComparisonSnapshots(ComparisonSnapshots):
    def __init__(self):
        super().__init__(None)
        self.rows = {}
        self.lock = Lock()

    def save(self, owner, captured):
        with self.lock:
            self.rows[owner] = copy.deepcopy({'owner': owner, 'saved_at': stamp(), 'captured': {key: captured.get(key) for key in CAPTURED}})

    def read(self, owner):
        with self.lock:
            return copy.deepcopy(self.rows.get(owner))


def comparison_snapshots(store):
    return MemoryComparisonSnapshots() if isinstance(store, MemoryStore) else ComparisonSnapshots(getattr(store, 'database', None))
