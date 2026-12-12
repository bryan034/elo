"""Exercise an isolated production pilot through local HTTPS, using synthetic accounts only.

Run with Profile's Python dependencies, SSL_CERT_FILE set to the local Caddy CA,
and the same private --state file for seed, check (also after restore), and revoked.
The revoked phase expects tester B removed from Profile and tester A retained.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from http.cookies import SimpleCookie
from ipaddress import ip_address
import json
import os
from pathlib import Path
import re
from secrets import token_urlsafe
from socket import getaddrinfo
import ssl
import stat
import subprocess
import time
import traceback
from uuid import uuid4

import httpx

EMAILS = ('tester-a@example.test', 'tester-b@example.test')
DENIED = 'denied@example.test'
PROFILE = '/api/v1/profile'
AUTH = PROFILE + '/auth'
CV = '/api/v1/cv'
CAREER = '/api/v1/career'
GOALS = CAREER + '/goals'
DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

# These snippets run only inside their owning service. No database credentials leave it.
PROFILE_GUARD = """
import json, sys
from app.core.auth import auth_settings
settings = auth_settings()
assert settings.environment == 'production' and settings.mode == 'email'
assert settings.allowed_tester_emails == frozenset(json.load(sys.stdin))
"""
SAMPLE = """
import sys
from app.dev_sample import sample_docx
sys.stdout.buffer.write(sample_docx())
"""
STORE = """
import json, os, sys
from urllib.parse import urlsplit
from uuid import UUID
from pymongo import MongoClient
data = json.load(sys.stdin)
owner = str(UUID(data['owner']))
uri = os.environ['MONGODB_URI']
assert os.environ['APP_ENV'] == 'production' and urlsplit(uri).hostname == 'mongodb'
assert not os.getenv('OPENROUTER_API_KEY')
client = MongoClient(uri, serverSelectionTimeoutMS=5000, timeoutMS=10000)
"""
CV_FIXTURE = STORE + """
from time import time
from types import SimpleNamespace
from app.core.config import Settings
from app.dev_sample import SampleExtractor, sample_docx
from app.repositories.cv import CvRepository
from app.repositories.files import FileStore
from app.workers.ingestion import IngestionWorker
assert os.environ['MONGODB_DATABASE'] == 'elo_ingestion' and not os.getenv('CV_LLM_API_KEY')
repo = CvRepository(client['elo_ingestion'])
source = repo.get(owner, str(UUID(data['cv'])))
assert source['original_available'] and source['original_expires_at'] > time()
assert repo.originals.read(source['_id']) == sample_docx()
if data['seed'] and source['operation']['status'] == 'failed':
    assert source['operation']['error']['failure_category'] == 'not_configured'
    settings = Settings.environment()
    files = FileStore(settings.storage_path, repo.originals)
    worker = IngestionWorker(repo, files, settings, SampleExtractor(SimpleNamespace(configured=False)))
    claimed = worker.claim(source)
    assert claimed and worker.process(claimed)
    source = repo.get(owner, source['_id'])
assert source['operation']['status'] == 'ready' and source['extraction']['provider'] == 'sample'
"""
GOAL_FIXTURE = STORE + """
from app.dev_sample import save_sample_goal
from app.repositories.goals import GoalStore
assert os.environ['MONGODB_DATABASE'] == 'elo_career' and os.environ['AI_ENABLED'] == 'false'
store = GoalStore(client['elo_career'])
if store.current(owner)['goal'] is None:
    save_sample_goal(store, owner)
