"""Review-time skill levels: rated by the model per skill, including skipped topics, from conclusive evidence."""
import asyncio
import time
from threading import Event
from uuid import uuid4
import pytest
from elo_shared.competence_scale import SCALE_VERSION
from app.conversation import interview
from app.domain.service import detail
from app.schemas.cv import ItemMutation
from app.domain.skill_levels import apply_skill_level_reviews, coverage, pending_sources, ratable, rating_failure, rating_ready, review_source, validate_level_review
from tests.conftest import stored_when
from tests.test_conversation_security import PREFIX, settled
from tests.test_cv_interview import fact, send, start_two_topics

METADATA = {'provider': 'synthetic', 'model': 'fixture', 'prompt_version': 'cv-skill-levels-1', 'schema_version': '1'}


def item(**changes):
    return {'id': 'item-1', 'kind': 'project', 'title': 'Pipeline', 'description': 'Built and ran a Python pipeline alone.',
        'removed': False, 'evidence': [{'id': 'b1', 'location': 'Page 1', 'excerpt': 'Built and ran a Python pipeline alone.'}],
        'review_evidence': [], 'skill_claims': [
            {'skill_id': 'skill:python', 'name': 'Python', 'attribution': 'personal', 'assistance': 'independent'},
            {'skill_id': 'skill:sql', 'name': 'SQL', 'attribution': 'team', 'assistance': 'unknown'}], **changes}


def document(**changes):
    return {'clarifications': [{'id': 'q1', 'item_id': 'item-1', 'status': 'answered', 'question': 'What did you do?',
        'answer': 'I designed it and fixed production failures for two years.'}], **changes}


def rating(**changes):
    return {'item_id': 'item-1', 'skill_name': 'Python', 'level': 7, 'rationale': 'Owned a production pipeline.',
            'evidence': [{'source_id': 'answer:q1', 'quote': 'fixed production failures for two years'}], **changes}


def test_source_gives_the_model_cv_and_review_answers_but_not_team_only_skills():
    source = review_source(document(), item(), 'deferred')
    assert [s['name'] for s in source['model']['skills']] == ['Python']
    assert source['model']['review_answers'][0]['id'] == 'answer:q1' and source['model']['review_status'] == 'deferred'
    assert source['fingerprint'] == review_source(document(), item())['fingerprint']


def test_a_topic_skip_reason_reaches_the_rater_without_invalidating_saved_levels():
    source = review_source(document(), item(), 'deferred', 'I have not done this yet')
    assert source['model']['skip_reason'] == 'I have not done this yet'
    assert source['fingerprint'] == review_source(document(), item())['fingerprint']


def test_supported_rating_is_kept_from_an_answer_or_the_cv():
    sources = [review_source(document(), item())]
    stored = validate_level_review({'levels': [rating()]}, sources)['item-1']
    assert stored['levels'][0]['level'] == 7 and stored['levels'][0]['evidence'][0]['location'] == 'Your review answer'
    cv_only = rating(evidence=[{'source_id': 'b1', 'quote': 'ran a Python pipeline alone'}])
    assert validate_level_review({'levels': [cv_only]}, sources)['item-1']['levels'][0]['evidence'][0]['location'] == 'Your CV'


@pytest.mark.parametrize('bad', [
    rating(skill_name='Rust'),
    rating(item_id='other'),
    rating(evidence=[]),
    rating(evidence=[{'source_id': 'answer:q1', 'quote': 'I am a world expert'}]),
    rating(evidence=[{'source_id': 'zz', 'quote': 'fixed production failures'}]),
])
def test_missing_or_unsupported_rating_assumes_basic_described_use(bad):
    source = review_source(document(), item())
    stored = validate_level_review({'levels': [bad]}, [source])['item-1']
    assert [(l['skill_id'], l['level'], l.get('assumed')) for l in stored['levels']] == [('skill:python', 3, True)]
    assert stored['levels'][0]['evidence'][0]['id'] == 'b1'
    assert pending_sources(document(skill_level_reviews={'item-1': stored}), [item()]) == []


def test_conflicting_evidence_is_labelled_uncertain_not_rated():
    source = review_source(document(), item())
    saved = document(skill_level_reviews=validate_level_review(
        {'levels': [rating(level=None, rationale='The CV and the answer disagree.', evidence=[])]}, [source]))
    claim = apply_skill_level_reviews(saved, [item()])[0]['skill_claims'][0]
    assert claim['skill_level']['level'] is None and claim['skill_level']['status'] == 'uncertain'
    assert coverage([item(skill_claims=[claim])])['share'] == 0


