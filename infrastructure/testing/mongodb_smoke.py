"""Check MongoDB bootstrap, data persistence and service permissions on an isolated Linux engine."""
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
from tempfile import TemporaryDirectory
from uuid import uuid4


ROOT = Path(__file__).resolve().parents[2]
JOBS = ('mongodb-career-init', 'mongodb-planning-init', 'mongodb-jobs-init', 'mongodb-socials-init')
OWNERS = ('profile', 'cv', 'career', 'assessment', 'roadmap', 'jobs', 'socials')
PROBE = """
const {owners, project, fresh, version: expectedVersion} = JSON.parse(process.env.ELO_MONGO_PROBE);
function expectDenied(database, command) {
  let result;
  try {
    result = database.runCommand(command);
  } catch (error) {
    result = error;
  }
  if (result.code !== 13) throw new Error('Expected Unauthorized');
}
for (const [name, uri] of Object.entries(owners)) {
  const connection = new Mongo(uri);
  const own = connection.getDB(name);
  if (own.version() !== expectedVersion) throw new Error('Unexpected server version');
  const records = own.getCollection('bootstrap_probe');
  if (fresh) records.insertOne({_id: project, owner: name});
  if (records.findOne({_id: project})?.owner !== name) throw new Error('Lost owner record');
  if (records.updateOne({_id: project}, {$inc: {writes: 1}}).modifiedCount !== 1 ||
      Number(records.findOne({_id: project}).writes) !== (fresh ? 1 : 2)) throw new Error('Owner update failed');
  for (const other of Object.keys(owners)) {
    if (other === name) continue;
    const foreign = connection.getDB(other);
    expectDenied(foreign, {find: 'bootstrap_probe', filter: {_id: project}});
    expectDenied(foreign, {insert: 'bootstrap_probe', documents: [{_id: name}]});
  }
}
print('verified');
"""


def check_model(model, project, env):
    volume = model['volumes']['profile_data']
    if (model['name'] != project or set(model['volumes']) != {'profile_data'}
            or volume['name'] != project + '_profile_data_83' or volume.get('external')
            or volume.get('driver_opts') or not model['networks']['database']['internal']):
        raise RuntimeError('Refusing an unexpected project, network or data volume.')
    services = model['services']
    image = services['mongodb']['image']
    match = re.fullmatch(r'mongo:(\d+\.\d+\.\d+)@sha256:[0-9a-f]{64}', image)
    if not match:
        raise RuntimeError('MongoDB needs a patch version and image digest.')
    for name in ('mongodb', *JOBS):
        service = services[name]
        if service['image'] != image or service.get('ports') or set(service['networks']) != {'database'}:
            raise RuntimeError(f'Unexpected image or network exposure on {name}.')
        writable = [(m['type'], m['source'], m['target']) for m in service['volumes'] if not m.get('read_only')]
        if writable != ([('volume', 'profile_data', '/data/db')] if name == 'mongodb' else []):
            raise RuntimeError(f'Refusing unexpected writable storage on {name}.')
    owners = {}
    for service in OWNERS:
        config = services[service + '-service']['environment']
        database = 'elo_ingestion' if service == 'cv' else 'elo_' + service
        password = env[service.upper() + '_DB_PASSWORD']
        uri = f'mongodb://elo_{service}:{password}@mongodb:27017/{database}'
        if config['MONGODB_URI'] != uri or config['MONGODB_DATABASE'] != database:
            raise RuntimeError(f'Incorrect {service} database connection.')
        owners[database] = uri
    return match.group(1), owners


def run(home):
    project = 'elo-mongodb-smoke-' + uuid4().hex
    env = dict(PATH=os.environ['PATH'], HOME=home, APP_ENV='development', AUTH_MODE='local_test',
               AI_ENABLED='false', OPPORTUNITY_ENABLED='false', MONGO_ROOT_PASSWORD=secrets.token_hex(24))
    for owner in OWNERS:
        env[owner.upper() + '_DB_PASSWORD'] = secrets.token_hex(24)

    def docker(*args, **extra):
        result = subprocess.run(['docker', *args], cwd=ROOT, env=env | extra, timeout=240,
                                text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if result.returncode:
            action = args[7] if args[0] == 'compose' and len(args) > 7 else args[0]
            raise RuntimeError(f'Docker {action} failed with exit code {result.returncode} in {project}.')
        return result.stdout.strip()

    def compose(*args):
        return docker('compose', '--env-file', '/dev/null', '-p', project, '-f', 'infrastructure/docker/compose.yaml', *args)

    model = json.loads(compose('config', '--format', 'json'))
    version, owners = check_model(model, project, env)
    if (docker('volume', 'ls', '-q', '--filter', 'name=' + project)
            or docker('ps', '-aq', '--filter', 'label=com.docker.compose.project=' + project)
            or docker('network', 'ls', '-q', '--filter', 'name=' + project)):
        raise RuntimeError('Refusing to reuse existing Docker resources.')
    print(model['services']['mongodb']['image'], docker('info', '--format', 'Docker {{.ServerVersion}}, kernel {{.KernelVersion}}'),
          docker('compose', 'version'), flush=True)
    try:
        previous = set()
        for fresh in (True, False):
            compose('up', '-d', '--no-build', '--force-recreate', 'mongodb', *JOBS)
            container = compose('ps', '--quiet', 'mongodb')
            jobs = compose('ps', '--all', '--quiet', *JOBS).split()
            current = {container, *jobs}
            if not container or len(current) != len(JOBS) + 1 or current & previous:
                raise RuntimeError('Missing or unchanged MongoDB containers.')
            previous = current
            if docker('wait', *jobs).split() != ['0'] * len(JOBS):
                raise RuntimeError('A MongoDB initialization job failed.')
            probe = json.dumps(dict(owners=owners, project=project, fresh=fresh, version=version))
            output = docker('exec', '-e', 'ELO_MONGO_PROBE', container, 'mongosh', '--quiet', '--nodb',
                            '--eval', PROBE, ELO_MONGO_PROBE=probe)
            if 'verified' not in output.splitlines():
                raise RuntimeError('Missing MongoDB ownership verification.')
            print('Fresh start' if fresh else 'Recreated containers',
                  'passed all four jobs, seven owners, 42 rejected reads and 42 rejected writes across databases.', flush=True)
    finally:
        compose('down', '--volumes')


if __name__ == '__main__':
    with TemporaryDirectory() as home:
        run(home)
