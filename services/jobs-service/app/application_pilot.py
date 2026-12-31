import os
from datetime import timedelta
from typing import Annotated
from uuid import uuid4
from zoneinfo import ZoneInfo

from elo_shared.runtime import Problem, authenticated, digest
from fastapi import Depends, Path
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError
from starlette.concurrency import run_in_threadpool as thread

from app.application_cv import choices, original
from app.schemas import (IDENTIFIER, ApplicationDraft, ApplicationReview, PilotApplication, SubmitApplication,
                         TestForm, TestPosting)
from app.store import MAX_HISTORY
from app.local_employer import check_test_answers, outcome, prefill

PREFIX = '/api/v1/jobs/pilot/postings'
PostingId = Annotated[str, Path(pattern=IDENTIFIER)]
REVIEW_WINDOW = timedelta(minutes=10)


def enabled():
    return os.getenv('APP_ENV') == 'development' and os.getenv('ELO_JOB_APPLICATIONS') == 'true'


def owner_post(owner, identifier):
    return {'_id': digest([owner, identifier]), 'user_id': owner}


def unavailable_review():
    return Problem('The review changed or expired. Review the application again.', 409, 'review_changed')


def uncertain():
    return Problem('Delivery is uncertain. Check your tracker and do not submit again.', 409, 'delivery_uncertain')


def check_attempt(store, owner, identifier, review_id=None, now=None):
    attempt = store.attempts.find_one(owner_post(owner, identifier))
    if attempt and attempt['state'] == 'received':
        raise Problem('This test application was already received. Do not submit again.', 409, 'already_submitted')
    if attempt and attempt['state'] == 'uncertain':
        raise uncertain()
    if review_id and (not attempt or attempt['state'] != 'review' or attempt['review_id'] != str(review_id)
                      or attempt['expires_at'] <= now):
        raise unavailable_review()


def proof(review_id, posting, fields, draft, document):
    return digest([str(review_id), posting.model_dump(mode='json'), [field.model_dump() for field in fields],
                   draft.model_dump(mode='json'), document.model_dump(mode='json')])


def save_review(store, owner, review):
    match = owner_post(owner, review.posting.id)
    values = {'state': 'review', 'review_id': str(review.review_id), 'expires_at': review.expires_at,
              'proof': proof(review.review_id, review.posting, review.questions, review.draft, review.document)}
    try:
        store.attempts.update_one({**match, 'state': {'$in': ['review', 'failed']}}, {'$set': values}, upsert=True)
    except DuplicateKeyError:
        check_attempt(store, owner, review.posting.id)
        raise unavailable_review() from None
    finally:
        store.check_owner_write(owner)


def submit(store, owner, identifier, submission, fingerprint, request, clock):
    now = clock()
    store.employer.posting(identifier, now)
    attempt_id = str(submission.review_id)
    match = {**owner_post(owner, identifier), 'review_id': attempt_id}
    claimed = store.attempts.update_one(
        {**match, 'state': 'review', 'proof': fingerprint, 'expires_at': {'$gt': now}},
        {'$set': {'state': 'uncertain'}, '$unset': {'expires_at': '', 'proof': ''}})
    if not claimed.modified_count:
        check_attempt(store, owner, identifier, submission.review_id, now)
        raise unavailable_review()
    try:
        item = store.create_application(owner, identifier, now)
    except (Problem, PyMongoError):
        store.attempts.delete_one(match)
        raise
    tracker = {'user_id': owner, '_id': item['id'], 'source': 'test', 'status': 'saved'}
    try:
        reserved = store.applications.update_one(
            {**tracker, 'version': item['version'], 'delivery.state': {'$nin': ['received', 'uncertain']}},
            {'$set': {'delivery': {'state': 'uncertain', 'recorded_at': now}, 'attempt_id': attempt_id, 'updated_at': now},
             '$inc': {'version': 1}})
        if not reserved.modified_count:
            store.attempts.delete_one(match)
            raise unavailable_review()
        store.check_owner_write(owner)
        result = outcome(store.employer, identifier, request, clock())
        state = result['state']
        update = {'$set': {'delivery': result, 'updated_at': result['recorded_at']}, '$inc': {'version': 1},
                  '$unset': {'attempt_id': ''}}
        if state == 'received':
            applied = result['recorded_at'].astimezone(ZoneInfo('Asia/Singapore')).date()
            update['$set'].update(status='applied', applied_at=applied.isoformat())
            update['$push'] = {'history': {'$each': [{'status': 'applied', 'at': result['recorded_at']}], '$slice': -MAX_HISTORY}}
        saved = store.applications.find_one_and_update({**tracker, 'attempt_id': attempt_id}, update,
                                                       return_document=ReturnDocument.AFTER)
        if not saved:
            raise uncertain()
        store.attempts.update_one(match, {'$set': {'state': state}, '$unset': {'review_id': ''}})
        return store._application_view(saved, {})
    except PyMongoError:
        raise uncertain() from None


def register_pilot(app, jobs, employer):
    clock = app.state.clock

    async def checked_form(owner, identifier, draft, review_id=None):
        posting, fields = employer.form(identifier, clock())
        check_test_answers(fields, draft.answers)
        await thread(lambda: check_attempt(jobs(), owner['id'], identifier, review_id, clock()))
        document, content = await original(app.state.upstream, owner['token'], draft)
        return posting, fields, document, content

    @app.get(PREFIX, response_model=list[TestPosting])
    async def test_postings(account=Depends(authenticated)):
        return [role for role, _ in employer.roles.values()
                if not role.application_deadline or role.application_deadline > clock()]

    @app.get(PREFIX + '/{identifier}/form', response_model=TestForm)
    async def application_form(identifier: PostingId, account=Depends(authenticated)):
        posting, fields = employer.form(identifier, clock())
        await thread(lambda: check_attempt(jobs(), account['id'], identifier))
        cvs = await choices(app.state.upstream, account['token'])
        return TestForm(posting=posting, questions=fields, prefill=prefill(account), cvs=cvs)

    @app.post(PREFIX + '/{identifier}/review', response_model=ApplicationReview)
    async def review_application(identifier: PostingId, body: ApplicationDraft, account=Depends(authenticated)):
        posting, fields, document, _ = await checked_form(account, identifier, body)
        review = ApplicationReview(review_id=uuid4(), expires_at=clock() + REVIEW_WINDOW,
                                   posting=posting, questions=fields, draft=body, document=document)
        await thread(lambda: save_review(jobs(), account['id'], review))
        return review

    @app.post(PREFIX + '/{identifier}/submit', response_model=PilotApplication)
    async def submit_application(identifier: PostingId, body: SubmitApplication, account=Depends(authenticated)):
        posting, fields, document, content = await checked_form(account, identifier, body.draft, body.review_id)
        fingerprint = proof(body.review_id, posting, fields, body.draft, document)
        request = employer.prepare(identifier, fields, body.draft.answers, document, content)
        return await thread(lambda: submit(jobs(), account['id'], identifier, body, fingerprint, request, clock))