def test_model_level_cannot_exceed_the_evidence_ceiling():
    unexplained = item(skill_claims=[{'skill_id': 'skill:python', 'name': 'Python', 'attribution': 'personal', 'assistance': 'independent'}])
    source = review_source(document(clarifications=[]), unexplained)
    from_cv = rating(level=9, evidence=[{'source_id': 'b1', 'quote': 'ran a Python pipeline alone'}])
    assert validate_level_review({'levels': [from_cv]}, [source])['item-1']['levels'][0]['level'] == 6
    explained = review_source(document(), unexplained)
    assert validate_level_review({'levels': [rating(level=9)]}, [explained])['item-1']['levels'][0]['level'] == 9


def test_a_bare_skill_mention_is_rated_at_the_bottom():
    bare = item(kind='skill', title='Go', description='Listed skill.', skill_claims=[
        {'skill_id': 'skill:go', 'name': 'Go', 'attribution': 'unknown', 'assistance': 'unknown'}])
    assert ratable(bare)
    stored = validate_level_review({'levels': []}, [review_source(document(clarifications=[]), bare)])['item-1']
    assert stored['levels'][0]['level'] == 1


def test_review_applies_only_while_its_evidence_is_unchanged():
    source = review_source(document(), item())
    saved = document(skill_level_reviews=validate_level_review({'levels': [rating()]}, [source]))
    claims = apply_skill_level_reviews(saved, [item()])[0]['skill_claims']
    assert claims[0]['skill_level']['level'] == 7 and claims[0]['skill_level']['source'] == 'review'
    assert 'skill_level' not in claims[1]
    changed = item(description='Helped a little with a Python pipeline.')
    assert 'skill_level' not in apply_skill_level_reviews(saved, [changed])[0]['skill_claims'][0]
    assert len(pending_sources(saved, [changed])) == 1


def test_older_grade_remains_visible_until_the_scheduler_replaces_it():
    source = review_source(document(), item())
    legacy = validate_level_review({'levels': [rating()]}, [source])['item-1']
    del legacy['scale']
    saved = document(skill_level_reviews={'item-1': legacy})
    assert pending_sources(saved, [item()]) == [source]
    assert apply_skill_level_reviews(saved, [item()])[0]['skill_claims'][0]['skill_level']['level'] == 7
    message = 'Explain how closures retain access to variables in an enclosing scope.'
    saved['skill_level_reviews'] = validate_level_review({'levels': [rating(level=7.4, next_step=message)]}, [source])
    assert saved['skill_level_reviews']['item-1']['scale'] == SCALE_VERSION
    assert pending_sources(saved, [item()]) == []
    level = apply_skill_level_reviews(saved, [item()])[0]['skill_claims'][0]['skill_level']
    assert level['level'] == 7.4 and level['next_step'] == {'level': 8, 'message': message}


class Rater:
    def __init__(self, level=6, fail=False):
        self.calls, self.level, self.fail = [], level, fail

    def __call__(self, context):
        self.calls.append(context)
        if self.fail: raise ValueError('provider down')
        return {'levels': [{'item_id': source['id'], 'skill_name': skill['name'], 'level': self.level,
            'rationale': 'Described personal use in the CV.',
            'evidence': [{'source_id': 'description', 'quote': source['description']}]}
            for source in context['sources'] for skill in source['skills']]}, METADATA


def test_overlapping_skill_ratings_grade_each_source_once(harness, monkeypatch):
    _, app, *_ = harness
    cv, chat, provider = start_two_topics(harness)
    provider.rate_skill_levels = rater = Rater()
    service = app.state.conversations
    conversation = service.get('owner-a', chat['id'])
    conversation['interview_memory']['status'] = 'reviewed_with_gaps'
    run_in_threadpool = interview.run_in_threadpool

    async def concurrent_ratings():
        entered = asyncio.Event()
        release = asyncio.Event()

        async def delay_first_rating(operation, *args, **kwargs):
            if operation == service.rate_skill_levels and not entered.is_set():
                entered.set()
                await release.wait()
            return await run_in_threadpool(operation, *args, **kwargs)

        monkeypatch.setattr(interview, 'run_in_threadpool', delay_first_rating)
        owner = {'id': 'owner-a'}
        publishing = asyncio.create_task(interview.InterviewHarness(service).rate_skill_levels(owner, conversation))
        await asyncio.wait_for(entered.wait(), timeout=5)
        reading = asyncio.create_task(interview.InterviewHarness(service).rate_skill_levels(owner, conversation))
        await asyncio.sleep(0)
        release.set()
        await asyncio.gather(publishing, reading)

    asyncio.run(concurrent_ratings())
    stored = service.cv.get('owner-a', cv['id'])
    assert len(stored['skill_level_reviews']) == 2
    assert len(rater.calls) == 1


