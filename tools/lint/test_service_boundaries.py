import ast
import json
import re
from pathlib import Path

import pytest
from service_boundaries import PEERS, PREFIX, gateway_errors, source_errors

ROOT = Path(__file__).resolve().parents[2]
GATEWAY = (ROOT / 'infrastructure/gateway/nginx.conf').read_text(encoding='utf-8')


def test_service_diagram_matches_allowed_dependencies():
    diagram = (ROOT / 'docs/architecture/diagrams/service-api-dependencies.mmd').read_text(encoding='utf-8')
    edges = re.findall(r'^\s*(\w+)\s+(?:-->|-\.->)(?:\|[^|]+\|)?\s+(\w+)', diagram.lower(), re.MULTILINE)
    assert set(edges) == {(caller, peer) for caller, peers in PEERS.items() for peer in peers}


def test_public_api_index_links_to_the_owning_service():
    rows = (ROOT / 'docs/api/README.md').read_text(encoding='utf-8').splitlines()
    for service, prefix in PREFIX.items():
        [row] = [line for line in rows if line.startswith(f'| `/api/v1/{prefix}` |')]
        assert f'/services/{service}-service/' in row


def test_service_dependencies():
    apps = {p.parent.name.removesuffix('-service'): p for p in (ROOT / 'services').glob('*-service/app')}
    assert apps.keys() == PEERS.keys()
    errors = [
        f'{path.relative_to(ROOT)}:{error}'
        for service, app in apps.items() for path in sorted(app.rglob('*.py'))
        for error in source_errors(service, ast.parse(path.read_bytes(), filename=str(path)))
    ]
    assert not errors, '\n'.join(errors)


def test_profile_purges_every_other_persistent_service():
    path = ROOT / 'services/profile-service/app/clients/account_purge.py'
    [table] = [node.value for node in ast.parse(path.read_bytes()).body if isinstance(node, ast.Assign)
               and any(isinstance(target, ast.Name) and target.id == 'SERVICES' for target in node.targets)]
    expected = {(service, prefix) for service, prefix in PREFIX.items() if service not in {'profile', 'dashboard'}}
    assert sorted(ast.literal_eval(table)) == sorted(expected)


def test_gateway_matches_public_contracts():
    public = {}
    for service in PREFIX:
        public[service] = {
            path for contract in (ROOT / 'contracts/api').glob(f'{service}*.yaml')
            for path in json.loads(contract.read_bytes())['paths'] if path.startswith('/api/')
        }
        assert public[service]
    assert not list(gateway_errors(GATEWAY, public))


@pytest.mark.parametrize('code', [
    "client.get('/api/v1/career/goals/current')",
    "upstream.read('jobs', path, token)",
    "upstream.read('jobs', path, token=token)",
    "upstream.read(service='jobs', path=path, token=token)",
    "client.post(f'{base}/internal/v1/notifications')",
    "settings = os.getenv('JOBS_SERVICE_URL')",
    "url = 'http://jobs-service:8000'",
    "client['elo_ingestion']",
    "client.elo_profile.accounts.find()",
    "url = 'mongodb://mongodb:27017/elo_jobs'",
    "uri = os.environ['MONGODB_URI']",
    "token = os.environ['NOTIFICATION_INTERNAL_TOKEN']",
])
def test_dashboard_cannot_contact_unrelated_services_or_databases(code):
    assert list(source_errors('dashboard', ast.parse(code)))


def test_source_checks_distinguish_local_dependencies_from_third_party_urls():
    tree = ast.parse("client.get('https://example.org/api/v1/models')\nclient.get('/api/v1/roadmaps/workspace')")
    assert not list(source_errors('dashboard', tree))


@pytest.mark.parametrize('path', [
    '/internal/v1/jobs/account', '/internal/v1/jobs/admin/records',
    '/internal/v1/career/admin/presence', '/internal/v1/notifications/account',
])
def test_profile_has_narrow_private_access(path):
    assert not list(source_errors('profile', ast.parse(f'client.request({path!r})')))
    assert list(source_errors('dashboard', ast.parse(f'client.request({path!r})')))
    assert list(source_errors('profile', ast.parse(f'client.request("{path}/other")')))


@pytest.mark.parametrize('selector', [
    '= /api/v1/jobs/search', '^~ /api/v1/jobs/', '~ ^/api/v1/jobs/search$',
])
def test_catch_all_does_not_mask_a_blocked_endpoint(selector):
    blocked = GATEWAY.replace('location / {', f'location {selector} {{ return 404; }} location / {{')
    assert list(gateway_errors(blocked, {'jobs': ['/api/v1/jobs/search']}))


@pytest.mark.parametrize('before,after', [
    ('location /internal/ { return 404; }', ''),
    ('location / {', 'location = /internal/v1/jobs/account { proxy_pass http://jobs-service:8000; } location / {'),
    ('http://jobs-service:8000;', 'http://jobs-service:8000/internal/v1/jobs/account;'),
    ('http://dashboard-service:8000;', 'http://cv-service:8000;'),
    ('http://jobs-service:8000;', 'http://frontend:3000;'),
    ('location /api/v1/notifications {', 'location /api/v1/notifications/ {'),
    ('client_max_body_size 3m;', 'client_max_body_size 0;'),
])
def test_gateway_rejects_exposure_misrouting_and_oversized_uploads(before, after):
    assert list(gateway_errors(GATEWAY.replace(before, after), {'notification': ['/api/v1/notifications']}))
