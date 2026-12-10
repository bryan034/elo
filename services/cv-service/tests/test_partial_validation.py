"""A partly verified extraction is kept: verified items normally, the rest left out and named."""
from dataclasses import replace
import json
import pytest
from app.conversation.interview_memory import topic_ids
from app.domain.capabilities import effective_items
from app.domain.capabilities import validate_extraction
from app.domain.partial_validation import LEFT_OUT_TITLE, salvage
from app.domain.extraction_errors import EvidenceValidationError
from app.workflows.extraction import ExtractionHarness
from tests.conftest import ready
from tests.test_conversation_security import PREFIX, send
from tests.test_cv_interview import opened
from tests.test_extraction_harness import saver, setup_provider, read_result

BLOCKS = [{'id': 'b1', 'text': 'Example University, BSc Computing.', 'location': 'Paragraph 1'},
          {'id': 'b2', 'text': 'Project Finch: built a reporting tool in Python with a team.', 'location': 'Paragraph 2'},
          {'id': 'b3', 'text': 'Skills: Python, SQL', 'location': 'Paragraph 3'}]


def education():
    return {'kind': 'education', 'title': 'Example University', 'description': 'BSc Computing', 'explicit': True,
            'evidence': [{'block_id': 'b1', 'excerpt': BLOCKS[0]['text']}]}


def project(**changes):
    return {'kind': 'project', 'title': 'Project Finch', 'description': 'Reporting tool built with a team', 'explicit': True,
            'skill_names': ['Python'], 'evidence': [{'block_id': 'b2', 'excerpt': 'Invented text not in the CV'}], **changes}


def skill():
    return {'kind': 'skill', 'title': 'SQL', 'description': 'Listed skill', 'explicit': True, 'skill_names': ['SQL'],
            'evidence': [{'block_id': 'b3', 'excerpt': 'SQL'}]}


def kept(candidate, **options):
    return salvage(candidate, BLOCKS, 'synthetic-cv', lambda blocks, refs: frozenset(), **options)


def test_an_unverifiable_item_is_left_out_and_named():
    result = kept({'items': [education(), project(), skill()]})
    assert [i['kind'] for i in result.items] == ['education', 'skill']
    assert all('validation_issue' not in item for item in result.items)
    assert result.left_out == ['Project Finch']
    assert result.unretrieved == [{'title': LEFT_OUT_TITLE, 'items': ['Project Finch']}]
    assert result.notices == ['1 part of your CV could not be extracted after retrying and was left out.']


def test_verified_items_keep_the_identity_they_would_have_had_without_flagging():
    from app.domain.capabilities import validate_extraction
    full = validate_extraction({'items': [education(), skill()]}, BLOCKS, 'synthetic-cv')
    result = kept({'items': [education(), project(), skill()]})
    assert [result.items[0]['id'], result.items[1]['id']] == [full[0]['id'], full[1]['id']]


def test_nothing_verified_still_fails_the_whole_extraction():
    assert kept({'items': [project(), project(title='Other', description='Another')]}) is None


@pytest.mark.parametrize('candidate', [
    {'items': []}, {'items': 'invalid'}, 'invalid', None,
    {'items': [education()] * 2},
])
def test_failures_that_are_not_item_specific_stay_whole_failures(candidate):
    assert kept(candidate) is None


def test_list_size_limits_stay_whole_output_failures():
    assert kept({'items': [education()], 'other_information': [{'block_id': 'b1', 'excerpt': 'BSc'}] * 161}) is None


def test_a_circular_relationship_between_items_is_not_kept():
    first = {**education(), 'supporting_items': [1]}
    second = {**skill(), 'supporting_items': [0]}
    assert kept({'items': [first, second]}) is None


def test_unreadable_entries_are_left_out_with_a_readable_name():
    unreadable = [{**project(), 'kind': 'invented'}, 'text', {**project(), 'title': ''}]
    result = kept({'items': [education(), *unreadable]})
    assert [i['kind'] for i in result.items] == ['education']
    assert result.left_out == ['Project Finch', 'An unreadable entry', 'A project']
    assert result.notices == ['3 parts of your CV could not be extracted after retrying and were left out.']


