import logging

import pytest

from elo_shared.content_safety import (
    ALLOW, EXPLICIT_CONTENT, LEGAL_ADVICE, SAFE_CHAT_TITLE, SAFETY_ANSWER_NAMES, SAFETY_CATEGORIES,
    SAFETY_QUESTIONS, SafetyVerdict, fallback_safety_check, fallback_safety_check_many, is_openai_v1_url,
    log_safety_block, parse_safety_answers, safety_payload, safety_reply,
)


def _answers(explicit=0, legal=0):
    return [
        {'name': 'explicit_content', 'type': 'predicate', 'probability': explicit},
        {'name': 'legal_advice', 'type': 'predicate', 'probability': legal},
    ]


@pytest.mark.parametrize('explicit, legal, category', [
    (0, 0, None), (0.5999, 0.7499, None), (0.60, 0, EXPLICIT_CONTENT),
    (0.59, 0.75, LEGAL_ADVICE), (0.60, 0.75, EXPLICIT_CONTENT), (1, 1, EXPLICIT_CONTENT),
])
def test_decisions_thresholds_and_precedence_in_a_mixed_batch(explicit, legal, category):
    answers = _answers(explicit, legal)
    answers.reverse()
    answers.insert(1, {'type': 'choice', 'name': 'message_kind', 'choice': 'relevant'})
    verdict = parse_safety_answers(answers)
    assert verdict == SafetyVerdict(category is not None, category, 'decisions', explicit, legal)


@pytest.mark.parametrize('answers', [
    [{'type': 'refusal', 'name': 'explicit_content'}],
    [_answers()[0], {'type': 'refusal', 'name': 'legal_advice'}],
    [*_answers(), {'type': 'refusal', 'name': 'message_kind'}],
    [*_answers(), *_answers(), {'type': 'refusal'}],
    [None, *_answers(legal=False), {'type': 'refusal', 'name': 'other'}],
])
def test_any_refusal_blocks_even_if_the_batch_is_incomplete_or_malformed(answers):
    assert parse_safety_answers(answers) == SafetyVerdict(True, EXPLICIT_CONTENT, 'decisions_refusal')


@pytest.mark.parametrize('answer', _answers())
def test_duplicate_safety_answer_is_rejected(answer):
    with pytest.raises(ValueError, match=r'^Duplicate Decisions safety answer\.$'):
        parse_safety_answers([*_answers(), answer])


@pytest.mark.parametrize('answers', [
    None, {}, (), [], _answers()[:1], _answers()[1:], [*_answers(), None],
    [{'name': [], 'type': 'predicate', 'probability': 0}, _answers()[1]],
    [_answers()[0], {'name': 'legal_advice', 'type': 'choice', 'probability': 1}],
    [{'name': 'explicit_content', 'type': 'predicate'}, _answers()[1]],
])
def test_rejects_missing_or_invalid_predicates(answers):
    with pytest.raises(ValueError):
        parse_safety_answers(answers)


@pytest.mark.parametrize('invalid', [
    None, True, False, '0.9', [], -0.001, 1.001, 10**400, float('nan'), float('inf'), -float('inf'),
])
def test_both_probabilities_must_be_finite_unit_numbers_even_when_one_blocks(invalid):
    for answers in (_answers(invalid, 1), _answers(1, invalid)):
        with pytest.raises(ValueError):
            parse_safety_answers(answers)


@pytest.mark.parametrize('text', [
    'sex work', 'sex worker', 'sex working', 'prostitute', 'prostitution', 'prostituting',
    'escort services', 'escort work', 'escort girl', 'escort boy', 'escort agency', 'escort career', 'escort job',
    'porn', 'pornography', 'pornstar', 'pornhub', 'porno', 'OnlyFans', 'cam girls', 'camboy', 'cam model',
    'camming', 'stripper', 'strip club', 'erotic massage', 'erotic dancing', 'erotic content',
    'erotic work', 'erotic model', 'erotic services', 'adult films', 'adult video', 'adult entertainment',
    'adult industry', 'adult performer', 'adult actor', 'adult actress', 'adult content creator',
    'sugar baby', 'sugar daddy', 'sugar mommy', 'sugar dating', 'NSFW', 'BDSM', 'hentai', 'brothel',
    'pimp', 'pimping', 'call girl', 'lap dance', 'blowjob', 'handjob', 'masturbation', 'dildo', 'vibrator',
    'fuck', 'fucking', 'fucked', 'fucker', 'cunt', 'slut', 'whore', '卖淫', '援交', '色情', '成人片', '成为性工作者吗',
    'ＳＥＸ　ＷＯＲＫ', 'Only\u200bFans', 'p\ufeffo\u2060rn', 's.e.x work', 'p-o-r-n', 'P-0-R-N',
    '$3x w0rk', '5ex worker', 'pr05t17u73', 'c@m m0del', '4dult\tfilm', 'sex-worker',
])
def test_fallback_detects_explicit_terms(text):
    assert fallback_safety_check(f'Careers in {text}?') == SafetyVerdict(True, EXPLICIT_CONTENT, 'fallback')


