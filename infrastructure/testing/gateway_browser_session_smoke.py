"""Verify browser cookie authentication against isolated NGINX and synthetic upstreams."""
from pathlib import Path
import subprocess
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4


ROOT = Path(__file__).resolve().parents[2]
MARKER = 'm' * 64
CREDENTIAL = 'a' * 64
UPSTREAM = '''from http.server import BaseHTTPRequestHandler, HTTPServer
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.command == 'PUT':
            self.rfile.read(int(self.headers['Content-Length']))
        if self.headers.get('Host') == 'elocareers.com' and self.path == '/api/v1/admin/access':
            authenticated = self.headers.get('Authorization') == 'Bearer ' + 'a' * 64 and not self.headers.get('Cookie')
        elif self.headers.get('Host') == 'elocareers.com' and self.path in ['/', '/api/me', '/assets/admin.js']:
            authenticated = not self.headers.get('Authorization') and self.headers.get('Cookie') == '__Secure-elo_entry=synthetic'
        elif self.path == '/api/v1/profile/billing/webhook':
            body = self.rfile.read(int(self.headers.get('Content-Length', '0')))
            authenticated = (self.headers.get('Stripe-Signature') == 'synthetic-signature'
                             and not self.headers.get('Authorization') and not self.headers.get('Cookie')
                             and body == b'{"test": true}')
        else:
            authenticated = self.headers.get('Authorization') == 'Bearer ' + 'a' * 64
        self.send_response(200 if authenticated else 401)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(b'{}')
    do_POST = do_GET
    do_PUT = do_GET
    def log_message(self, *args):
        pass
HTTPServer(('0.0.0.0', 8000), Handler).serve_forever()
'''


def docker(*args):
    return subprocess.check_output(['docker', *args], text=True).strip()


def verify(base):
    def request(path, headers, method='GET', data=None):
        try:
            with urlopen(Request(base + path, headers=headers, method=method, data=data), timeout=3) as response:
                return response.status
        except HTTPError as error:
            return error.code

    for attempt in range(30):
        try:
            if request('/api/v1/profile', {}) == 401:
                break
            time.sleep(0.2)
        except (OSError, TimeoutError):
            if attempt == 29:
                raise
            time.sleep(0.2)
    cookie = {'Cookie': f'elo_session={MARKER}.{CREDENTIAL}'}
    browser = {'X-Elo-Browser': '1', 'X-Elo-Session': MARKER}
    host = {'Host': 'elocareers.com'}
    entry = '/api/v1/admin/access'
    assert request(entry, {**host, **cookie}, 'POST') == 404
    assert request(entry, {**host, **cookie, **browser}, 'POST') == 200
    assert request(entry, {**host, **cookie, **browser}, 'POST', b'x' * 1025) == 413
    for path in ['/admin/', '/admin/api/me', '/admin/assets/admin.js']:
        assert request(path, {**host, **cookie, **browser}) == 404
        assert request(path, {**host, 'Cookie': '__Secure-elo_entry=synthetic', 'Authorization': 'Bearer anything'}) == 200
    assert request('/admin/api/grant', {**host, 'Cookie': '__Secure-elo_entry=synthetic'}, 'POST', b'x' * 4097) == 413
    for prefix in ['profile', 'profile/billing', 'career/', 'cv', 'assessments', 'roadmaps', 'dashboard', 'jobs',
                   'socials/profile', 'socials/expert-application', 'socials/expert-application/status',
                   'socials/expert-application/work-email/code', 'socials/operator/expert-applications', 'notifications']:
        path = '/api/v1/' + prefix
        assert request(path, cookie) == 401, f'{prefix}: cookie alone authenticated'
        assert request(path, browser) == 401, f'{prefix}: marker alone authenticated'
        assert request(path, {**browser, **cookie}) == 200, f'{prefix}: matched session failed'
        assert request(path, {**browser, **cookie, 'X-Elo-Session': 'n' * 64}) == 401, f'{prefix}: stale marker authenticated'
        assert request(path, {'Authorization': 'Bearer ' + CREDENTIAL}) == 200, f'{prefix}: explicit bearer failed'
        assert request(path, {**browser, 'Authorization': 'Bearer ' + CREDENTIAL}) == 401, f'{prefix}: browser bearer override authenticated'
        assert request(path, {**browser, **cookie}, 'POST') == 200, f'{prefix}: matched mutation failed'
    profile = '/api/v1/socials/profile'
    assert request(profile, {**browser, **cookie}, 'PUT', b'x' * (768 * 1024)) == 200
    assert request(profile, {**browser, **cookie}, 'PUT', b'x' * (768 * 1024 + 1)) == 413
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
    assert request('/api/v1/notifications/read-all', {**browser, **cookie}, 'POST', b'x' * 2048) == 200
    assert request('/api/v1/notifications/read-all', {**browser, **cookie}, 'POST', b'x' * 2049) == 413
    assert request('/internal/v1/notifications', {**browser, **cookie, 'X-Notification-Token': 'synthetic'}, 'POST') == 404
    assert request('/internal/v1/private', {**browser, **cookie}) == 404


