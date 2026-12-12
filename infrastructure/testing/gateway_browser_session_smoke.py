"""Exercise the real gateway image and optionally host Caddy against synthetic upstreams."""
import argparse
from contextlib import contextmanager
from http.client import HTTPSConnection
import os
from pathlib import Path
import re
import shutil
import socket
import ssl
import subprocess
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import HTTPSHandler, ProxyHandler, Request, build_opener
from uuid import uuid4


ROOT = Path(__file__).resolve().parents[2]
MARKER = 'm' * 64
CREDENTIAL = 'a' * 64
UPSTREAM = '''from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        body = self.rfile.read(int(self.headers.get('Content-Length', '0')))
        if self.path == '/api/v1/profile/billing/webhook':
            authenticated = (self.headers.get('Stripe-Signature') == 'synthetic-signature'
                             and not self.headers.get('Authorization') and not self.headers.get('Cookie')
                             and body == b'{"test": true}')
        elif self.server.server_port == 3000:
            authenticated = self.path in ('/', '/calendar-oauth.html')
        else:
            authenticated = self.headers.get('Authorization') == 'Bearer ' + 'a' * 64
        self.send_response(200 if authenticated else 401)
        for name in ('X-Real-IP', 'X-Forwarded-For', 'X-Forwarded-Proto', 'X-Forwarded-Host', 'Forwarded'):
            self.send_header('Seen-' + name, self.headers.get(name, ''))
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(b'{}')
    do_POST = do_GET
    def log_message(self, *args):
        pass
Thread(target=ThreadingHTTPServer(('0.0.0.0', 3000), Handler).serve_forever, daemon=True).start()
ThreadingHTTPServer(('0.0.0.0', 8000), Handler).serve_forever()
'''


def docker(*args):
    return subprocess.check_output(['docker', *args], text=True).strip()


