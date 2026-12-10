"""Keep the verified part of an extraction when only some items fail validation.

Runs only after the repair attempt and automatic retries failed. An item that still fails
validation is left out and named, so the user can be told what could not be extracted.
Failures not specific to one item still fail the whole extraction.
"""
from dataclasses import dataclass, field
from pydantic import ValidationError
from app.domain.capabilities import (evidence_requiring_semantic_check, validate_extraction,
                                     validate_other_information)
from app.domain.extraction_errors import EvidenceValidationError
from app.schemas.cv import Extraction, SourceExcerpt

MAX_SEMANTIC_REFERENCES = 1120
MAX_ENTRIES = 160
MAX_LEFT_OUT = 50
KIND_LABELS = {'education': 'An education entry', 'experience': 'An experience entry', 'project': 'A project', 'skill': 'A skill'}
LEFT_OUT_TITLE = 'Not extracted from your CV'


@dataclass
class Salvage:
    items: list
    other_information: list
    left_out: list = field(default_factory=list)
    other_dropped: int = 0

    @property
    def notices(self):
        count = len(self.left_out) + self.other_dropped
        if not count: return []
        return [f'{count} part{"" if count == 1 else "s"} of your CV could not be extracted after retrying and '
                f'{"was" if count == 1 else "were"} left out.']

    @property
    def unretrieved(self):
        items = list(dict.fromkeys(self.left_out))
        if self.other_dropped:
            items.append(f'{self.other_dropped} other detail{"" if self.other_dropped == 1 else "s"}')
        return [{'title': LEFT_OUT_TITLE, 'items': items[:MAX_LEFT_OUT]}] if items else []


def _label(raw):
    """A user-facing name for an item that was left out."""
    if isinstance(raw, dict):
        title = ' '.join(raw['title'].split())[:200] if isinstance(raw.get('title'), str) else ''
        if title: return title
        return KIND_LABELS.get(raw.get('kind'), 'An unreadable entry')
    return 'An unreadable entry'


def _acyclic(items):
    by_id, state = {item['id']: item for item in items}, {}
    def visit(identifier):
        if state.get(identifier) == 'done': return True
        if state.get(identifier) == 'active': return False
        state[identifier] = 'active'
        ok = all(visit(parent) for parent in by_id[identifier]['supporting_item_ids'])
        state[identifier] = 'done'
        return ok
    return all(visit(identifier) for identifier in by_id)


def salvage(candidate, blocks, cv_id, verify_evidence=None, support=None):
    """The kept items, or None when the failure is not item-specific or nothing verifies."""
    raw_items = candidate.get('items') if isinstance(candidate, dict) else None
    if not isinstance(raw_items, list) or not raw_items: return None
    if len(raw_items) > MAX_ENTRIES or len(candidate.get('other_information') or []) > MAX_ENTRIES: return None
    dropped, pending = set(), {}
    for index, raw in enumerate(raw_items):
        if not isinstance(raw, dict):
            dropped.add(index)
            continue
        single = {'items': [{**raw, 'supporting_items': []}]}
        try:
            pending[index] = evidence_requiring_semantic_check(single, blocks)
            Extraction.model_validate(single)
        except (EvidenceValidationError, ValidationError, ValueError):
            dropped.add(index)
    other_refs, other_pending = [], []
    for ref in candidate.get('other_information') if isinstance(candidate.get('other_information'), list) else []:
        try:
            SourceExcerpt.model_validate(ref)
            other_pending.extend(evidence_requiring_semantic_check({'items': [], 'other_information': [ref]}, blocks))
            other_refs.append(ref)
        except (ValueError, ValidationError):
            other_refs.append(None)
    if support is None:
        references = []
        for value in [*(v for index, v in pending.items() if index not in dropped), other_pending]:
            references.extend(ref for ref in value if ref not in references)
        if len(references) > MAX_SEMANTIC_REFERENCES: return None
        support = verify_evidence(blocks, references) if references and verify_evidence else frozenset()
    kept = {}
    for index, raw in enumerate(raw_items):
        if index in dropped: continue
        try:
            kept[index] = validate_extraction({'items': [{**raw, 'supporting_items': []}]}, blocks, cv_id, support)[0]
        except (EvidenceValidationError, ValidationError):
            dropped.add(index)
    if not kept: return None
    ids = {index: item['id'] for index, item in kept.items()}
    for index, item in kept.items():
        refs = raw_items[index].get('supporting_items')
        item['supporting_item_ids'] = list(dict.fromkeys(
            ids[ref] for ref in (refs if isinstance(refs, list) else [])
            if type(ref) is int and ref != index and ref in ids))
    items = [kept[index] for index in sorted(kept)]
    if len({item['id'] for item in items}) != len(items) or not _acyclic(items): return None
    other, other_dropped = [], 0
    for ref in other_refs:
        try:
            if ref is None: raise ValueError
            other.extend(validate_other_information([SourceExcerpt.model_validate(ref)], blocks, support))
        except (ValueError, ValidationError):
            other_dropped += 1
    unique_other = []
    for entry in other:
        if entry not in unique_other: unique_other.append(entry)
    return Salvage(items, unique_other, [_label(raw_items[index]) for index in sorted(dropped)], other_dropped)
