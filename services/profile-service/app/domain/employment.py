"""Small local reference directory; free-form profile values do not depend on it."""
import json
from functools import cache
from itertools import islice
from pathlib import Path
from app.domain.schools import normalise


@cache
def snapshot():
    return json.loads((Path(__file__).parents[1] / "data" / "employment.json").read_text(encoding="utf-8"))


@cache
def _directory_name(name):
    return normalise(name)


@cache
def _alphabetical_companies():
    return sorted(snapshot()["companies"], key=lambda row: _directory_name(row["name"]))


def search(kind: str, query: str, limit: int):
    words = normalise(query).split()
    rows = snapshot()[kind]
    if not words:
        return (_alphabetical_companies() if kind == "companies" else rows)[:limit]
    matches = (row for row in rows if all(word in _directory_name(row["name"]) for word in words))
    return list(islice(matches, limit))