def test_fast_reply_waits_for_the_previous_topics_rating_without_pausing(harness, monkeypatch):
    client, app, *_ = harness
    cv, chat, provider = start_two_topics(harness)
    rating, release, interpreting = Event(), Event(), Event()
    rater = Rater()

    def busy(context):
        rating.set()
        assert release.wait(5)
        return rater(context)

    provider.rate_skill_levels = busy
    first = chat['active_question']['item_id']
    chat = send(client, chat, 'Skip this topic.', command='skip_topic', item_id=first)
    assert chat['active_question']['item_id'] != first
    service = app.state.conversations
    route = service.route

    def track_turn(*args):
        interpreting.set()
        return route(*args)

    try:
        assert rating.wait(5)
        monkeypatch.setattr(service, 'route', track_turn)
        response = client.post(f"{PREFIX}/{chat['id']}/messages", json={
            'mutation_id': str(uuid4()), 'expected_revision': chat['revision'], 'text': 'Why are you asking?'})
        assert response.status_code == 200
        assert response.json()['messages'][-1]['actions'][0]['status'] == 'pending'
        assert not interpreting.wait(.3)
    finally:
        release.set()
    saved = settled(client, chat['id'])
    assert saved['interview']['status'] == 'reviewing' and saved['active_question'] == chat['active_question']
    assert [call['task'] for call in provider.calls].count('cv_interview_interpret') == 1
    assert list(service.cv.get('owner-a', cv['id'])['skill_level_reviews']) == [first]
    assert len(rater.calls) == 1


@pytest.mark.parametrize('outcome', ['rated', 'failed', 'edited'])
def test_fast_factual_answer_survives_only_the_previous_topics_rating(harness, outcome, monkeypatch):
    client, app, *_ = harness
    cv, chat, provider = start_two_topics(harness)
    rating, release = Event(), Event()
    rater = Rater(fail=outcome == 'failed')

    rate = interview.InterviewHarness.rate_pending_skill_levels

    async def busy(self, owner, conversation):
        rating.set()
        assert await asyncio.to_thread(release.wait, 5)
        return await rate(self, owner, conversation)

    monkeypatch.setattr(interview.InterviewHarness, 'rate_pending_skill_levels', busy)
    provider.rate_skill_levels = rater
    first = chat['active_question']['item_id']
    chat = send(client, chat, 'Skip this topic.', command='skip_topic', item_id=first)
    active = chat['active_question']
    text = 'I personally wrote the SQL queries for my dataset.'
    provider.evaluation = {'intent': 'answer', 'reply': 'Thanks for clarifying.',
        'actions': [{'kind': 'clarify', 'item_id': active['item_id'], 'question_id': active['id'], 'excerpt': text}],
        'interpretations': [{'item_id': active['item_id'], 'resolution': 'partial',
            'review_evidence': [fact('personal_contribution', text, 'Wrote the queries', attribution='personal')],
            'remaining_uncertainties': [active.get('uncertainty', 'claim')]}]}
    try:
        assert rating.wait(5)
        response = client.post(f"{PREFIX}/{chat['id']}/messages", json={
            'mutation_id': str(uuid4()), 'expected_revision': chat['revision'], 'text': text})
        assert response.status_code == 200
        assert response.json()['messages'][-1]['actions'][0]['status'] == 'pending'
        if outcome == 'edited':
            service = app.state.conversations.cv
            doc = service.get('owner-a', cv['id'])
            service.edit('owner-a', cv['id'], first, ItemMutation(
                expected_version=doc['version'], mutation_id=uuid4(), action='update', title='Changed elsewhere'))
    finally:
        release.set()
    saved = settled(client, chat['id'])
    actions = [a for m in saved['messages'][len(chat['messages']):] for a in m['actions']]
    doc = app.state.conversations.cv.get('owner-a', cv['id'])
    answers = [q['answer'] for q in doc['clarifications'] if q['id'] == active['id']]
    if outcome == 'edited':
        assert actions[0]['status'] == 'stale'
        assert text not in answers
        assert first in doc['skill_level_reviews']
    else:
        assert [(a['kind'], a['status']) for a in actions] == [('route', 'saved'), ('clarify', 'saved')]
        assert answers == [text]
        assert first in doc['skill_level_failures' if outcome == 'failed' else 'skill_level_reviews']