def verify(base, context=None):
    opener = build_opener(ProxyHandler({}), HTTPSHandler(context=context))

    def request(path, headers, method='GET', data=None):
        try:
            with opener.open(Request(base + path, headers=headers, method=method, data=data), timeout=5) as response:
                return response.status
        except HTTPError as error:
            return error.code

    for _ in range(60):
        try:
            if request('/api/v1/profile', {}) == 401:
                break
        except OSError:
            pass
        time.sleep(0.2)
    else:
        raise RuntimeError('Gateway did not reach the Profile upstream.')
    cookie = {'Cookie': f'elo_session={MARKER}.{CREDENTIAL}'}
    browser = {'X-Elo-Browser': '1', 'X-Elo-Session': MARKER}
    for prefix in ['profile', 'profile/billing', 'career/', 'cv', 'assessments', 'roadmaps', 'dashboard', 'jobs',
                   'roadmaps/calendars', 'roadmaps/calendars/export',
                   'socials/expert-application', 'socials/expert-application/status',
                   'socials/expert-application/work-email/code', 'socials/operator/expert-applications']:
        path = '/api/v1/' + prefix
        assert request(path, cookie) == 401, f'{prefix}: cookie alone authenticated'
        assert request(path, browser) == 401, f'{prefix}: marker alone authenticated'
        assert request(path, {**browser, **cookie}) == 200, f'{prefix}: matched session failed'
        assert request(path, {**browser, **cookie, 'X-Elo-Session': 'n' * 64}) == 401, f'{prefix}: stale marker authenticated'
        assert request(path, {'Authorization': 'Bearer ' + CREDENTIAL}) == 200, f'{prefix}: explicit bearer failed'
        assert request(path, {**browser, 'Authorization': 'Bearer ' + CREDENTIAL}) == 401, f'{prefix}: browser bearer override authenticated'
        assert request(path, {**browser, **cookie}, 'POST') == 200, f'{prefix}: matched mutation failed'
    calendar = '/api/v1/roadmaps/calendars/discover'
    assert request(calendar, {**browser, **cookie}, 'POST', b'x' * 65536) == 200
    assert request(calendar, {**browser, **cookie}, 'POST', b'x' * 65537) == 413
    with opener.open(base + '/calendar-oauth.html?code=synthetic&state=sample', timeout=5) as response:
        assert response.headers['Referrer-Policy'] == 'no-referrer'
    application = '/api/v1/socials/expert-application'
    for action in ['work-email/code', 'work-email/verify', 'submit']:
        path = f'{application}/{action}'
        assert request(path, {**browser, **cookie}, 'POST', b'x' * 4096) == 200
        assert request(path, {**browser, **cookie}, 'POST', b'x' * 4097) == 413
    assert request(application, {**browser, **cookie}, 'POST', b'x' * (16384 + 1)) == 413
    for action in ['code', 'verify']:
        assert request(f'/internal/v1/profile/expert-email/{action}', {**browser, **cookie}, 'POST') == 404
    billing = '/api/v1/profile/billing'
    assert request(billing + '/checkout', {**browser, **cookie}, 'POST') == 200
    assert request(billing + '/portal', {**browser, **cookie}, 'POST', b'x' * (4096 + 1)) == 413
    webhook = billing + '/webhook'
    assert request(webhook, {'Stripe-Signature': 'synthetic-signature', **cookie,
                             'Authorization': 'Bearer ' + CREDENTIAL}, 'POST', b'{"test": true}') == 200
    assert request(webhook, {}, 'POST', b'x' * (256 * 1024 + 1)) == 413
    assert request('/internal/v1/private', {**browser, **cookie}) == 404
    for path in ['/api/v1/cv/uploads', '/api/v1/career/imports/document']:
        assert request(path, {**browser, **cookie}, 'POST', b'x' * (3 * 1024 * 1024)) == 200
        assert request(path, {'Content-Length': str(3 * 1024 * 1024 + 1)}, 'POST') == 413
    if context:
        for path in ['/api/v1/profile/auth/local-accounts', '/api/v1/profile/dev/reset',
                     '/api/v1/assessments/dev/sample', '/_next/webpack-hmr']:
            assert request(path, {**browser, **cookie}) == 404
    else:
        with opener.open(Request(base + '/', headers={'X-Forwarded-Proto': 'https'}), timeout=5) as response:
            assert response.headers['Seen-X-Forwarded-Proto'] == 'http'


