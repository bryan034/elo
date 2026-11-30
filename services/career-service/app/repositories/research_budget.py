from contextlib import contextmanager
from contextvars import ContextVar
from pymongo.errors import DuplicateKeyError
from app.repositories.goals import GoalError, stable_id

SEARCH_REQUESTS = 25
SEARCH_TOKENS = 20_000
_active = ContextVar('career_research_budget', default=None)


class ResearchLimit(GoalError):
    code = 'research_budget_exhausted'

    def __init__(self):
        super().__init__('This research reached its search request or token limit.', 429)


class ResearchBudget:
    def __init__(self, rows, key):
        self.rows = rows
        self.key = key

    def reserve(self, requested, minimum):
        try:
            self.rows.update_one({'_id': self.key}, {'$setOnInsert': {'requests': 0, 'tokens': 0}}, upsert=True)
        except DuplicateKeyError:
            if not self.rows.find_one({'_id': self.key}, {'_id': 1}):
                raise GoalError('Research usage could not be reserved. Retry shortly.', 503) from None
        for _ in range(25):
            current = self.rows.find_one({'_id': self.key})
            tokens = min(requested, SEARCH_TOKENS - current['tokens'])
            if current['requests'] >= SEARCH_REQUESTS or tokens < minimum:
                raise ResearchLimit()
            result = self.rows.update_one({'_id': self.key, 'requests': current['requests'], 'tokens': current['tokens']},
                {'$inc': {'requests': 1, 'tokens': tokens}})
            if result.matched_count:
                return tokens
        raise GoalError('Research usage could not be reserved. Retry shortly.', 503)

    def settle(self, reserved, used):
        if used != reserved:
            self.rows.update_one({'_id': self.key}, {'$inc': {'tokens': used - reserved}})


@contextmanager
def research_budget(db, owner, kind, run):
    token = _active.set(ResearchBudget(db.career_research_usage, stable_id(owner, run, 'research-budget:' + kind)))
    try:
        yield
    finally:
        _active.reset(token)


def active_budget():
    return _active.get()
