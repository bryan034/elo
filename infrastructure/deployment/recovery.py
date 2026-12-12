"""Standalone MongoDB backup and restore for the seven application databases."""
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import subprocess
import tempfile
import time

from drain import wait_for_idle

SNAPSHOT = re.compile(r'\d{8}T\d{6}Z-[a-f0-9]{12}')
MONGO_TOOL = r'''
set -eu
umask 077
config=$(mktemp /dev/shm/elo.XXXXXX)
trap 'rm -f "$config"' EXIT
printf 'password: "%s"\n' "$MONGO_INITDB_ROOT_PASSWORD" > "$config"
"$@" --config="$config" --username="$MONGO_INITDB_ROOT_USERNAME" --authenticationDatabase=admin --quiet
'''


def vault(project):
    mount = Path(project.settings['ELO_BACKUP_DIR'])
    checkout = Path(__file__).resolve().parents[2]
    if (not mount.is_absolute() or not mount.is_mount() or mount == Path('/')
            or mount.resolve().is_relative_to(checkout) or (mount / project.name).is_symlink()):
        raise RuntimeError('ELO_BACKUP_DIR must be a dedicated mounted backup destination.')
    return mount / project.name


def snapshots(project):
    root = vault(project)
    if root.is_dir():
        for entry in root.iterdir():
            if (SNAPSHOT.fullmatch(entry.name) and not entry.is_symlink()
                    and all(not p.is_symlink() and p.is_file()
                            for p in (entry / (name + '.age') for name in [*project.databases, 'manifest']))):
                yield entry


def mongo(project, *args):
    return [*project.command, 'exec', '-T', 'mongodb', 'sh', '-c', MONGO_TOOL, 'elo', *args]


def pipe(source, target, output=None):
    with subprocess.Popen(source, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as producer:
        try:
            result = subprocess.run(target, stdin=producer.stdout, stdout=output or subprocess.DEVNULL,
                                    stderr=subprocess.DEVNULL, timeout=1800)
            producer.stdout.close()
            if producer.wait(timeout=30) or result.returncode:
                raise RuntimeError('Database or encryption stream failed.')
        finally:
            if producer.poll() is None:
                producer.kill()


@contextmanager
def maintenance(project):
    def interrupted(signum, frame):
        raise RuntimeError('Backup interrupted.')

    apps = ['gateway', 'frontend', *project.writers]
    project.assert_database()
    ids = project.compose('ps', '-q', *apps).splitlines()
    if len(ids) != len(apps):
        raise RuntimeError('All application services must be running before backup.')
    writers = project.compose('ps', '-q', *project.writers).splitlines()
    if len(writers) != len(project.writers) or not set(writers).issubset(ids):
        raise RuntimeError('Could not identify all running writers.')
    old_handler = signal.signal(signal.SIGTERM, interrupted)
    try:
        project.compose('stop', '-t', '60', 'gateway', 'frontend')
        wait_for_idle(project)
        project.compose('stop', '-t', '120', *project.writers, timeout=1200)
        statuses = subprocess.check_output(['docker', 'inspect', '-f', '{{.State.Status}} {{.State.ExitCode}}',
                                            *writers], text=True, stderr=subprocess.DEVNULL, timeout=30).splitlines()
        if len(statuses) != len(writers) or any(status not in ('exited 0', 'exited 143') for status in statuses):
            raise RuntimeError('A writer failed to drain. Refusing to back up.')
        yield
    finally:
        signal.signal(signal.SIGTERM, old_handler)
        project.compose('start', '--wait', '--wait-timeout', '180', *apps, timeout=240)
        project.compose('exec', '-T', 'gateway', 'nginx', '-s', 'reload')


def checksum(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def backup(project):
    remote = vault(project)
    remote.mkdir(mode=0o700, exist_ok=True)
    recipient = project.settings['ELO_BACKUP_RECIPIENT']
    days = int(project.settings.get('ELO_BACKUP_RETENTION_DAYS') or 7)
    if not re.fullmatch('age1[a-z0-9]{58}', recipient) or not 1 <= days <= 365:
        raise RuntimeError('Check ELO_BACKUP_RECIPIENT and ELO_BACKUP_RETENTION_DAYS.')
    identifier = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ-') + secrets.token_hex(6)
    encrypt = ['age', '-r', recipient]
    with tempfile.TemporaryDirectory(dir=project.state) as directory:
        local = Path(directory)
        with maintenance(project):
            for db in project.databases:
                with (local / (db + '.age')).open('xb') as output:
                    pipe(mongo(project, 'mongodump', '--db', db, '--gzip', '--archive'), encrypt, output)
        files = {p.name: checksum(p) for p in local.iterdir()}
        manifest = dict(revision=project.current, mongodb=project.mongo, project=project.name, files=files,
                        site=project.history['site'], port=project.history['port'])
        with (local / 'manifest.age').open('xb') as output:
            subprocess.run(encrypt, input=json.dumps(manifest).encode(), stdout=output,
                           stderr=subprocess.DEVNULL, check=True, timeout=30)
        with tempfile.TemporaryDirectory(dir=remote) as stage:
            target = Path(stage) / identifier
            target.mkdir(mode=0o700)
            for item in local.iterdir():
                copy = target / item.name
                shutil.copyfile(item, copy)
                if checksum(copy) != checksum(item):
                    raise RuntimeError('Encrypted copy did not verify.')
            target.rename(remote / identifier)
    for item in snapshots(project):
        if item.name != identifier and item.stat().st_mtime < time.time() - days * 86400:
            shutil.rmtree(item)
    print('Encrypted backup complete', identifier)


def restore(project, snapshot, identity):
    if not project.name.startswith('elo-restore-') or not identity or not snapshot:
        raise RuntimeError('Specify a fresh elo-restore- project, --snapshot and --identity.')
    project.assert_fresh()
    if (not SNAPSHOT.fullmatch(snapshot.name) or not snapshot.is_dir() or snapshot.is_symlink()
            or (snapshot / 'manifest.age').is_symlink()):
        raise RuntimeError('Select a complete snapshot directory.')
    if not identity.is_file() or identity.stat().st_mode & 0o077:
        raise RuntimeError('Supply an owner-only recovery identity file.')
    decrypt = ['age', '-d', '-i', identity]
    data = subprocess.check_output([*decrypt, snapshot / 'manifest.age'], stderr=subprocess.DEVNULL, timeout=30)
    manifest = json.loads(data)
    if (manifest['site'] == project.site or manifest['port'] == project.port
            or not project.site.startswith('https://localhost:')):
        raise RuntimeError('Restore needs a separate loopback HTTPS site and a distinct gateway port.')
    if (manifest['revision'] != project.revision or manifest['mongodb'] != project.mongo
            or manifest['project'] == project.name
            or set(manifest['files']) != {db + '.age' for db in project.databases}):
        raise RuntimeError('Snapshot and release do not match.')
    for filename, digest in manifest['files'].items():
        archive = snapshot / filename
        if archive.is_symlink() or checksum(archive) != digest:
            raise RuntimeError('Encrypted backup checksum failed.')
        subprocess.run([*decrypt, archive], check=True, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, timeout=1800)
    project.build()
    project.check_addresses()
    project.assert_fresh()
    project.start_database()
    for db in project.databases:
        pipe([*decrypt, snapshot / (db + '.age')],
             mongo(project, 'mongorestore', '--stopOnError', '--gzip', '--archive', '--nsInclude', db + '.*'))
    project.switch()
    project.save()
    print('Isolated restore ready. Verify ownership and stored evidence through the APIs.')
