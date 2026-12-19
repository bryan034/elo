from datetime import UTC, datetime

import pytest

from app.schemas.opportunity import Finding
from app.workflows.interview_prep import find_gaps, round_catalogue, similar_catalogue


def fact(number, field, value, scope='exact', round_number=None):
    return Finding(finding_id=f'f{number:016x}', field=field, value=value, confidence='medium',
                   evidence_type='candidate_reported', source_ids=['page-one'], quotes=[value],
                   scope=scope, last_verified_at=datetime(2026, 1, 1, tzinfo=UTC), round_number=round_number)


@pytest.mark.parametrize('scope', ['exact', 'related_role', 'related_employment', 'related_location', 'general'])
def test_only_exact_facts_fill_interview_slots(scope):
    facts = [fact(1, 'round_format', 'Online coding interview', 'exact', 1),
             fact(2, 'round_format', 'Final panel', 'exact', 2),
             fact(3, 'round_format', 'Technical discussion for 40 minutes', scope, 1),
             fact(4, 'round_gap', 'One week', scope, 1),
             fact(5, 'difficulty', 'Moderate', scope)]
    missing = {(gap.field, gap.round_number) for gap in find_gaps(facts)}
    slots = {('round_duration', 1), ('round_gap', 1), ('difficulty', None)}
    assert missing & slots == (set() if scope == 'exact' else slots)
    assert ('Technical discussion for 40 minutes' in round_catalogue(facts)[0]['format']) == (scope == 'exact')


def test_related_only_round_stays_in_similar_context():
    facts = [fact(1, 'round_format', 'A panel interview', 'related_role', 3)]
    assert round_catalogue(facts) == []
    assert find_gaps(facts) == find_gaps([])
    assert similar_catalogue(facts)[0]['value'] == 'A panel interview'