def verify_edge(base):
    for path, status in [
        ('/api/v1/profile', 401),
        ('/api/v1/profile/auth/local-accounts', 404),
        ('/api/v1/profile/dev/account-type', 404),
        ('/api/v1/career/dev/reset', 404),
    ]:
        for attempt in range(30):
            try:
                urlopen(base + path, timeout=3)
            except HTTPError as response:
                assert response.code == status, (path, response.code)
                assert response.headers.get('Cache-Control') == 'private, no-store'
                assert response.headers.get('Strict-Transport-Security') == 'max-age=86400'
                assert 'Server' not in response.headers
                break
            except (OSError, TimeoutError):
                if attempt == 29:
                    raise
                time.sleep(0.2)
            else:
                raise AssertionError(path)
    with urlopen(Request(base + '/api/v1/profile', headers={'Authorization': 'Bearer ' + CREDENTIAL}), timeout=3) as response:
        assert response.status == 200
        assert response.headers.get_all('Cache-Control') == ['private, no-store']


def main():
    name = 'elo-security-' + uuid4().hex[:10]
    network = name + '-network'
    containers = []
    try:
        docker('network', 'create', network)
        with tempfile.TemporaryDirectory(prefix='elo-gateway-security-') as directory:
            server = Path(directory) / 'server.py'
            server.write_text(UPSTREAM)
            aliases = [value for service in ['profile', 'career', 'cv', 'assessment', 'roadmap', 'dashboard', 'jobs', 'socials', 'notification']
                       for value in ['--network-alias', service + '-service']]
            upstream, gateway = name + '-upstream', name + '-gateway'
            docker('run', '-d', '--rm', '--name', upstream, '--network', network, *aliases,
                   '--network-alias', 'admin-portal', '--network-alias', 'frontend', '-v', f'{server}:/server.py:ro', 'python:3.12-slim', 'python', '/server.py')
            containers.append(upstream)
            docker('run', '-d', '--rm', '--name', gateway, '--network', network, '--network-alias', 'gateway', '-p', '127.0.0.1::80',
                   '-v', f'{ROOT / "infrastructure/gateway/nginx.conf"}:/etc/nginx/nginx.conf:ro', 'nginx:alpine')
            containers.append(gateway)
            port = docker('port', gateway, '80').split(':')[-1]
            verify('http://127.0.0.1:' + port)
            edge = name + '-edge'
            docker('run', '-d', '--rm', '--name', edge, '--network', network, '-p', '127.0.0.1::80',
                   '-e', 'ELO_DOMAIN=:80', '-v', f'{ROOT / "infrastructure/gateway/Caddyfile"}:/etc/caddy/Caddyfile:ro',
                   'caddy:2-alpine')
            containers.append(edge)
            verify_edge('http://127.0.0.1:' + docker('port', edge, '80').split(':')[-1])
            print('Passed browser authentication, billing webhook, body limit, private route and edge checks.')
    finally:
        for container in reversed(containers):
            subprocess.run(['docker', 'rm', '-f', container], capture_output=True, check=False)
        subprocess.run(['docker', 'network', 'rm', network], capture_output=True, check=False)


if __name__ == '__main__':
    main()
