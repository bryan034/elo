"""Exercise Career's sandboxed browser worker on a JavaScript job fixture inside the rehearsal stack."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys


PASSED = 'PASS: sandboxed Chromium extracted the synthetic job from in-memory HTML and JavaScript.'
BLOCKED = 'BLOCKED: sandboxed Chromium could not launch. Career returned the paste/upload fallback without retrying.'


def guest():
    from contextlib import redirect_stdout
    from functools import partial
    import io
    import socket
    from unittest.mock import patch

    from playwright.sync_api import BrowserType, Error
    from app.clients import job_browser, job_url
    from app.clients.public_url import URL_IMPORT_FAILED
    from app.workers import browser_preview

    status = dict(line.split(':', 1) for line in Path('/proc/self/status').read_text().splitlines())
    if (os.geteuid() != 10001 or int(status['CapEff'], 16) or int(status['NoNewPrivs']) != 1
            or int(status['Seccomp']) != 2):
        raise SystemExit('Unsafe Career process settings.')

    # A numeric fixture origin exercises the real public-address check without DNS.
    address = '93.184.216.34'
    origin = 'https://' + address
    url = origin + '/job'
    script = origin + '/job.js'
    shell = b'<html><head></head><body><script src="/job.js"></script></body></html>'
    javascript = b"""
    const posting = document.createElement('script');
    posting.type = 'application/ld+json';
    posting.textContent = JSON.stringify({
      '@type': 'JobPosting', title: 'Synthetic analyst', description: 'Analyse synthetic records using SQL.'
    });
    document.head.appendChild(posting);
    """
    calls = []
    launches = []
    violations = []

    def guard(event, args):
        if ((event == 'socket.connect' and args[0].family in (socket.AF_INET, socket.AF_INET6))
                or (event == 'socket.getaddrinfo' and args[0] != address)):
            violations.append(event)
            raise RuntimeError('Unexpected network operation.')

    def fetch(target, deadline):
        calls.append(target)
        if target == url:
            return 200, {'content-type': 'text/html'}, shell
        if target == script:
            return 200, {'content-type': 'application/javascript'}, javascript
        raise RuntimeError('Unexpected fixture request.')

    launch = BrowserType.launch

    def sandboxed(browser, **options):
        if (browser.name != 'chromium' or options.get('chromium_sandbox') is not True
                or any('sandbox' in arg for arg in options.get('args', ())) or launches):
            raise RuntimeError('Refused an unsafe or repeated launch.')
        launches.append('starting')
        try:
            result = launch(browser, **options)
        except Error:
            launches[0] = 'blocked'
            raise
        launches[0] = 'started'
        return result

    sys.addaudithook(guard)
    try:
        job_url.import_url(url, fetch=fetch)
    except job_url.RenderRequired as handoff:
        if handoff.url != url:
            raise RuntimeError('Unexpected handoff origin.')
    else:
        raise RuntimeError('The job page did not request a browser.')

    output = io.StringIO()
    render = partial(job_browser.render_url, fetch=fetch)
    with (patch.object(BrowserType, 'launch', sandboxed), patch.object(browser_preview, 'render_url', render),
          patch.object(sys, 'argv', ['browser_preview', '20']),
          patch.object(sys, 'stdin', io.TextIOWrapper(io.BytesIO(url.encode()))), redirect_stdout(output)):
        browser_preview.main()
    payload = json.loads(output.getvalue())
    if violations:
        raise RuntimeError('A network operation was attempted.')
    if launches == ['blocked'] and calls == [url] and payload == {'error': URL_IMPORT_FAILED}:
        print(BLOCKED)
        return 2
    preview = payload.get('preview', {})
    if (launches != ['started'] or calls != [url, url, script] or preview.get('source_url') != url
            or 'Synthetic analyst' not in preview.get('text', '') or 'using SQL' not in preview['text']):
        raise RuntimeError('Unexpected browser acquisition or extraction result.')
    print(PASSED)
    return 0


def run(project):
    if not re.fullmatch(r'elo-(?:rehearsal|restore)-[a-z0-9][a-z0-9_-]*', project):
        raise SystemExit('Specify an isolated elo-rehearsal-* or elo-restore-* project.')

    def docker(*args):
        return subprocess.check_output(['docker', *args], text=True, timeout=10).split()

    ids = docker('ps', '--no-trunc', '-q', '--filter', 'label=com.docker.compose.project=' + project,
                 '--filter', 'label=com.docker.compose.service=career-service')
    if len(ids) != 1:
        raise SystemExit('Expected exactly one running Career service.')
    state = docker('container', 'inspect', '--format', '{{.HostConfig.Privileged}} {{.HostConfig.ReadonlyRootfs}} '
                   '{{range .NetworkSettings.Networks}}{{println .NetworkID}}{{end}}', ids[0])
    if state[:2] != ['false', 'true'] or len(state) != 4:
        raise SystemExit('Expected a read-only, unprivileged Career container with two private networks.')
    networks = docker('network', 'inspect', '--format', '{{.Internal}}:{{index .Labels "com.docker.compose.project"}}:'
                      '{{index .Labels "com.docker.compose.network"}}', *state[2:])
    if sorted(networks) != [f'true:{project}:backend', f'true:{project}:database']:
        raise SystemExit('Refusing a Career container with external or unrelated networks.')

    result = subprocess.run([
        'docker', 'exec', '-i', ids[0], '/usr/bin/env', '-i', 'PATH=/usr/local/bin:/usr/bin:/bin',
        'HOME=/tmp', 'TMPDIR=/tmp', 'PLAYWRIGHT_BROWSERS_PATH=/opt/playwright',
        'timeout', '-k', '4', '40', 'python', '-B', '-',
    ], input=Path(__file__).read_text(encoding='utf-8'), text=True, capture_output=True, timeout=55)
    if (result.returncode, result.stdout.strip()) not in {(0, PASSED), (2, BLOCKED)}:
        raise SystemExit(f'Career browser smoke failed with status {result.returncode}. No sandbox settings changed.')
    print(result.stdout.strip())
    return result.returncode


if __name__ == '__main__':
    if __file__ == '<stdin>':
        sys.exit(guest())
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--project', required=True)
    sys.exit(run(parser.parse_args().project))
