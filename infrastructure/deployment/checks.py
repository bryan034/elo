"""Read-only availability checks and fixed, non-identifying alert messages."""
import http.client
import json
from pathlib import Path
import shutil
import subprocess
import sys
import time
from urllib.parse import urlsplit

from recovery import snapshots


def request(url, body=None):
    endpoint = urlsplit(url)
    if not endpoint.hostname or endpoint.username is not None or endpoint.fragment:
        raise RuntimeError('Invalid monitoring URL.')
    if endpoint.scheme == 'https':
        connector = http.client.HTTPSConnection
    elif endpoint.scheme == 'http' and endpoint.hostname in ('127.0.0.1', 'localhost', '::1'):
        connector = http.client.HTTPConnection
    else:
        raise RuntimeError('An HTTPS destination is required outside loopback.')
    connection = connector(endpoint.hostname, endpoint.port, timeout=6)
    try:
        path = (endpoint.path or '/') + ('?' + endpoint.query if endpoint.query else '')
        if body is None:
            connection.request('GET', path)
        else:
            connection.request('POST', path, json.dumps(body), {'Content-Type': 'application/json'})
        response = connection.getresponse()
        if not 200 <= response.status < 300:
            raise RuntimeError('Unexpected HTTP status.')
        return response.read(65536)
    finally:
        connection.close()


def notify(settings, operation):
    url = settings.get('ELO_ALERT_URL')
    if not url:
        print('Alert destination is unset.', file=sys.stderr)
        return
    try:
        request(url, {'application': 'elo', 'event': operation + '_failed'})
    except (OSError, ValueError, RuntimeError, http.client.HTTPException):
        print('Alert delivery failed.', file=sys.stderr)


def probe_site(settings, retries=1):
    site = settings.get('ELO_SITE_URL') or 'https://localhost'
    for attempt in range(retries):
        try:
            if not request(site + '/'):
                raise RuntimeError('Empty site response.')
            config = json.loads(request(site + '/api/v1/profile/auth-config'))
            if config.get('mode') == 'email' and config.get('development_tools_enabled') is False:
                return
        except (OSError, ValueError, RuntimeError, http.client.HTTPException, AttributeError):
            pass
        if attempt + 1 < retries:
            time.sleep(2)
    raise RuntimeError('Site or closed-pilot authentication readiness failed.')


def check_health(project):
    project.assert_database()
    probe_site(project.settings)
    ids = project.compose('ps', '--all', '-q', *project.services).splitlines()
    if len(ids) != len(project.services):
        raise RuntimeError('Missing or duplicate service containers.')
    fields = '{{index .Config.Labels "com.docker.compose.service"}} {{.State.Status}} {{.State.Health.Status}} {{.RestartCount}}'
    rows = subprocess.check_output(['docker', 'inspect', '--format', fields, *ids],
                                   text=True, stderr=subprocess.DEVNULL, timeout=30).splitlines()
    healthy = {row.split()[0] for row in rows if row.endswith(' running healthy 0')}
    if healthy != set(project.services):
        raise RuntimeError('Check health and restart counts for ' + ', '.join(sorted(set(project.services) - healthy)))
    disk = shutil.disk_usage('/')
    available = next(int(line.split()[1]) for line in Path('/proc/meminfo').read_text().splitlines()
                     if line.startswith('MemAvailable:')) // 1024
    latest = max((item.stat().st_mtime for item in snapshots(project)), default=0)
    age = (time.time() - latest) / 3600
    if not 0 <= age <= 26:
        raise RuntimeError('Missing or stale encrypted backup.')
    if disk.free < max(5 * 1024 ** 3, disk.total // 10) or available < 512:
        raise RuntimeError('Low disk space or available memory.')
    print(f'Healthy. {len(healthy)} services, {available} MiB available, '
          f'{disk.free / 1024 ** 3:.1f} GiB free, last backup {age:.1f} hours ago.')
