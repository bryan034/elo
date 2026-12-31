import asyncio
from collections import Counter
from dataclasses import replace
import json
from pathlib import Path
from uuid import uuid4

import pytest

from app.feedback.agent import ProviderError, Reply, RunStopped, investigate
from app.feedback.catalogue import DEMO, EARLIER, PRESETS
from app.feedback.intake import redact
from app.feedback.offline import simulate
from app.feedback.tools import DEFINITIONS, ReadTools, issues_from

CASES = json.loads((Path(__file__).parent / 'fixtures/feedback_cases.json').read_text(encoding='utf-8'))


def tools_for(area, text, situation='open'):
    fixtures = {'open': (DEMO,), 'closed': (replace(DEMO, state='closed'),),
                'different': (replace(DEMO, symptom='Notification stayed unread'),), 'absent': ()}
    earlier = [{'_id': str(uuid4()), 'text': prose} for surface, prose in EARLIER if surface == area]
    row = {'_id': str(uuid4()), 'area': area, 'text': redact(text)}
    return ReadTools(row, lambda *_: earlier, lambda: issues_from([], fixtures[situation]))


def test_labeled_simulation():
    assert len({case['text'] for case in CASES}) == len(CASES) >= 30
    counts = Counter(case['expected'] for case in CASES)
    assert set(counts) == {'create_issue', 'link_issue', 'clarify', 'explain', 'escalate'}
    assert min(counts.values()) >= 6
    matrix, failed = Counter(), []
    links, correct = 0, 0
    for index, case in enumerate(CASES):
        tools = tools_for(case['area'], case['text'], case.get('issue', 'open'))
        result = asyncio.run(investigate(tools, simulate))
        proposal = result['proposal']
        predicted = proposal['action']
        matrix[case['expected'], predicted] += 1
        if predicted == 'link_issue':
            links += 1
            if proposal['target'] == case.get('target'):
                correct += 1
        if proposal['target'] != case.get('target') or predicted != case['expected']:
            failed.append((index + 1, case['expected'], predicted, proposal['target']))
        assert set(proposal['evidence_ids']) <= {'report', *result['evidence']}
        assert proposal['action'] != 'clarify' or proposal['draft'].endswith('?')
        assert all(claim.startswith('Report: ') or claim in
                   [item.get('text') for item in result['evidence'].values()] for claim in proposal['observed_facts'])
    print(f'Offline simulation {dict(matrix)}, link targets {correct}/{links}, failures {failed}')
    assert not failed


@pytest.mark.parametrize('area,text,expected', [
    ('other', 'My password changed without me', 'escalate'),
    ('sign_in', 'I cannot access my account', 'escalate'),
    ('settings', 'A stranger can see my private profile', 'escalate'),
    ('other', 'My private workspace is showing the profile of a different user', 'escalate'),
    ('other', 'My account was taken over.', 'escalate'),
    ('settings', 'I lost access to my account after a change I did not make.', 'escalate'),
    ('other', 'My credit card number is visible to others.', 'escalate'),
    ('other', 'I paid twice for the same subscription.', 'escalate'),
    ('sign_in', 'I think my login was compromised.', 'escalate'),
    ('notifications', 'I swiped right on the bell and the entire app crashed.', 'clarify'),
    ('notifications', 'Swiped left on the bell then clicked the right arrow. Notifications are blank.', 'clarify'),
    ('notifications', 'The profile view froze when I swiped right.', 'clarify'),
    ('notifications', 'I swipe right on the bell panel and it does nothing. It stays open.', 'clarify'),
    ('notifications', 'I hit × on a dialog in the panel and it reappeared.', 'clarify'),
    ('notifications', 'I cleared a notification but the unread badge came back.', 'clarify'),
    ('notifications', 'The panel is unclear when I return to the app', 'clarify'),
    ('notifications', 'I deleted one notification and it never came back', 'clarify'),
    ('notifications', 'I hit × to clear a stack and all the alerts came back', 'clarify'),
    ('notifications', 'I cleared the list and the notification returned', 'clarify'),
    ('notifications', 'I deleted a message and the page came back', 'clarify'),
    ('calendar', 'I saved a block at 9am and refreshed twice. The block is not missing.', 'clarify'),
    ('calendar', 'I saved a block for 9am, then reopened a different week twice. It was empty.', 'clarify'),
    ('calendar', 'I saved a block at 9am. I never refreshed it twice and the grid is empty.', 'clarify'),
    ('calendar', 'I saved a block for 27:90, refreshed twice and the day is empty.', 'clarify'),
])
def test_conservative_routing(area, text, expected):
    result = asyncio.run(investigate(tools_for(area, text), simulate))
    assert result['proposal']['action'] == expected


