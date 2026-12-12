"""Operate a single closed-pilot Compose project on its Linux host."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time

from checks import check_health, probe_site, notify
from recovery import backup, restore
from validate import APIS, JOBS, RUNNING, OWNERS

ROOT = Path(__file__).resolve().parents[2]
RELEASE = re.compile(r'[0-9a-f]{40}(?:[0-9a-f]{24})?')
OPTIONS = ('ELO_SITE_URL', 'ELO_ALERT_URL', 'ELO_BACKUP_RECIPIENT', 'ELO_BACKUP_DIR',
           'ELO_BACKUP_RETENTION_DAYS', 'ELO_STATE_DIR')


def run(*command, input_text=None, timeout=120, stream=False):
    result = subprocess.run(command, text=True, input=input_text, timeout=timeout,
                            stdout=None if stream else subprocess.PIPE,
                            stderr=None if stream else subprocess.PIPE)
    if result.returncode:
        action = command[1]
        if action == 'compose':
            action = next((part for part in command[2:] if part in (
                'create', 'build', 'pull', 'start', 'stop', 'exec', 'ps', 'config', 'up')), 'compose')
        raise RuntimeError(f'{Path(command[0]).name} failed during {action}')
    return (result.stdout or '').strip()


class Project:
    def __init__(self, args):
        self.name = args.project
        if not re.fullmatch(r'[a-z0-9][a-z0-9_-]{1,48}', self.name) or self.name == 'elo-profile':
            raise RuntimeError('Use an explicit project separate from development.')
        self.env_file = args.env_file.resolve()
        if self.env_file not in (Path('/dev/null'), ROOT / 'infrastructure/docker/.env'):
            raise RuntimeError('Only the deployment env file or /dev/null is supported.')
        self.base = ['docker', 'compose', '--env-file', str(self.env_file), '-p', self.name]
        values = {key: '${' + key + ':-}' for key in OPTIONS}
        spec = {'services': {'settings': {'image': 'scratch', 'environment': values}}}
        model = run(*self.base, '-f', '-', 'config', '--format', 'json', input_text=json.dumps(spec))
        self.settings = json.loads(model)['services']['settings']['environment']
        directory = Path(self.settings['ELO_STATE_DIR'] or '/var/lib/elo')
        if not directory.is_absolute() or directory.resolve().is_relative_to(ROOT):
            raise RuntimeError('ELO_STATE_DIR must be absolute and outside the checkout.')
        self.state = directory / self.name
        self.state.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.services = sorted(RUNNING)
        self.writers = sorted(APIS)
        self.databases = ['elo_ingestion' if owner == 'cv' else 'elo_' + owner for owner in OWNERS]

    def acquire(self, action):
        self.lock = (self.state / 'lock').open('a')
        deadline = time.monotonic() + (90 if action == 'backup' else 0)
        while True:
            try:
                fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise RuntimeError('Another operation holds the project lock.') from None
                time.sleep(1)
        self.record = self.state / 'release.json'
        self.pending = self.state / 'pending.json'
        self.history = json.loads(self.record.read_text()) if self.record.exists() else {}
        self.current = self.history.get('current')

    def select(self, revision):
        if not revision or not RELEASE.fullmatch(revision):
            raise RuntimeError('Specify the full reviewed Git revision.')
        source = self.state / revision
        if not source.exists():
            kind = run('git', '-C', ROOT, 'cat-file', '-t', revision)
            if kind != 'commit' and not (kind == 'tree' and self.env_file == Path('/dev/null')):
                raise RuntimeError('A reviewed commit is required outside an isolated rehearsal.')
            with tempfile.TemporaryDirectory(dir=self.state) as stage:
                archive = Path(stage) / 'release.tar'
                run('git', '-C', ROOT, 'archive', '--output', archive, revision)
                unpacked = Path(stage) / 'source'
                unpacked.mkdir()
                run('tar', '--no-same-owner', '--same-permissions', '-xf', archive, '-C', unpacked)
                unpacked.rename(source)
        self.revision = revision
        os.environ['ELO_RELEASE'] = revision
        infra = source / 'infrastructure'
        self.command = [*self.base, '-f', infra / 'docker/compose.yaml',
                        '-f', infra / 'docker/compose.production.yaml']
        run('sh', infra / 'deployment/validate.sh', '--env-file', self.env_file, '-p', self.name, stream=True)
        self.model = json.loads(self.compose('config', '--format', 'json'))
        self.mongo = self.model['services']['mongodb']['image']
        self.volume = self.model['volumes']['profile_data']['name']
        self.port = self.model['services']['gateway']['ports'][0]['published']
        self.site = self.settings['ELO_SITE_URL'] or 'https://localhost'
        if self.history and self.history['mongodb'] != self.mongo:
            raise RuntimeError('Database image changed. Prepare a separate database migration.')

    def compose(self, *args, **kwargs):
        return run(*self.command, *args, **kwargs)

    def assert_fresh(self):
        if self.history or self.pending.exists():
            raise RuntimeError('The target project already has a deployment record.')
        label = 'label=com.docker.compose.project=' + self.name
        for resource in ('container', 'volume', 'network'):
            flags = ['-a'] if resource == 'container' else []
            if run('docker', resource, 'ls', *flags, '-q', '--filter', label):
                raise RuntimeError('The target project already owns Docker resources.')
        existing = set(run('docker', 'volume', 'ls', '-q').splitlines())
        if any(v['name'] in existing for v in self.model['volumes'].values()):
            raise RuntimeError('The target volume already exists.')

    def database_identity(self):
        info = json.loads(run('docker', 'volume', 'inspect', self.volume))[0]
        if (info['Labels'].get('com.docker.compose.project') != self.name or
                info['Labels'].get('com.docker.compose.volume') != 'profile_data'):
            raise RuntimeError('Unexpected database volume ownership.')
        return [self.volume, info['CreatedAt']]

    def assert_database(self):
        record = self.history or json.loads(self.pending.read_text())
        if self.database_identity() != record['volume']:
            raise RuntimeError('The recorded database volume is missing or has changed.')
        container = self.compose('ps', '--all', '--quiet', 'mongodb')
        selector = '{{.Config.Image}} {{range .Mounts}}{{if eq .Destination "/data/db"}}{{.Name}}{{end}}{{end}}'
        if not container or run('docker', 'inspect', '-f', selector, container) != f'{self.mongo} {self.volume}':
            raise RuntimeError('Database container, volume or image changed. Check database recovery.')

    def check_addresses(self):
        profile = self.model['services']['profile-service']
        values = profile['environment']
        code = ('import sys,json\nfrom app.core.mail import normalize_email\n'
                'for address in json.load(sys.stdin): normalize_email(address.strip())')
        addresses = [values['SMTP_FROM'], *values['ALLOWED_TESTER_EMAILS'].split(',')]
        try:
            run('docker', 'run', '--rm', '-i', '--pull', 'never', '--network', 'none',
                profile['image'], 'python', '-c', code, input_text=json.dumps(addresses))
        except RuntimeError:
            raise RuntimeError('Profile could not validate ALLOWED_TESTER_EMAILS and SMTP_FROM.') from None

    def start_database(self):
        self.compose('pull', '--policy', 'missing', 'gateway', 'mongodb', timeout=600)
        if self.current:
            self.assert_database()
            self.compose('start', '--wait', '--wait-timeout', '120', 'mongodb', timeout=160)
            return
        if self.pending.exists():
            pending = json.loads(self.pending.read_text())
            if pending['revision'] != self.revision:
                raise RuntimeError('Only the interrupted first release can resume on its original volume.')
            self.assert_database()
        else:
            self.assert_fresh()
            self.compose('create', '--no-build', 'mongodb')
            self.pending.write_text(json.dumps(dict(revision=self.revision, volume=self.database_identity())))
        self.compose('start', '--wait', '--wait-timeout', '120', 'mongodb', timeout=160)
        for job in sorted(JOBS):
            self.compose('up', '--no-deps', '--exit-code-from', job, job, timeout=120)

    def switch(self):
        self.compose('up', '-d', '--no-build', '--no-deps', '--pull', 'never', '--wait',
                     '--wait-timeout', '180', *sorted(APIS | {'frontend', 'gateway'}), timeout=240)
        self.compose('exec', '-T', 'gateway', 'nginx', '-s', 'reload')
        probe_site(self.settings, retries=10)

    def save(self):
        previous = self.current if self.revision != self.current else self.history.get('previous')
        record = dict(current=self.revision, previous=previous, mongodb=self.mongo,
                      volume=self.database_identity(), site=self.site, port=self.port)
        pending = self.record.with_suffix('.tmp')
        pending.write_text(json.dumps(record) + '\n')
        pending.replace(self.record)
        self.pending.unlink(missing_ok=True)

    def build(self):
        for name in sorted(APIS | {'frontend'}):
            print('Building', name, flush=True)
            self.compose('build', name, timeout=1800)

    def deploy(self, rollback):
        if self.name.startswith('elo-restore-'):
            raise RuntimeError('Recovery projects cannot be deployed as live releases.')
        if rollback and self.revision != self.history.get('previous'):
            raise RuntimeError('Only the recorded previous application release can be rolled back.')
        if self.revision in (self.current, self.history.get('previous')):
            for name in sorted(APIS | {'frontend'}):
                run('docker', 'image', 'inspect', '--format', '{{.Id}}', self.model['services'][name]['image'])
        else:
            if not self.current and not self.pending.exists():
                self.assert_fresh()
            self.build()
        self.check_addresses()
        self.start_database()
        try:
            self.switch()
        except Exception:
            if self.current and self.current != self.revision:
                print('Readiness failed. Restoring the previous application images.', file=sys.stderr)
                self.select(self.current)
                self.switch()
            raise
        self.save()
        print('Ready', self.name, self.revision)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('action', choices=('deploy', 'healthcheck', 'backup', 'restore'))
    parser.add_argument('-p', '--project', required=True)
    parser.add_argument('--env-file', type=Path, default=ROOT / 'infrastructure/docker/.env')
    parser.add_argument('--revision')
    parser.add_argument('--rollback', action='store_true')
    parser.add_argument('--identity', type=Path)
    parser.add_argument('--snapshot', type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    project = Project(args)
    if args.action in ('healthcheck', 'backup'):
        try:
            project.acquire(args.action)
            project.select(project.current)
            if args.action == 'backup':
                backup(project)
            else:
                check_health(project)
        except Exception:
            notify(project.settings, args.action)
            raise
    else:
        project.acquire(args.action)
        project.select(args.revision)
        if args.action == 'deploy':
            project.deploy(args.rollback)
        else:
            restore(project, args.snapshot, args.identity)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError, KeyError, subprocess.SubprocessError) as error:
        message = str(error) if type(error) is RuntimeError else type(error).__name__
        sys.exit('Operation stopped. ' + message)
