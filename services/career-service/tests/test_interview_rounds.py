"""Interview research is organised by round; only rounds the evidence states are kept."""
import json
import pytest
from pydantic import ValidationError

from app.ai.opportunity_contracts import parse_answer
from app.clients.search_sources import CitedLine
from app.schemas.opportunity import FIELDS, Finding
from app.workflows.opportunity.domain import answer_findings

LINE = 'F1 | {field} | {scope} | candidate_reported | {confidence} | {round} | - | {value}'


def resolve(*facts):
    lines = [CitedLine(LINE.format(**{'field': 'round_format', 'scope': 'exact', 'confidence': 'medium', 'round': '-',
                                      'value': 'Two timed coding problems.', **fact}),
                       'https://example.test/interviews', 'Example interviews') for fact in facts]
    answer = parse_answer(lines, FIELDS['interview_intelligence'], [])
    findings, _, _ = answer_findings(answer, ['interview_intelligence'], {'company': 'Example'})
    return findings['interview_intelligence']


def test_saved_findings_reject_impossible_rounds():
    base = {'finding_id': 'f' + '0' * 16, 'field': 'round_format', 'value': 'Coding test.', 'confidence': 'low',
            'evidence_type': 'candidate_reported', 'source_ids': ['s0'], 'quotes': ['Coding test.'], 'scope': 'exact',
            'last_verified_at': '2026-11-10T00:00:00Z'}
    assert Finding(**base).round_number is None
    for bad in ({'round_number': 0}, {'round_number': 11}, {'round_name': 'Online assessment'}):
        with pytest.raises(ValidationError):
            Finding(**base, **bad)


def test_public_finding_contract_matches_the_application():
    from pathlib import Path
    from app.main import create_app
    saved = json.loads((Path(__file__).resolve().parents[3] / 'contracts/api/career.yaml').read_text())
    assert saved['components']['schemas']['PublicFinding'] == create_app().openapi()['components']['schemas']['PublicFinding']


def test_round_previews_prefer_direct_evidence_and_preserve_details():
    from app.schemas.opportunity_api import OpportunityView
    findings = resolve(
        {'round': '1 Online assessment', 'scope': 'general', 'confidence': 'low'},
        {'round': '1 Online assessment', 'value': 'Direct coding assessment.', 'confidence': 'high'},
        {'field': 'interview_questions', 'value': 'Live coding.', 'round': '2 Technical interview'},
        {'field': 'recruitment_stages', 'value': 'Three stages are reported.'})
    view = OpportunityView(available=True, job_id=None, career_target_id='1'*24, status='completed',
        categories={'interview_intelligence': {'status': 'completed', 'findings': findings}})
    data = view.model_dump(mode='json')
    assert set(data['round_previews']) == {'1', '2'}
    assert data['round_previews']['1'] == {'expectation_id': findings[1].finding_id, 'question_id': None, 'preparation_id': None}
    assert data['round_previews']['2']['question_id'] == findings[2].finding_id
    assert len(data['categories']['interview_intelligence']['findings']) == 4
    assert data['categories']['interview_intelligence']['findings'][0]['scope'] == 'general'
    assert 'quotes' not in data['categories']['interview_intelligence']['findings'][0]


def test_round_previews_are_empty_without_round_metadata():
    from app.schemas.opportunity_api import OpportunityView
    findings = resolve({})
    view = OpportunityView(available=True, job_id=None, career_target_id='1'*24, status='partial',
        categories={'interview_intelligence': {'status': 'partial', 'findings': findings}})
    assert view.round_previews == {}


def test_round_preview_contract_matches_full_application():
    from pathlib import Path
    from app.main import create_app
    saved = json.loads((Path(__file__).resolve().parents[3] / 'contracts/api/career.yaml').read_text())
    assert saved == create_app().openapi()