def test_questions_do_not_claim_an_unreported_event():
    question = tools_for('notifications', 'Does a right swipe on the bell clear notifications?')
    waiting = tools_for('sign_in', 'LinkedIn is stuck waiting for the redirect.')
    swipe = asyncio.run(investigate(question, simulate))['proposal']
    sign_in = asyncio.run(investigate(waiting, simulate))['proposal']
    assert swipe['action'] == 'explain' and 'dismissed' not in swipe['summary'].lower()
    assert sign_in['action'] == 'clarify' and 'cancel' not in str(sign_in).lower()


def test_showcase_counts_and_call_pairing():
    captured = []

    async def capture(messages, definitions):
        if not captured:
            assert DEMO.id not in json.dumps([messages, definitions])
        captured.append(json.loads(json.dumps(messages)))
        assert len(definitions) == 4
        return await simulate(messages, definitions)

    tools = tools_for(*PRESETS[0])
    result = asyncio.run(investigate(tools, capture))
    assert [step['name'] for step in result['trace']] == [
        'model', 'search_similar_feedback', 'search_issues', 'lookup_product_behavior',
        'model', 'get_issue', 'model', 'policy']
    assert result['evidence']['similar']['count'] == 2
    assert result['evidence']['similar']['including_subject'] == 3
    assert result['proposal']['target'] == 'DEMO-17'
    last = captured[-1]
    assert [m['tool_call_id'] for m in last if m['role'] == 'tool'] == [
        c['id'] for m in last if m['role'] == 'assistant' for c in m['tool_calls']]
    assert all(prose not in json.dumps(captured, ensure_ascii=False) for _, prose in EARLIER)
    assert 'possible explanation' in result['evidence']['fact:restore']['text']


def test_tools_are_bounded_and_whitelisted():
    tools = tools_for(*PRESETS[0])
    assert {d['function']['name'] for d in DEFINITIONS} == {
        'search_similar_feedback', 'search_issues', 'get_issue', 'lookup_product_behavior'}
    for name, raw in [
        ('close_issue', '{}'), ('get_issue', '{"issue_id":"DEMO-17"}'), ('search_issues', '{'),
        ('search_issues', '{"area":"cv","terms":["review"]}'),
        ('search_similar_feedback', '{"area":"notifications","terms":["delete"],"days":91}'),
        ('search_similar_feedback', '{"area":"notifications","terms":["delete"],"days":true}'),
        ('lookup_product_behavior', '{"area":"notifications","topic":"../../arbitrary"}'),
        ('lookup_product_behavior', '{"area":"notifications","topic":"swipe","owner":"other"}'),
    ]:
        with pytest.raises(ValueError):
            tools.dispatch(name, raw)
    assert tools.evidence == {}


def test_failed_search_cannot_grant_an_unseen_issue():
    tools = tools_for(*PRESETS[0], 'absent')
    with pytest.raises(ValueError, match='Wrong search terms'):
        tools.dispatch('search_issues', '{"area":"notifications","terms":["swipe"]}')
    assert tools.dispatch('search_issues', '{"area":"notifications","terms":["delete","return"]}')['items'] == []
    tools.issues[DEMO.id] = DEMO
    with pytest.raises(ValueError):
        tools.dispatch('search_issues', '{"area":"notifications","terms":["delete","return"]}')
    with pytest.raises(ValueError):
        tools.dispatch('get_issue', '{"issue_id":"DEMO-17"}')
    assert not tools.candidates


def test_retrieval_excludes_the_subject_and_deduplicates_by_receipt():
    tools = tools_for(*PRESETS[0])
    records = [tools.row] + [{'_id': 'earlier', 'text': PRESETS[0][1]}] * 3
    tools.earlier = lambda *_: records
    result = tools.dispatch('search_similar_feedback', '{"area":"notifications","terms":["delete","return"],"days":1}')
    assert result['receipts'] == ['earlier'] and result['count'] == 1 and result['including_subject'] == 2


def test_private_inputs_never_reach_the_model_or_trace():
    sent = []
    private = ['fake@example.test', 'S1234567D', '+65 9123 4567', 'https://example.test/private',
               'sk-fake_private_key', 'private-passphrase', 'private-bearer']
    raw = ' '.join(private[:5]) + ' password: private-passphrase Bearer private-bearer'
    tools = tools_for('other', raw)
    tools.row.update(owner='private-owner', mutation_id='private-mutation')
    assert redact(tools.row['text']) == tools.row['text']

    async def capture(messages, definitions):
        sent.append(json.dumps(messages))
        return await simulate(messages, definitions)

    review = asyncio.run(investigate(tools, capture))
    assert review['proposal']['action'] == 'escalate'
    assert not any(item in str((sent, review, tools.row['text'])) for item in private + ['private-owner', 'private-mutation'])


