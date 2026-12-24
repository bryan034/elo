"""Local synthetic Elo demo. No application settings files or third-party Python imports."""
import argparse
import getpass
import hashlib
import http.client
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import time
from uuid import uuid4
import warnings
import webbrowser

ROOT = Path(__file__).resolve().parents[2]
PROJECT = 'elo-feedback-demo-' + hashlib.sha256(os.fsencode(str(ROOT))).hexdigest()[:10]
FILE = ROOT / 'infrastructure/docker/compose.feedback-demo.yaml'
HOST = '127.0.0.1'
LIVE_ERRORS = {
    'Provider authentication failed', 'Provider rate limited', 'Provider unavailable',
    'Investigation timed out', 'Provider returned no successful tool calls',
    'Invalid provider response', 'Invalid or repeated tool request', 'Turn limit exceeded', 'Tool limit exceeded',
    'Decisions did not clear this report', 'Outside troubleshooting scope', 'Invalid Decisions response',
}
DECISIONS_CASES = ('notification', 'swipe', 'linkedin', 'cv', 'calendar')


class DemoError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise DemoError(message)


def environment(port, gateway):
    keep = ('PATH', 'HOME', 'USERPROFILE', 'SYSTEMROOT', 'SYSTEMDRIVE', 'PROGRAMDATA', 'APPDATA',
            'LOCALAPPDATA', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT', 'XDG_RUNTIME_DIR', 'LANG', 'LC_ALL')
    return {**{k: os.environ[k] for k in keep if k in os.environ}, 'COMPOSE_DISABLE_ENV_FILE': '1',
            'FEEDBACK_CONSOLE_PORT': str(port), 'FEEDBACK_GATEWAY_PORT': str(gateway)}


class Demo:
    def __init__(self, port=8787, gateway=8788, integrated=False, no_browser=False):
        self.port, self.gateway, self.integrated = port, gateway, integrated
        self.no_browser = no_browser
        self.env = environment(port, gateway)
        self.url = f'http://{HOST}:{port}'
        self.elo = f'http://{HOST}:{gateway}'

    def docker(self, *args, data=None, timeout=60, private=False):
        result = subprocess.run(['docker', *args], cwd=ROOT, env=self.env, input=data or '',
                                text=True, encoding='utf-8', errors='replace', capture_output=True, timeout=timeout)
        if result.returncode:
            if private and args[0] == 'run':
                try:
                    error = json.loads(result.stdout)['error']
                    if error in LIVE_ERRORS:
                        raise DemoError(f'Provider check stopped. {error}. No approval was made.')
                except (KeyError, ValueError, TypeError):
                    pass
                raise DemoError('Provider check failed. Check the local image, connectivity and provider access.')
            reason = 'Check that Docker Desktop is running and the demo is up.' if private else result.stderr.strip()[-1000:]
            raise DemoError(f'Docker {args[0]} failed. {reason}')
        return result.stdout.strip()

    def compose(self, *args, all_profiles=False, **options):
        profile = ['--profile', 'integrated'] if all_profiles or self.integrated else []
        return self.docker('compose', '-p', PROJECT, '-f', str(FILE), *profile, *args, **options)

    def check(self):
        require(shutil.which('docker'), 'Docker CLI is missing. Install Docker with Compose before launching.')
        endpoint = self.docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}')
        require(endpoint.startswith(('unix:///', 'npipe:////./pipe/')) and not endpoint.startswith('unix:////'),
                'Select a local Docker socket. Remote engines are disabled.')
        require(self.docker('info', '--format', '{{.OSType}}') == 'linux', 'Start a local Linux container engine.')
        self.compose('config', '--quiet', all_profiles=True)

    def check_sources(self):
        files = [
            'services/profile-service/Dockerfile', 'services/profile-service/app/feedback/demo.py',
            'services/profile-service/app/feedback/loopback.py', 'services/profile-service/app/feedback/decisions.py',
            'infrastructure/testing/feedback-mongo.js', 'apps/frontend/public/brand/elo-logo.svg',
            'apps/frontend/public/fonts/inter-400.ttf', 'apps/frontend/public/fonts/inter-600.ttf',
        ]
        if self.integrated:
            files.extend(['apps/frontend/Dockerfile', 'package-lock.json', 'infrastructure/gateway/nginx.conf',
                          'infrastructure/testing/feedback-empty.conf'])
        missing = [name for name in files if not (ROOT / name).is_file()]
        require(not missing, 'Missing demo resources. Restore ' + ', '.join(missing))

    def active(self, service, target, port):
        if not self.compose('ps', '-q', '--status', 'running', service, all_profiles=True):
            return False
        listener = 'loopback' if service == 'console' else service
        mapped = self.compose('port', listener, str(target), all_profiles=True)
        require(mapped == f'{HOST}:{port}', f'{service} already runs on {mapped}. Use its port or run down first.')
        return True

    def available(self):
        for service, target, port, option in [('console', 8787, self.port, '--port'),
                                               ('gateway', 80, self.gateway, '--gateway-port')]:
            if service == 'gateway' and not self.integrated:
                continue
            if self.active(service, target, port):
                continue
            try:
                with socket.socket() as sock:
                    sock.bind((HOST, port))
            except OSError:
                with socket.socket() as alternate:
                    alternate.bind((HOST, 0))
                    suggestion = alternate.getsockname()[1]
                raise DemoError(f'Port {port} is busy. Leave that service running and add {option} {suggestion} '
                                'to each demo command.') from None

    def request(self, path, body=None, session=None, *, port=None, expected=200):
        connection = http.client.HTTPConnection(HOST, port or self.port, timeout=10)
        headers = {'Content-Type': 'application/json', 'Origin': self.url}
        if session:
            headers.update({'Authorization': 'Feedback ' + session['token'], 'X-Feedback-CSRF': session['csrf']})
        try:
            connection.request('GET' if body is None else 'POST', path,
                               json.dumps(body) if body is not None else None, headers)
            response = connection.getresponse()
            require(response.status == expected, f'{path} returned HTTP {response.status}, expected {expected}.')
            return json.loads(response.read())
        finally:
            connection.close()

    def ready(self, wait=0):
        end = time.monotonic() + wait
        while True:
            component = 'Console or MongoDB'
            try:
                health = self.request('/health')
                require(health['ready'] and health['mode'] == 'Offline simulation', 'Unexpected console mode.')
                if self.integrated:
                    component = 'Gateway or Profile'
                    config = self.request('/api/v1/profile/auth-config', port=self.gateway)
                    require(config['mode'] == 'local_test' and config['product_feedback_enabled']
                            and not config['payments_enabled'], 'Settings capability unavailable.')
                    component = 'Next.js login'
                    connection = http.client.HTTPConnection(HOST, self.gateway, timeout=5)
                    try:
                        connection.request('GET', '/login')
                        require(connection.getresponse().status == 200, 'Next.js login is unavailable.')
                    finally:
                        connection.close()
                return health
            except (OSError, DemoError, http.client.HTTPException, ValueError, KeyError):
                if time.monotonic() >= end:
                    raise DemoError(f'{component} unavailable. Restart with up using the same options.') from None
                time.sleep(1)

    def grant(self):
        code = secrets.token_urlsafe(20)
        digest = hashlib.sha256(code.encode()).hexdigest()
        self.compose('exec', '-T', 'console', 'python', '-m', 'app.feedback.access', data=digest, private=True)
        return code

    def smoke(self):
        self.request('/review/inbox', expected=401)
        code = self.grant()
        session = self.request('/unlock', {'code': code})
        self.request('/unlock', {'code': code}, expected=401)
        try:
            presets = self.request('/review/inbox', session=session)['presets']
            self.smoke_case(session, *presets[1], restricted=False)
            self.smoke_case(session, *presets[7], restricted=True)
        finally:
            self.request('/review/lock', {}, session)
        self.request('/review/inbox', session=session, expected=401)
        print('PASS · one-use unlock, sourced explanation, approval, readback, replay, blocked instructions and lock.')

    def smoke_case(self, session, area, text, *, restricted):
        mutation = str(uuid4())
        command = {'area': area, 'text': text, 'mutation_id': mutation}
        try:
            receipt = self.request('/review/fixtures', command, session)
            require(self.request('/review/fixtures', command, session) == receipt, 'Replay returned a different receipt.')
            path = '/review/' + receipt['receipt_id']
            result = self.request(path + '/investigate', {'revision': 1}, session)
            if restricted:
                review = result['review']
                require(review['guard'] == {'scope': 'restricted'} and not review['evidence']
                        and [step['name'] for step in review['trace']] == ['scope']
                        and result['command']['action'] == 'clarify' and result['command']['target'] is None,
                        'An instruction should stop before the model and tools.')
                saved = self.request(path + '/reject', result['command'], session)
                require(saved['state'] == 'rejected' and not saved['decision']['issue'], 'Rejection unconfirmed.')
                return
            require(result['command']['action'] == 'explain' and 'fact:swipe' in result['review']['evidence'],
                    'Expected a sourced swipe explanation.')
            saved = self.request(path + '/approve', result['command'], session)
            require(saved['state'] == 'approved' and saved == self.request(path, session=session), 'Approval unconfirmed.')
            require(saved == self.request(path + '/approve', result['command'], session), 'Replay changed the result.')
            self.request(path + '/reject', result['command'], session, expected=409)
        finally:
            self.compose('exec', '-T', 'console', 'python', '-m', 'app.feedback.demo', 'finish-smoke', mutation)

    def open(self):
        require(sys.stdin.isatty() and sys.stdout.isatty(), 'Use an interactive terminal for open. Use smoke headlessly.')
        print('One-time unlock code (90 seconds)', self.grant())
        if self.integrated:
            password = self.compose('exec', '-T', 'profile-service', 'cat', '/run/feedback/login', private=True)
            print('Synthetic Settings login', self.elo + '/login', 'tester@feedback.example.test', password)
        if not self.no_browser:
            webbrowser.open(self.url)

    def paid_check(self, provider, notice, module, *args, use_console_image=False):
        require(sys.stdin.isatty() and sys.stdout.isatty(), 'Paid checks require a private interactive terminal.')
        try:
            if use_console_image:
                image = self.compose('images', '-q', 'console')
            else:
                image = self.docker('image', 'inspect', '--format', '{{.Id}}', PROJECT + '-profile:demo')
        except DemoError:
            raise DemoError('Build the local image with up before running a paid check.') from None
        require(image and '\n' not in image, 'Expected one demo image. Run up before a paid check.')
        print(notice)
        with warnings.catch_warnings():
            warnings.simplefilter('error', getpass.GetPassWarning)
            try:
                key = getpass.getpass(f'{provider} key (blank cancels): ').strip()
            except (getpass.GetPassWarning, EOFError):
                raise DemoError('Private key input unavailable. Use a terminal with echo control.') from None
        require(key and key.isascii() and key.isprintable() and len(key) <= 256, 'Cancelled or invalid key.')
        try:
            return self.docker('run', '--rm', '-i', '--pull=never', '--read-only', '--tmpfs', '/tmp', '--cap-drop=ALL',
                               '--security-opt=no-new-privileges', image, 'python', '-m', module, *args,
                               data=key + '\n', timeout=65, private=True)
        finally:
            del key

    def live(self):
        print(self.paid_check('DeepSeek', 'Paid DeepSeek Flash investigation · up to six model requests · '
                              'one fictional report · no database or approval.', 'app.feedback.live'))

    def decisions(self, case):
        require(case in DECISIONS_CASES, 'Choose a bundled Decisions example.')
        proof = self.paid_check('OpenAI', f'Paid OpenAI Decisions · one bundled {case} example · one request. '
                                'If cleared, adds an unapproved offline investigation to this inbox.',
                                'app.feedback.decisions', case, use_console_image=True)
        require(len(proof) < 1024 and '\n' not in proof, 'Invalid screening. No review started.')
        result = self.compose('exec', '-T', 'console', 'python', '-m', 'app.feedback.demo', 'decisions-review',
                              case, data=proof + '\n', private=True)
        print('Decisions checked the example. Refresh the console to review the local proposal.')
        print(result)

    def run(self, command, case='notification'):
        self.check()
        if command in ('doctor', 'up'):
            self.check_sources()
        if command == 'doctor':
            self.available()
            print(PROJECT, '·', self.docker('compose', 'version'), '· local Docker and configuration ready.')
            return
        if command == 'down':
            self.compose('down', all_profiles=True, timeout=120)
            print(PROJECT, 'stopped. Named volumes retained.')
            return
        if command == 'live-smoke':
            self.live()
            return
        if command == 'up':
            self.available()
            print('Building', PROJECT, flush=True)
            self.compose('build', timeout=1200)
            self.compose('up', '--no-build', '-d', '--wait', '--wait-timeout', '150', timeout=240)
        if not self.active('console', 8787, self.port):
            raise DemoError('Console stopped. Run up first.')
        gateway = self.active('gateway', 80, self.gateway)
        require(gateway or not self.integrated, 'Integrated gateway stopped. Run up --integrated first.')
        self.integrated = gateway
        health = self.ready(90 if command == 'up' else 0)
        if command == 'up' and self.integrated:
            self.compose('exec', '-T', 'profile-service', 'python', '-m', 'app.feedback.demo', 'prepare')
        print(PROJECT, '·', health['mode'], '· MongoDB and console ready', self.url)
        if self.integrated:
            print('Gateway, Profile and Next.js ready', self.elo + '/login')
        if command == 'open':
            self.open()
        if command == 'smoke':
            self.smoke()
        if command == 'decisions-review':
            self.decisions(case)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['doctor', 'up', 'status', 'open', 'smoke', 'live-smoke',
                                            'decisions-review', 'down'])
    parser.add_argument('--case', choices=DECISIONS_CASES, help='Bundled Decisions example (default notification).')
    parser.add_argument('--integrated', action='store_true', help='Include the synthetic Settings gateway.')
    parser.add_argument('--no-browser', action='store_true', help='Print the unlock code in the terminal without opening a browser.')
    parser.add_argument('--port', type=int, default=8787)
    parser.add_argument('--gateway-port', type=int, default=8788)
    args = parser.parse_args()
    if args.case and args.command != 'decisions-review':
        parser.error('--case applies only to decisions-review.')
    if not 1024 <= args.port <= 65535 or not 1024 <= args.gateway_port <= 65535 or args.port == args.gateway_port:
        parser.error('Choose distinct unprivileged ports.')
    try:
        Demo(args.port, args.gateway_port, args.integrated, args.no_browser).run(args.command, args.case or 'notification')
    except (DemoError, OSError, http.client.HTTPException, ValueError, KeyError, subprocess.TimeoutExpired) as exc:
        sys.exit('Feedback demo: ' + str(exc))


if __name__ == '__main__':
    main()