def test_a_schema_invalid_item_is_left_out_with_a_bounded_name():
    result = kept({'items': [education(), project(title='T ' * 300, description='D ' * 3000, evidence=[{'block_id': 'b2', 'excerpt': BLOCKS[1]['text']}] * 7)]})
    assert [i['kind'] for i in result.items] == ['education']
    assert len(result.left_out) == 1 and len(result.left_out[0]) <= 200


def test_an_item_citing_an_unknown_block_is_left_out():
    result = kept({'items': [education(), project(evidence=[{'block_id': 'zzz', 'excerpt': 'x'}, {'block_id': 'b2', 'excerpt': 'Not in CV'}])]})
    assert [i['kind'] for i in result.items] == ['education'] and result.left_out == ['Project Finch']


def test_other_information_keeps_only_what_verifies():
    result = kept({'items': [education()], 'other_information': [
        {'block_id': 'b1', 'excerpt': 'BSc Computing'}, {'block_id': 'b1', 'excerpt': 'BSc Computing'},
        {'block_id': 'b1', 'excerpt': 'Invented fact'}, {'block_id': 'zzz', 'excerpt': 'x'}]})
    assert result.other_information == [{'id': 'b1', 'location': 'Paragraph 1', 'excerpt': 'BSc Computing'}]
    assert result.other_dropped == 2
    assert result.unretrieved == [{'title': LEFT_OUT_TITLE, 'items': ['2 other details']}]


def test_relationships_to_kept_items_are_remapped_and_dropped_items_are_ignored():
    derived = {**skill(), 'supporting_items': [1, 3, 99, 0, 'x', 2]}
    result = kept({'items': [education(), project(), derived, {**project(), 'kind': 'invented'}]})
    by_kind = {i['kind']: i for i in result.items}
    assert set(by_kind) == {'education', 'skill'}
    assert by_kind['skill']['supporting_item_ids'] == [by_kind['education']['id']]


def test_semantic_support_is_reused_not_requested_again():
    calls = []
    paraphrase = {**education(), 'evidence': [{'block_id': 'b1', 'excerpt': 'Studied computing at Example University.'}]}
    def verify(blocks, refs):
        calls.append(refs)
        return frozenset((ref['block_id'], ref['excerpt']) for ref in refs if ref['block_id'] == 'b1')
    result = salvage({'items': [paraphrase, project()]}, BLOCKS, 'synthetic-cv', verify)
    assert len(calls) == 1 and [r['block_id'] for r in calls[0]] == ['b1', 'b2']
    assert [i['kind'] for i in result.items] == ['education'] and result.left_out == ['Project Finch']
    reused = salvage({'items': [paraphrase, project()]}, BLOCKS, 'synthetic-cv', verify, frozenset({('b1', 'Studied computing at Example University.')}))
    assert len(calls) == 1 and reused.items[0]['evidence'][0]['excerpt'] == 'Studied computing at Example University.'


def saved_with_unverified(*raw):
    """Items saved by an earlier release that kept an unverifiable section as unconfirmed; the last one is unconfirmed."""
    items = validate_extraction({'items': list(raw)}, BLOCKS, 'synthetic-cv')
    items[-1].update(provenance='inferred', support_uncertain=True, uncertainties=['claim'],
                     validation_issue={'status': 'unverified', 'code': 'source_excerpt', 'message': 'Explain it in the review chat to confirm it.'})
    return items


def verified_project():
    return project(evidence=[{'block_id': 'b2', 'excerpt': BLOCKS[1]['text']}])


def test_a_user_explanation_resolves_the_flag_and_flagged_skills_stay_uncertain():
    document = {'original_items': saved_with_unverified(education(), verified_project()), 'overlays': {}, 'clarifications': [], 'history': [], 'version': 1}
    flagged = next(i for i in effective_items(document) if i['kind'] == 'project')
    assert flagged['validation_issue'] and flagged['support_uncertain']
    assert all(c['support_uncertain'] for c in flagged['skill_claims'])
    document['overlays'] = {flagged['id']: {'description': 'I built the reporting tool.', '_field_sequences': {'description': 1}}}
    resolved = next(i for i in effective_items(document) if i['kind'] == 'project')
    assert 'validation_issue' not in resolved