"""


class SmokeFailure(Exception):
    pass


def require(ok, reason):
    if not ok:
        raise SmokeFailure(reason)


def container(project, service, code, payload=None):
    command = ['docker', '--host', 'unix:///var/run/docker.sock']
    ids = subprocess.check_output([*command, 'ps', '-q',
        '--filter', f'label=com.docker.compose.project={project}',
        '--filter', f'label=com.docker.compose.service={service}-service'],
        timeout=10, stderr=subprocess.DEVNULL).decode().splitlines()
    require(len(ids) == 1, f'Expected one running {service} service')
    result = subprocess.run([*command, 'exec', '-i', ids[0], 'python', '-E', '-c', code],
                            input=json.dumps(payload).encode(), capture_output=True, timeout=80)
    if result.returncode:
        lines = re.findall(rb'File "<string>", line (\d+)', result.stderr)
        where = f' at line {int(lines[-1])}' if lines else ''
        raise SmokeFailure(f'{service} fixture or isolation guard failed{where}')
    return result.stdout


def request(client, path, cookie=None, *, method='GET', status=200, headers=None, **kwargs):
    browser = {'X-Elo-Browser': '1'}
    if cookie:
        browser.update({'Cookie': 'elo_session=' + cookie, 'X-Elo-Session': cookie.split('.')[0]})
    response = client.request(method, path, headers={**browser, **(headers or {})}, **kwargs)
    client.cookies.clear()
    label = re.sub(r'/(operations/)?[0-9a-f-]{24,}.*', r'/\1<id>', path)
    require(response.status_code == status, f'{method} {label} expected {status}, got {response.status_code}')
    return response


def messages(mail, email):
    response = mail.get('/api/v1/search', params={'query': 'to:' + email})
    response.raise_for_status()
    return {message['ID'] for message in response.json()['messages']}


def code_for(mail, email, before):
    for _ in range(40):
        received = messages(mail, email) - before
        if received:
            require(len(received) == 1, 'Registration sent multiple messages')
            message = mail.get('/api/v1/message/' + received.pop()).json()
            return re.search(r'\b[0-9]{6}\b', message['Text']).group()
        time.sleep(0.25)
    raise SmokeFailure('No fresh OTP in the synthetic inbox')


def authenticate(site, mail, email, password, intent, denied=False):
    before = messages(mail, email) if intent == 'register' and not denied else None
    attempt = {'flow_id': token_urlsafe(32), 'attempt_id': token_urlsafe(32)}
    request(site, AUTH + '/attempts', method='POST', json={**attempt, 'generation': 1, 'intent': intent})
    access = {**attempt, 'session_token': token_urlsafe(32)}
    result = request(site, AUTH + '/complete', method='POST', status=401 if denied else 200,
                     json={**access, 'email': email, 'password': password})
    if denied:
        require('set-cookie' not in result.headers and email not in result.text, 'Unsafe account denial')
        return
    if intent == 'register':
        challenge = result.json()
        require(challenge['verification_required'] and 'set-cookie' not in result.headers,
                'Registration authenticated before OTP')
        proof = {**access, 'challenge_id': challenge['challenge_id'], 'code': code_for(mail, email, before)}
        result = request(site, AUTH + '/verify-email', method='POST', json=proof)
    cookie = SimpleCookie(result.headers['set-cookie'])['elo_session']
    require(cookie['secure'] and cookie['httponly'] and cookie['samesite'].lower() == 'strict'
            and cookie['path'] == '/api/v1' and not cookie['domain'], 'Invalid cookie attributes')
    marker, token = cookie.value.split('.')
    require(marker == access['session_token'] and re.fullmatch('[a-f0-9]{64}', token)
            and token not in result.text and result.json()['email'] == email, 'Invalid session binding')
    session = request(site, AUTH + '/session', cookie.value).json()
    require(session['id'] == result.json()['id'] and session['email_verified'], 'Session reload failed')
    request(site, AUTH + '/session', cookie.value, headers={'X-Elo-Session': token_urlsafe(32)}, status=401)
    return session['id'], cookie.value


def register(site, mail, email, user, save):
    user['owner'], cookie = authenticate(site, mail, email, user['password'], 'register')
    save()
    response = request(site, AUTH + '/logout', cookie, method='POST')
    require('max-age=0' in response.headers['set-cookie'].lower(), 'Logout did not clear the cookie')
    request(site, AUTH + '/session', cookie, status=401)


def seed_records(site, project, cookie, user, save):
    profile = request(site, PROFILE, cookie).json()
    if not profile['onboarding_complete']:
        request(site, PROFILE + '/onboarding/complete', cookie, method='POST',
                headers={'Idempotency-Key': str(uuid4())},
                json={'expected_version': profile['version'], 'occupational_status': 'employed',
                      'school_category': None, 'no_previous_education': True,
                      'employment': {'employer': 'Synthetic company', 'role': 'Analyst', 'industry': 'Logistics'}})
    require(not request(site, CV + '/policy', cookie).json()['extraction_configured'], 'CV provider enabled')
    require(not request(site, CAREER + '/context', cookie).json()['ai_available'], 'Career provider enabled')
    doc = container(project, 'cv', SAMPLE)
    uploaded = request(site, CV + '/uploads', cookie, method='POST', status=202,
                       data={'mutation_id': user['upload']}, files={'file': ('synthetic.docx', doc, DOCX)}).json()
    if 'cv' in user:
        require((user['cv'], user['operation']) == (uploaded['id'], uploaded['operation_id']),
                'Retry duplicated a CV upload')
    user['cv'], user['operation'] = uploaded['id'], uploaded['operation_id']
    save()
    for _ in range(90):
        detail = request(site, CV + '/operations/' + uploaded['operation_id'], cookie).json()
        if detail['status'] not in ('queued', 'processing'):
            break
        time.sleep(0.5)
    if not user.get('provider_blocked'):
        require(detail['status'] == 'failed' and (detail.get('error') or {}).get('failure_category') == 'not_configured',
                'Expected a clean disabled-model response to the synthetic upload')
        user['provider_blocked'] = True
        save()
    container(project, 'cv', CV_FIXTURE, {'owner': user['owner'], 'cv': user['cv'], 'seed': True})
    container(project, 'career', GOAL_FIXTURE, {'owner': user['owner']})
    current = request(site, GOALS + '/current', cookie).json()
    goal = current['goal']
    user['goal'], user['version'] = goal['_id'], goal['version']
    request(site, GOALS + '/current/cv-confirmation', cookie, method='POST',
            json={'expected_goal_id': user['goal'], 'expected_goal_version': user['version'],
                  'expected_selection_version': current['selection_version'], 'mutation_id': str(uuid4())})


def context(user):
    return f"{GOALS}/{user['goal']}/confirmed-context?expected_version={user['version']}"


def check_records(site, project, cookie, user, other, seed):
    require(request(site, PROFILE, cookie).json()['onboarding_complete'], 'Onboarding lost')
    calendars = '/api/v1/roadmaps/calendars'
    status = request(site, calendars, cookie).json()
    require(status['available'] == [] and status['connections'] == [], 'Calendar sync enabled in pilot')
    request(site, calendars + '/google', cookie, method='POST', json={'edit': False}, status=503)
    listing = request(site, CV, cookie).json()
    require(not listing.get('next_cursor') and len(listing['cvs']) == 1, 'Unexpected number of saved CVs')
    cv = request(site, CV + '/' + user['cv'], cookie).json()
    require(cv['operation_id'] == user['operation'] and cv['extraction_version'] == 1,
            'Unexpected CV operation or repeated extraction')
    require(cv['id'] == user['cv'] and cv['status'] == 'ready' and cv['source_available']
            and cv['items'] and {'Python', 'SQL'} <= {skill['name'] for skill in cv['skills']},
            'Structured CV evidence or original reference lost')
    goal = request(site, GOALS + '/current', cookie).json()['goal']
    require(goal['_id'] == user['goal'] and goal['user_id'] == user['owner'] and goal['skills'],
            'Saved goal missing or wrong owner')
    confirmed = request(site, context(user), cookie).json()
    require(confirmed['id'] == user['goal'] and confirmed['confirmed'], 'Goal confirmation lost')
    evidence = sha256(json.dumps([cv['original_items'], goal, confirmed], sort_keys=True).encode()).hexdigest()
    if seed and 'evidence' not in user:
        user['evidence'] = evidence
    require(evidence == user['evidence'], 'Stored evidence changed')
    container(project, 'cv', CV_FIXTURE, {'owner': user['owner'], 'cv': user['cv'], 'seed': False})
    request(site, CV + '/' + other['cv'], cookie, status=404)
    request(site, context(other), cookie, status=409)


def run(args, site, mail, state, save):
    seed = args.phase == 'seed'
    revoked = args.phase == 'revoked'
    container(args.project, 'profile', PROFILE_GUARD, EMAILS[:1] if revoked else EMAILS)
    config = request(site, PROFILE + '/auth-config').json()
    request(site, '/api/v1/roadmaps/calendars', status=401)
    require(config['mode'] == 'email' and not config['development_tools_enabled'] and not config['google_enabled'],
            'Expected production email-only configuration')
    for path in (AUTH + '/local-accounts', PROFILE + '/dev/reset', '/internal/v1/profile/expert-email/code'):
        request(site, path, status=404)
    users = state['users']
    if revoked:
        cookies = state['sessions'][args.project]
        request(site, AUTH + '/session', cookies[0])
        for path in (AUTH + '/session', PROFILE, CV, GOALS + '/current'):
            request(site, path, cookies[1], status=401)
        authenticate(site, mail, EMAILS[1], users[1]['password'], 'login', denied=True)
        return
    if seed:
        save()
        before = messages(mail, DENIED)
        authenticate(site, mail, DENIED, token_urlsafe(32), 'register', denied=True)
        request(site, AUTH + '/forgot-password', method='POST', json={'email': DENIED})
    cookies = []
    for email, user in zip(EMAILS, users, strict=True):
        if seed and 'owner' not in user:
            register(site, mail, email, user, save)
        owner, cookie = authenticate(site, mail, email, user['password'], 'login')
        require(owner == user['owner'], 'Authenticated account changed')
        cookies.append(cookie)
        if seed and 'goal' not in user:
            seed_records(site, args.project, cookie, user, save)
            save()
    require(users[0]['owner'] != users[1]['owner'], 'Accounts are not distinct')
    def check_owner(index):
        tls = ssl.create_default_context(cafile=os.environ['SSL_CERT_FILE'])
        with httpx.Client(base_url=site.base_url, verify=tls, trust_env=False, timeout=25) as client:
            check_records(client, args.project, cookies[index], users[index], users[1-index], seed)

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(check_owner, range(2)))
    if seed:
        require(messages(mail, DENIED) == before, 'Denied recipient received mail')
    state['sessions'][args.project] = cookies
    save()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('phase', choices=('seed', 'check', 'revoked'))
    parser.add_argument('--project', required=True)
    parser.add_argument('--state', type=Path, required=True)
    parser.add_argument('--port', type=int, default=8443)
    parser.add_argument('--mail-port', type=int, default=8027)
    args = parser.parse_args()
    require(re.fullmatch(r'elo-(rehearsal|restore)-[a-z0-9-]+', args.project), 'Use a disposable Compose project')
    require(args.phase != 'seed' or args.project.startswith('elo-rehearsal-'), 'Cannot seed a restore project')
    require(all(ip_address(entry[4][0]).is_loopback for entry in getaddrinfo('localhost', args.port)),
            'HTTPS target must be loopback')
    path = args.state.absolute()
    require(not any((parent / '.git').exists() for parent in path.resolve().parents), 'Keep state outside Git')
    flags = os.O_RDWR | os.O_NOFOLLOW
    if args.phase == 'seed' and not path.exists():
        flags |= os.O_CREAT | os.O_EXCL
    with os.fdopen(os.open(path, flags, 0o600), 'r+') as handle:
        file = os.fstat(handle.fileno())
        require(stat.S_ISREG(file.st_mode) and file.st_uid == os.getuid() and file.st_nlink == 1
                and stat.S_IMODE(file.st_mode) == 0o600, 'State must be a private mode-0600 file')
        state = json.load(handle) if file.st_size else {
            'schema': 'elo-pilot-v1', 'project': args.project, 'sessions': {},
            'users': [{'password': token_urlsafe(32), 'upload': str(uuid4())} for _ in EMAILS]}
        require(state.get('schema') == 'elo-pilot-v1', 'Unrecognised pilot state')
        require(args.phase != 'seed' or state['project'] == args.project, 'Cannot seed a different project')
        require(args.phase == 'seed' or state['project'] in state['sessions'], 'Finish seeding before verification')

        def save():
            handle.seek(0)
            json.dump(state, handle)
            handle.truncate()
            handle.flush()
            os.fsync(handle.fileno())

        tls = ssl.create_default_context(cafile=os.environ['SSL_CERT_FILE'])
        with httpx.Client(base_url=f'https://localhost:{args.port}', verify=tls, trust_env=False, timeout=25) as site, \
             httpx.Client(base_url=f'http://127.0.0.1:{args.mail_port}', trust_env=False, timeout=5) as mail:
            run(args, site, mail, state, save)
    print(f'Passed {args.phase} for two synthetic accounts on the isolated pilot.')


if __name__ == '__main__':
    try:
        main()
    except SmokeFailure as error:
        raise SystemExit(str(error)) from None
    except Exception as error:
        lines = [frame.lineno for frame in traceback.extract_tb(error.__traceback__) if frame.filename == __file__]
        where = f' at line {lines[-1]}' if lines else ''
        raise SystemExit(f'Pilot smoke failed{where} ({type(error).__name__}).') from None