def test_skipped_topics_are_rated_from_the_cv(harness):
    client, app, *_ = harness
    cv, chat, provider = start_two_topics(harness)
    provider.rate_skill_levels = rater = Rater()
    first = chat['active_question']['item_id']
    chat = send(client, chat, 'Skip this topic.', command='skip_topic', item_id=first)
    stored = stored_when(app, cv, lambda d: len(d.get('skill_level_reviews') or {}) == 1)
    assert list(stored['skill_level_reviews']) == [first]
    assert rater.calls[0]['sources'][0]['review_status'] == 'deferred'
    view = detail(stored)
    claims = next(i for i in view['items'] if i['id'] == first)['skill_claims']
    assert {c['skill_level']['level'] for c in claims} == {6}
    assert all(c['skill_level']['source'] == 'review' for c in claims)
    assert next(s for s in view['skills'] if s['name'] == 'Python')['skill_level']['level'] == 6
    listed = client.get('/api/v1/cv/skills', params={'cv_id': cv['id']})
    assert listed.status_code == 200
    python = next(skill for skill in listed.json()['skills'] if skill['name'] == 'Python')
    assert python['level']['level'] == 6 and python['level']['next_step']['level'] == 7
    assert stored['effective_version'] == cv['effective_version']
    chat = send(client, chat, 'Skip all remaining topics.', command='skip_remaining', item_id=None)
    stored = stored_when(app, cv, lambda d: len(d.get('skill_level_reviews') or {}) == 2
                         and d.get('profile_reviewed_effective_version') == d['effective_version'])
    assert len(stored['skill_level_reviews']) == 2 and chat['interview']['status'] == 'reviewed_with_gaps'
    assert stored['profile_reviewed_effective_version'] == stored['effective_version']
    assert len(rater.calls) == 2
    assert coverage(detail(stored)['items'])['share'] >= 0.9


def test_rating_failure_never_loses_the_turn(harness):
    client, app, *_ = harness
    cv, chat, provider = start_two_topics(harness)
    provider.rate_skill_levels = rater = Rater(fail=True)
    chat = send(client, chat, 'Skip all remaining topics.', command='skip_remaining', item_id=None)
    assert chat['interview']['status'] == 'reviewed_with_gaps'
    stored = stored_when(app, cv, lambda d: d.get('profile_reviewed_effective_version') == d['effective_version'] and d.get('skill_level_failures'))
    assert 'skill_level_reviews' not in stored
    assert stored.get('skill_level_failures')
    assert coverage(detail(stored)['items'])['share'] >= 0.9
    assert pending_sources(stored, detail(stored)['items'])
    conversation = app.state.conversations.get('owner-a', chat['id'])
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline and app.state.conversations.skill_rating_lock('owner-a', cv['id']).locked():
        time.sleep(.01)
    asyncio.run(interview.InterviewHarness(app.state.conversations).rate_skill_levels({'id': 'owner-a'}, conversation))
    assert len(rater.calls) == 1


def test_rating_failure_backoff_is_scoped_to_exact_source_fingerprint():
    source = review_source(document(), item())
    first = rating_failure(source, {}, 1000)
    assert first['attempts'] == 1 and first['retry_at'] == 1060
    assert not rating_ready(source, {'item-1': first}, 1059)
    assert rating_ready(source, {'item-1': first}, 1060)
    second = rating_failure(source, first, 1060)
    assert second['attempts'] == 2 and second['retry_at'] == 1180
    changed = review_source(document(), item(description='Changed personal work.'))
    assert rating_ready(changed, {'item-1': second}, 1061)
    assert rating_failure(changed, second, 1061)['attempts'] == 1


def test_missing_model_rating_keeps_unverified_cv_evidence_uncertain():
    unverified = item(validation_issue={'status': 'unverified'})
    source = review_source(document(clarifications=[]), unverified)
    stored = validate_level_review({'levels': []}, [source])['item-1']
    assert stored['levels'][0]['level'] is None
    assert stored['levels'][0]['evidence'] == []


def test_completed_review_projects_fallback_without_overwriting_a_supported_level():
    source_item = item()
    stored = document(effective_version=2, profile_reviewed_effective_version=2)
    projected = apply_skill_level_reviews(stored, [source_item])
    level = projected[0]['skill_claims'][0]['skill_level']
    assert level['level'] == 3 and 'assumed' in level['rationale']
    assert level['next_step']['level'] == 4
    assert 'skill_level_reviews' not in stored
    assert pending_sources(stored, projected)
    supported = item()
    supported['skill_claims'][0]['skill_level'] = {'level': 5, 'rationale': 'Independent work.', 'source': 'cv', 'evidence': []}
    assert apply_skill_level_reviews(stored, [supported])[0]['skill_claims'][0]['skill_level']['level'] == 5


def test_incomplete_review_does_not_project_missing_ratings():
    assert 'skill_level' not in apply_skill_level_reviews(
        document(effective_version=2, profile_reviewed_effective_version=None), [item()])[0]['skill_claims'][0]
