from collections import defaultdict
from functools import cache
import json
from pathlib import Path
import unicodedata
from app.schemas.profile import CATEGORY_LABELS


def normalise(value: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", value.casefold()) if not unicodedata.combining(c))


@cache
def snapshot():
    return json.loads((Path(__file__).parents[1] / "data" / "schools.json").read_text(encoding="utf-8"))


def categories():
    return [{"id": key, "label": label} for key, label in CATEGORY_LABELS.items()]


@cache
def _by_country():
    groups = defaultdict(list)
    for row in snapshot()["institutions"]:
        groups[row["country_code"]].append(row)
    return groups


@cache
def _search_text(identifier):
    row = institution_index()[identifier]
    return normalise(row["name"] + " " + " ".join(row.get("domains", [])))


def search(category, query, country, offset, limit):
    data = snapshot()
    words = normalise(query).split()
    candidates = _by_country().get(country, ()) if country else data["institutions"]
    rows = [row for row in candidates if category in row["categories"]
            and (not words or all(word in _search_text(row["id"]) for word in words))]
    return {"items": rows[offset:offset + limit], "total": len(rows), "offset": offset,
            "limit": limit, "snapshot_date": data["snapshot_date"], "coverage_note": data["coverage_note"]}


def countries():
    rows = snapshot()["institutions"]
    names = {r["country_code"]: r["country"] for r in rows if "university" in r["categories"]}
    return [{"code": code, "name": name} for code, name in sorted(names.items(), key=lambda x: x[1])]


@cache
def institution_index():
    return {row["id"]: row for row in snapshot()["institutions"]}


def institution_by_id(identifier):
    return institution_index().get(identifier)