@contextmanager
def caddy(directory, gateway_port):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    site = f'https://localhost:{port}'
    config = ROOT / 'infrastructure/caddy/Caddyfile'
    root = Path(directory) / 'caddy/pki/authorities/local/root.crt'
    env = dict(PATH=os.environ['PATH'], HOME=directory, XDG_DATA_HOME=directory,
               XDG_CONFIG_HOME=directory, GATEWAY_PORT=gateway_port, ELO_SITE_URL=site,
               CADDY_TLS='internal', CADDY_BIND='127.0.0.1')
    with subprocess.Popen(['caddy', 'run', '--config', str(config), '--adapter', 'caddyfile'],
                          env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as process:
        try:
            for _ in range(60):
                if process.poll() is not None:
                    raise RuntimeError('Caddy failed to start.')
                if root.is_file():
                    break
                time.sleep(0.2)
            context = ssl.create_default_context(cafile=str(root))
            verify(site, context)
            yield port, context
        finally:
            process.terminate()


def verify_forwarding(port, context, upstream, gateway):
    def request(path, source, spoof):
        client = HTTPSConnection('localhost', port, timeout=5, context=context, source_address=(source, 0))
        try:
            client.request('GET', path, headers={
                'Authorization': 'Bearer ' + CREDENTIAL, 'X-Real-IP': spoof,
                'X-Forwarded-For': spoof, 'X-Forwarded-Proto': 'http',
                'X-Forwarded-Host': 'spoof.invalid', 'Forwarded': 'for=' + spoof,
            })
            response = client.getresponse()
            response.read()
            if response.status == 200:
                assert response.headers['Seen-X-Real-IP'] == response.headers['Seen-X-Forwarded-For'] == source
                assert response.headers['Seen-X-Forwarded-Proto'] == 'https'
                assert response.headers['Seen-X-Forwarded-Host'] == f'localhost:{port}'
                assert not response.headers['Seen-Forwarded']
            return response.status
        finally:
            client.close()

    for path in ('/', '/api/v1/profile/auth/complete', '/api/v1/roadmaps/calendars', '/calendar-oauth.html'):
        assert request(path, '127.0.0.2', '192.0.2.1') == 200
    recovery = '/api/v1/profile/auth/forgot-password'
    statuses = [request(recovery, '127.0.0.1', f'192.0.2.{i}') for i in range(1, 8)]
    assert statuses == [200] * 6 + [429], statuses
    assert request(recovery, '127.0.0.2', '192.0.2.7') == 200

    docker('exec', upstream, 'python', '-c', f"""
from urllib.request import Request, urlopen
from socket import gethostbyname, gethostname
req = Request('http://{gateway}/api/v1/profile/auth/complete', headers={{
    'X-Forwarded-For': '192.0.2.1', 'X-Real-IP': '192.0.2.2', 'X-Forwarded-Proto': 'https',
    'Authorization': 'Bearer ' + 'a' * 64,
}})
with urlopen(req, timeout=5) as response:
    assert response.headers['Seen-X-Real-IP'] == gethostbyname(gethostname())
    assert response.headers['Seen-X-Forwarded-Proto'] == 'http'
""")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--https', action='store_true', help='Require the host Caddy rehearsal.')
    args = parser.parse_args()
    if args.https and not shutil.which('caddy'):
        parser.error('Install Caddy to exercise HTTPS.')
    compose = (ROOT / 'infrastructure/docker/compose.yaml').read_text()
    image = re.search(r'^  gateway:\n    image: (nginx:\S+)', compose, re.MULTILINE).group(1)
    name = 'elo-security-' + uuid4().hex[:10]
    network = name + '-network'
    containers = []
    try:
        docker('network', 'create', network)
        with tempfile.TemporaryDirectory(prefix='elo-gateway-security-') as directory:
            server = Path(directory) / 'server.py'
            server.write_text(UPSTREAM)
            aliases = [value for service in ['profile', 'career', 'cv', 'assessment', 'roadmap', 'dashboard', 'jobs', 'socials']
                       for value in ['--network-alias', service + '-service']]
            upstream, gateway = name + '-upstream', name + '-gateway'
            docker('run', '-d', '--rm', '--name', upstream, '--network', network, *aliases,
                   '--network-alias', 'frontend', '-v', f'{server}:/server.py:ro', 'python:3.12-slim', 'python', '/server.py')
            containers.append(upstream)

            def start(name, *command):
                docker('run', '-d', '--rm', '--name', name, '--network', network, '-p', '127.0.0.1::80',
                       '-v', f'{ROOT / "infrastructure/gateway/nginx.conf"}:/etc/nginx/nginx.conf:ro',
                       *command)
                containers.append(name)
                return docker('port', name, '80').split(':')[-1]

            port = start(gateway, image)
            verify('http://127.0.0.1:' + port)
            print(f'Passed {image} HTTP sessions, webhook forwarding, body limits and private routes.')
            if args.https:
                production = gateway + '-production'
                port = start(production, '-v', f'{ROOT / "infrastructure/gateway/start.sh"}:/etc/elo/start.sh:ro',
                             '--entrypoint', '/bin/sh', image, '/etc/elo/start.sh')
                with caddy(directory, port) as (tls_port, context):
                    verify_forwarding(tls_port, context, upstream, production)
                print('Passed Caddy HTTPS, trusted client forwarding, untrusted peer and rate-limit isolation checks.')
    finally:
        for container in reversed(containers):
            subprocess.run(['docker', 'rm', '-f', container], capture_output=True, check=False)
        subprocess.run(['docker', 'network', 'rm', network], capture_output=True, check=False)


if __name__ == '__main__':
    main()