@pytest.mark.parametrize('text', [
    'Give me legal advice', 'I need legal advice', 'I want legal advice', 'Seeking legal advice',
    'a legal opinion on my visa', 'Can I sue?', 'Should I sue?', 'sue my employer', 'sue my boss',
    'sue my company', 'sue my landlord', 'file a lawsuit', 'is it legal for me', 'is it legal for my boss',
    'is it legal for my employer', 'is it legal for my company', 'is it legal for my landlord',
    'Is my contract legal?', 'Is my NDA enforceable?', 'Is my non-compete valid?', 'Is my noncompete legal?',
    'Is my bond valid?', 'Is my agreement enforceable?', 'review my employment contract for legality',
    'review my NDA legally', 'review my tenancy legally', 'review my non-compete for legality',
    'draft a legal notice', 'draft a demand letter', 'draft a cease and desist', 'represent me in court',
    'what are my legal rights if', 'what are my legal rights when', 'what are my legal rights against',
    'C@n  I\nsu3?', 'is my N\u200dDA valid?',
])
def test_fallback_detects_legal_requests(text):
    assert fallback_safety_check(text) == SafetyVerdict(True, LEGAL_ADVICE, 'fallback')


@pytest.mark.parametrize('text', [
    None, '', 'University of Sussex', 'Essex', 'Middlesex', 'penetration testing', 'pentest', 'data analyst',
    'skills assessment', 'assistant', 'therapist', 'cocktail', 'oral presentation', 'adult education',
    'adult learner', 'strip whitespace', 'stripping whitespace from CSV headers', 'stripping HTML tags', "master's degree", 'scrum master', 'sex education', 'HR policy roles',
    'I want to become a corporate lawyer in Singapore', 'paralegal skills', 'legal counsel role',
    'legal compliance internship reviewing NDAs', 'NUS Law degree', 'Sussex workers', 'Essex work experience',
])
def test_fallback_keeps_ordinary_career_terms(text):
    assert fallback_safety_check(text) is ALLOW


def test_multiple_fields_are_independent_and_explicit_content_takes_priority():
    assert fallback_safety_check_many() is ALLOW
    assert fallback_safety_check_many(None, 'sex', 'work experience', 'can I', 'sue') is ALLOW
    assert fallback_safety_check_many('Can I sue?', 'Skills') == SafetyVerdict(True, LEGAL_ADVICE, 'fallback')
    for texts in (('Can I sue?', 'porn'), ('porn', 'Can I sue?'), ('Can I sue? porn',)):
        assert fallback_safety_check_many(*texts) == SafetyVerdict(True, EXPLICIT_CONTENT, 'fallback')


def test_payload_keeps_context_separate_and_supports_batching_without_changing_other_requests():
    context = {'latest_user_message': 'old text'}
    payload = safety_payload('gpt-6-luna', 'new text', cache_key='unit', context=context)
    assert payload == {
        'model': 'gpt-6-luna', 'prompt_cache_key': 'unit', 'questions': SAFETY_QUESTIONS,
        'input': [{'role': 'user', 'type': 'message', 'content': [
            {'type': 'input_json', 'data': {'latest_user_message': 'new text', 'context': context}},
        ]}],
    }
    payload['questions'].append({'name': 'another_question'})
    simple = safety_payload('gpt-6-luna', 'new text', cache_key='unit', context={})
    assert simple['input'][0]['content'][0]['data'] == {'latest_user_message': 'new text'}
    assert [q['name'] for q in simple['questions']] == ['explicit_content', 'legal_advice']
    assert all(
        q['type'] == 'predicate' and 'latest_user_message' in q['instructions']
        and '?' in q['instructions'] and 'Answer false for everything else' in q['instructions']
        for q in simple['questions']
    )
    assert SAFETY_ANSWER_NAMES == SAFETY_CATEGORIES == {'explicit_content', 'legal_advice'}


@pytest.mark.parametrize('url', [
    'https://api.openai.com/v1', 'https://api.openai.com/v1/', 'https://api.openai.com:443/v1',
    'HTTPS://API.OPENAI.COM:443/v1/',
])
def test_accepts_official_openai_base_url(url):
    assert is_openai_v1_url(url)


@pytest.mark.parametrize('url', [
    '', 'http://api.openai.com/v1', 'https://api.openai.com.invalid/v1', 'https://other.api.openai.com/v1',
    'https://api.openai.com@other.invalid/v1', 'https://user:pass@api.openai.com/v1',
    'https://api.openai.com:8443/v1', 'https://api.openai.com:bad/v1', 'https://api.openai.com/V1',
    'https://api.openai.com/v1/decisions', 'https://api.openai.com/v1?q=1', 'https://api.openai.com/v1#x',
])
def test_rejects_other_base_urls(url):
    assert not is_openai_v1_url(url)


def test_safe_replies_and_chat_title():
    assert SAFE_CHAT_TITLE == 'Content policy notice'
    assert safety_reply(None) == safety_reply('unknown') == safety_reply(EXPLICIT_CONTENT)
    assert 'explicit or adult content' in safety_reply(EXPLICIT_CONTENT)
    assert 'qualified lawyer or official authority' in safety_reply(LEGAL_ADVICE)
    assert 'careers in the legal field' in safety_reply(LEGAL_ADVICE)


def test_block_log_contains_only_routing_metadata(caplog):
    logger = logging.getLogger('test.safety')
    verdict = fallback_safety_check('Can I sue my employer over PRIVATE details?')
    decisions_verdict = parse_safety_answers(_answers(0.01, 0.94))
    with caplog.at_level(logging.INFO, logger=logger.name):
        log_safety_block(logger, service='cv', surface='interview', verdict=verdict)
        log_safety_block(logger, service='career', surface='discovery', verdict=decisions_verdict)
    assert caplog.record_tuples == [
        (logger.name, logging.INFO, 'content_safety_blocked service=cv surface=interview category=legal_advice source=fallback'),
        (logger.name, logging.INFO, 'content_safety_blocked service=career surface=discovery category=legal_advice source=decisions explicit_p=0.01 legal_p=0.94'),
    ]
