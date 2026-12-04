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


def view_of(findings, **values):
    from app.schemas.opportunity_api import OpportunityView
    return OpportunityView(available=True, job_id=None, career_target_id='1'*24, status='completed',
        categories={'interview_intelligence': {'status': 'completed', 'findings': findings}}, **values)


def test_interview_story_groups_rounds_into_beats_with_stronger_evidence_first():
    findings = resolve(
        {'round': '1 Online assessment', 'scope': 'general', 'confidence': 'low', 'value': 'A **puzzle** round.'},
        {'round': '1 Online assessment', 'value': 'Two **timed coding problems**.', 'confidence': 'high'},
        {'field': 'recruitment_stages', 'round': '1 Online assessment', 'value': 'Starts with an **online test**.'},
        {'field': 'interview_questions', 'value': 'Live coding.', 'round': '2 Technical interview'},
        {'field': 'preparation_topics', 'value': 'Revise **graphs**.', 'round': '2 Technical interview'},
        {'field': 'recruitment_stages', 'value': 'Three stages are reported.'},
        {'field': 'preparation_topics', 'value': 'Practise **SQL**.'},
        {'field': 'candidate_experience', 'value': 'Friendly panel.', 'round': '2 Technical interview'})
    data = view_of(findings, round_titles={'1': 'Online assessment'}).model_dump(mode='json')
    story = data['interview_story']
    assert [item['number'] for item in story['rounds']] == [1, 2]
    first, second = story['rounds']
    assert first['title'] == 'Online assessment' and second['title'] == 'Round 2'
    assert first['happens'] == [findings[1].finding_id, findings[2].finding_id, findings[0].finding_id]
    assert first['summary'] == 'Timed coding problems · online test'
    assert second['asks'] == [findings[3].finding_id] and second['prepare'] == [findings[4].finding_id]
    assert second['summary'] is None
    assert first['tags'] == ['Online'] and second['tags'] == []
    assert story['general'] == {'happens': [findings[5].finding_id], 'asks': [], 'prepare': [findings[6].finding_id]}
    assert story['experience'] == [findings[7].finding_id]
    assert story['overview'] is None and story['overview_ids'] == []
    assert len(data['categories']['interview_intelligence']['findings']) == 8
    assert 'quotes' not in data['categories']['interview_intelligence']['findings'][0]
    assert 'round_previews' not in data


def test_round_summary_keeps_two_distinct_cited_terms_within_the_display_limit():
    from app.schemas.opportunity_api import SUMMARY_CHARACTERS, round_summary
    findings = resolve(
        {'round': '1 Assessment', 'value': 'Uses **shared editor** and **Shared editor** again.'},
        {'round': '1 Assessment', 'value': 'Ends with **trade-offs**.'},
        {'round': '1 Assessment', 'value': 'Also a **whiteboard**.'})
    assert round_summary(findings) == 'Shared editor · trade-offs'
    long = resolve(
        {'round': '1 Assessment', 'value': 'A **forty-five minute technical interview** first.'},
        {'round': '1 Assessment', 'value': 'Then **a whiteboard system design exercise** follows.'})
    assert round_summary(long) == 'Forty-five minute technical interview'
    assert len(round_summary(long)) <= SUMMARY_CHARACTERS


def test_round_tags_copy_one_mode_and_one_duration_from_the_round():
    from app.schemas.opportunity_api import round_tags
    findings = resolve(
        {'round': '1 Screen', 'value': 'A **30-45 min** call over the phone, then on-site later.'},
        {'round': '1 Screen', 'field': 'recruitment_stages', 'value': 'Takes 1 hour online.'})
    assert round_tags(findings) == ['Phone', '30-45 min']
    assert round_tags(resolve({'round': '1 Screen', 'value': 'A take home case.'})) == ['Take-home']
    assert round_tags(resolve({'round': '1 Screen', 'value': 'Two **coding** problems.'})) == []


def test_overview_summarises_findings_without_a_round_and_cites_them():
    findings = resolve(
        {'field': 'recruitment_stages', 'value': '**Four stages** in total.'},
        {'field': 'application_timeline', 'value': 'Offers within **3-5 weeks**.'},
        {'field': 'difficulty', 'value': '**Medium** difficulty overall.', 'confidence': 'low'},
        {'field': 'preparation_topics', 'value': 'Practise **SQL**.'},
        {'round': '1 Online test', 'value': 'A **timed test**.'})
    story = view_of(findings).interview_story
    assert story.overview == 'Four stages · 3-5 weeks · Medium'
    assert story.overview_ids == [findings[0].finding_id, findings[1].finding_id, findings[2].finding_id]
    assert [r.number for r in story.rounds] == [1]


def test_research_prompt_asks_for_one_numbered_stage_per_round():
    from app.ai.opportunity_contracts import research_prompt
    prompt = research_prompt(['interview_intelligence'], [])
    assert 'recruitment_stages: one screen, test or interview per line, in hiring order' in prompt
    assert 'Number every stage the pages describe.' in prompt
    assert 'except one recruitment_stages line and one round_gap line per round' in prompt


def test_interview_story_without_round_metadata_keeps_findings_general():
    findings = resolve({})
    story = view_of(findings).interview_story
    assert story.rounds == []
    assert story.general.happens == [findings[0].finding_id]


def test_interview_story_contract_matches_full_application():
    from pathlib import Path
    from app.main import create_app
    saved = json.loads((Path(__file__).resolve().parents[3] / 'contracts/api/career.yaml').read_text())
    assert saved == create_app().openapi()


def test_round_gap_is_a_per_round_interview_field():
    findings = resolve({'field': 'round_gap', 'round': '2 Technical interview', 'value': '**1–2 weeks** before the final interview.'})
    assert 'round_gap' in FIELDS['interview_intelligence']
    assert (findings[0].field, findings[0].round_number, findings[0].round_name) == ('round_gap', 2, 'Technical interview')


def test_story_rounds_give_their_duration_and_the_wait_after_them():
    findings = resolve(
        {'round': '1 Screen', 'value': 'A **45 minutes** phone call.'},
        {'field': 'round_gap', 'round': '1 Screen', 'scope': 'general', 'value': '**2 weeks** before the next round.'},
        {'field': 'round_gap', 'round': '1 Screen', 'value': '**1 week** before the technical round.'},
        {'field': 'recruitment_stages', 'round': '2 Final', 'value': 'A final **panel**.'})
    first, second = view_of(findings).interview_story.rounds
    assert first.duration == '45 minutes' and first.tags == ['Phone', '45 minutes']
    assert first.wait == [findings[2].finding_id, findings[1].finding_id]
    assert first.happens == [findings[0].finding_id]
    assert second.duration is None and second.wait == []
