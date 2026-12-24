"""Entrypoints for the isolated Compose project only."""
from contextlib import contextmanager, nullcontext
import json
from pathlib import Path
import sys
from uuid import uuid4

from pymongo import MongoClient

from app.feedback.intake import enabled, submit

PRIVATE = Path('/run/feedback')
EMAIL = 'tester@feedback.example.test'


def require_demo():
    if not enabled():
        raise RuntimeError('The isolated feedback demo requires every synthetic gate.')


@contextmanager
def profile_app(mailer):
    from app.main import create_app
    from app.repositories.accounts import AccountRepository
    from app.repositories.profile import ProfileRepository

    require_demo()
    with MongoClient('mongodb://mongodb:27017/elo_profile', username='feedback',
                     password=(PRIVATE / 'database').read_text().strip(), directConnection=True,
                     serverSelectionTimeoutMS=5000) as client:
        database = client.elo_profile
        yield create_app(ProfileRepository(database), AccountRepository(database, mailer))


def check_reviewer(privileges):
    resource = {'db': 'elo_profile', 'collection': 'product_feedback'}
    actions = {'createIndex', 'find', 'insert', 'remove', 'update'}
    if (len(privileges) != 1 or privileges[0]['resource'] != resource
            or set(privileges[0]['actions']) != actions):
        raise RuntimeError('Expected a collection-only feedback reviewer.')


@contextmanager
def storage():
    require_demo()
    if PRIVATE.exists():
        raise RuntimeError('Profile credentials must not be mounted on the feedback reviewer.')
    with MongoClient('mongodb://mongodb:27017/elo_profile', username='feedback_review',
                     password=Path('/run/reviewer/database').read_text().strip(), directConnection=True,
                     serverSelectionTimeoutMS=4000, timeoutMS=5000, tz_aware=True) as client:
        status = client.elo_profile.command('connectionStatus', showPrivileges=True)
        check_reviewer(status['authInfo']['authenticatedUserPrivileges'])
        yield client


def screened_review(repo, case, proof):
    from app.feedback.catalogue import DECISIONS_CASES
    from app.feedback.review import run_review
    from app.schemas.feedback_review import Screening, read_object
    from app.schemas.product_feedback import ProductFeedback

    check = Screening.model_validate(read_object(proof))
    if case != check.case:
        raise ValueError('Mismatched screening')
    area, text = DECISIONS_CASES[case]
    command = ProductFeedback(mutation_id=uuid4(), area=area, text=text)
    receipt = submit(repo, 'decisions-fixture', command, source='fixture', screening=check)
    row = run_review(repo, str(receipt.receipt_id), 1)
    if row['state'] != 'proposed':
        raise ValueError('Review unavailable')
    return {'receipt': row['_id'], 'unapproved': row['review']['proposal']['action'],
            'screen': row['review']['guard']['decisions']}


class SyntheticMailer:
    def send_otp(self, destination, code):
        if destination != EMAIL:
            raise RuntimeError('Only the bundled test account can be verified.')
        self.code = code


def prepare_login():
    from fastapi.testclient import TestClient
    from app.domain.legal import TERMS_VERSION, PRIVACY_VERSION

    mailer = SyntheticMailer()
    base = '/api/v1/profile'
    with profile_app(mailer) as app, TestClient(app) as client:
        registered = any(item['email'] == EMAIL for item in client.get(base + '/auth/local-accounts').json())
        attempt = {'flow_id': uuid4().hex, 'attempt_id': uuid4().hex}
        client.post(base + '/auth/attempts', json={**attempt, 'intent': 'login' if registered else 'register',
                                                  'generation': 1}).raise_for_status()
        access = {**attempt, 'session_token': uuid4().hex}
        result = client.post(base + '/auth/complete', json={
            **access, 'email': EMAIL, 'name': 'Synthetic Tester', 'password': (PRIVATE / 'login').read_text().strip(),
            'legal': {'terms_version': TERMS_VERSION, 'privacy_version': PRIVACY_VERSION, 'marketing_emails': False},
        }).raise_for_status().json()
        if result.get('verification_required'):
            client.post(base + '/auth/verify-email', json={**access, 'challenge_id': result['challenge_id'],
                                                           'code': mailer.code}).raise_for_status()
        headers = {'Authorization': 'Bearer ' + access['session_token']}
        profile = client.get(base, headers=headers).raise_for_status().json()
        if not profile['onboarding_complete']:
            client.post(base + '/onboarding/complete', headers={**headers, 'Idempotency-Key': uuid4().hex}, json={
                'expected_version': profile['version'], 'occupational_status': 'unemployed',
                'previously_employed': False, 'no_previous_education': True,
            }).raise_for_status()
        client.post(base + '/auth/logout', headers=headers).raise_for_status()


if __name__ == '__main__':
    require_demo()
    if sys.argv[1] == 'prepare':
        prepare_login()
    elif sys.argv[1] == 'decisions-review':
        from app.repositories.product_feedback import FeedbackRepository
        with storage() as client:
            print(json.dumps(screened_review(FeedbackRepository(client.elo_profile), sys.argv[2],
                                            sys.stdin.readline(1024))))
    elif sys.argv[1] == 'finish-smoke':
        from app.feedback.catalogue import PRESETS
        from uuid import UUID
        with storage() as client:
            client.elo_profile.product_feedback.delete_one({
                'owner': 'operator-fixture', 'source': 'fixture', 'mutation_id': str(UUID(sys.argv[2])),
                '$or': [{'area': area, 'text': text} for area, text in (PRESETS[1], PRESETS[7])],
            })
    else:
        import uvicorn
        if sys.argv[1] == 'console':
            from app.feedback.console import create_console
            application = nullcontext(create_console())
        elif sys.argv[1] == 'profile':
            application = profile_app(SyntheticMailer())
        else:
            sys.exit('Unknown demo command.')
        with application as target:
            uvicorn.run(target, host='0.0.0.0', port=8787 if sys.argv[1] == 'console' else 8000,
                        access_log=False, proxy_headers=False)