def test_deadline_checked_even_when_the_provider_does_not_yield(monkeypatch):
    clock = [0]
    monkeypatch.setattr('app.feedback.agent.monotonic', lambda: clock[0])

    async def late(messages, definitions):
        clock[0] = 46
        return await simulate(messages, definitions)

    with pytest.raises(RunStopped, match='timed out'):
        asyncio.run(investigate(tools_for(*PRESETS[0]), late, seconds=100))


def test_one_bounded_repair():
    turns = []

    async def repair(messages, definitions):
        turns.append(1)
        if len(turns) == 1:
            return Reply({'content': 'malformed'})
        assert messages[-1]['content'].startswith('Repair')
        return Reply({'content': json.dumps({
            'area': 'cv', 'category': 'review', 'severity': 'medium', 'action': 'clarify',
            'missing_information': 'review_step', 'uncertainty': 'insufficient',
            'evidence_ids': ['report'], 'target': None, 'target_revision': None,
        })})

    review = asyncio.run(investigate(tools_for(*PRESETS[3]), repair))
    assert len(turns) == 2 and review['trace'][-1]['retry'] == 1
    assert review['proposal']['action'] == 'clarify'


@pytest.mark.parametrize('change', [
    {'evidence_ids': ['report', 'invented']}, {'target': 'DEMO-17'}, {'draft': '<script>bad()</script>'},
    {'summary': 'Confirmed root cause in all live builds'}, {'action': 'create_issue', 'uncertainty': 'unverified'},
])
def test_no_invented_evidence_or_unsupported_prose(change):
    async def forge(messages, definitions):
        answer = await simulate(messages, definitions)
        if 'content' in answer.message:
            answer.message['content'] = json.dumps({**json.loads(answer.message['content']), **change})
        return answer

    with pytest.raises(RunStopped):
        asyncio.run(investigate(tools_for(*PRESETS[1]), forge))


def test_a_retrieved_fact_for_a_different_action_cannot_be_cited_as_support():
    tools = tools_for(*PRESETS[1])
    arguments = '{"area":"notifications","topic":"restore"}'
    with pytest.raises(ValueError, match='Wrong symptom'):
        tools.dispatch('lookup_product_behavior', arguments)
    tools.evidence['fact:restore'] = tools_for(*PRESETS[0]).dispatch('lookup_product_behavior', arguments)

    async def irrelevant(messages, definitions):
        answer = await simulate(messages, definitions)
        if 'content' in answer.message:
            proposal = json.loads(answer.message['content'])
            proposal['evidence_ids'].append('fact:restore')
            answer.message['content'] = json.dumps(proposal)
        return answer

    with pytest.raises(RunStopped):
        asyncio.run(investigate(tools, irrelevant))


@pytest.mark.parametrize('failure', ['forged', 'unknown', 'malformed', 'repeated', 'overflow', 'throttled', 'unavailable', 'timeout'])
def test_failures_stop_without_an_action(failure):
    turns = []

    async def bad(messages, definitions):
        turns.append(len(messages))
        if failure == 'timeout':
            await asyncio.sleep(1)
        if failure in ('throttled', 'unavailable'):
            raise ProviderError(failure)
        if failure == 'forged':
            answer = await simulate(messages, definitions)
            if 'content' in answer.message:
                proposal = json.loads(answer.message['content'])
                proposal['evidence_ids'].append('invented')
                answer.message['content'] = json.dumps(proposal)
            return answer
        function = {'name': 'close_ticket' if failure == 'unknown' else 'lookup_product_behavior',
                    'arguments': '{' if failure == 'malformed' else '{"area":"notifications","topic":"swipe"}'}
        return Reply({'tool_calls': [{'type': 'function', 'id': f'call_{len(turns)}_{i}', 'function': function}
                                      for i in range(9 if failure == 'overflow' else 1)]})

    with pytest.raises(RunStopped) as stopped:
        asyncio.run(investigate(tools_for(*PRESETS[1]), bad, seconds=0.1))
    assert len(turns) <= 3
    assert 'close_ticket' not in str(stopped.value.trace)
    if failure == 'timeout':
        assert stopped.value.reason == 'Investigation timed out'