def test_saved_unconfirmed_sections_still_become_review_topics():
    items = effective_items({'original_items': saved_with_unverified(skill(), verified_project()), 'overlays': {}, 'clarifications': [], 'history': [], 'version': 1})
    flagged_ids = {i['id'] for i in items if i.get('validation_issue')}
    assert {i['kind'] for i in items if i['id'] in flagged_ids} == {'project'}
    assert set(topic_ids(items)) == flagged_ids


def test_the_harness_keeps_a_partial_extraction_only_when_allowed():
    def build(allow):
        calls = []
        def model(blocks, candidate, feedback):
            calls.append(feedback)
            return {'items': [education(), project(), skill()]}, {'provider': 'synthetic', 'model': 'fixture', 'prompt_version': '1', 'schema_version': '1'}
        harness = ExtractionHarness('synthetic-cv', lambda: {'blocks': BLOCKS}, model, lambda _: None, checkpointer=saver(),
                                    thread_id='operation:1', verify_evidence=lambda _, refs: frozenset(), allow_partial=allow)
        return harness, calls
    strict, calls = build(False)
    with pytest.raises(EvidenceValidationError):
        strict.run()
    assert len(calls) == 2
    lenient, calls = build(True)
    result = lenient.run()
    assert len(calls) == 2 and [i['kind'] for i in result['items']] == ['education', 'skill']
    assert result['unretrieved'] == [{'title': LEFT_OUT_TITLE, 'items': ['Project Finch']}]
    assert result['partial_notices']


def worker_candidate(harness):
    """The default synthetic CV with its project citing text the CV does not contain."""
    items = harness[2].extract([{'id': 'b1', 'text': 'Education: Example University, Computing'},
                                {'id': 'b2', 'text': 'Project A: Team built a Python and SQL application.'},
                                {'id': 'b3', 'text': 'Independent SQL queries for a personal dataset.'}])[0]
    items['items'][1]['evidence'][0]['excerpt'] = 'Invented quotation'
    return items


def test_the_last_attempt_publishes_verified_items_and_lists_the_rest(harness):
    client, app, extractor, *_ = harness
    extractor.payload = worker_candidate(harness)
    cv = ready(harness)
    assert cv['error'] is None and cv['status'] == 'ready'
    assert [i['title'] for i in cv['items']] == ['Example University', 'SQL']
    assert cv['unretrieved'] == [{'title': LEFT_OUT_TITLE, 'items': ['Project A']}]
    assert any('could not be extracted' in notice for notice in cv['notices'])
    listed = client.get('/api/v1/cv').json()['cvs']
    assert next(item for item in listed if item['id'] == cv['id'])['unretrieved'] == cv['unretrieved']


def test_repaired_rejection_publishes_partial_without_restarting_extraction(harness, monkeypatch):
    from tests.test_extraction_harness import candidates
    candidate, _ = candidates()
    client, app, queued, calls = setup_provider(harness, monkeypatch, [candidate, candidate])
    app.state.worker.settings = replace(app.state.worker.settings, extraction_auto_retries=2)
    app.state.worker.run_once()
    result = read_result(client, queued)
    assert result['status'] == 'ready' and len(calls) == 2
    cv = client.get('/api/v1/cv/' + queued['id']).json()
    assert cv['items'] and all(not item.get('validation_issue') for item in cv['items'])
    assert cv['unretrieved'] and cv['unretrieved'][0]['items']


def test_a_section_left_out_of_the_extraction_is_not_raised_in_the_review_chat(harness):
    client, app, extractor, *_ = harness
    extractor.payload = worker_candidate(harness)
    cv, chat, provider = opened(harness)
    chat = send(client, chat, 'Review my CV', command='review')
    assert 'Project A' not in [t['title'] for t in chat['interview']['topics']]
    assert not any(t.get('validation') == 'unverified' for t in chat['interview']['topics'])
    assert not any('Heads up' in m['text'] for m in chat['messages'] if m['role'] == 'assistant')
