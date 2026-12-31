import ast
import re

PEERS = {
    'profile': {'cv', 'assessment'},
    'cv': {'profile', 'career', 'assessment'},
    'career': {'profile', 'cv', 'assessment', 'roadmap', 'jobs'},
    'assessment': {'profile', 'cv', 'career'},
    'roadmap': {'profile', 'assessment', 'notification'},
    'jobs': {'profile', 'career', 'cv'},
    'socials': {'profile', 'career', 'cv', 'notification'},
    'notification': {'profile'},
    'dashboard': {'profile', 'assessment', 'roadmap'},
    'review': set(),
}
PREFIX = {name: name for name in PEERS if name != 'review'}
PREFIX.update(assessment='assessments', roadmap='roadmaps', notification='notifications')
SERVICE = {prefix: name for name, prefix in PREFIX.items()}
DATABASE = {f'elo_{name}': name for name in PREFIX if name != 'dashboard'}
DATABASE['elo_ingestion'] = 'cv'
PROFILE_PRIVATE = (
    {f'/internal/v1/{prefix}/account' for name, prefix in PREFIX.items() if name not in {'profile', 'dashboard'}}
    | {f'/internal/v1/{prefix}/admin/records' for prefix in ('cv', 'career', 'assessments', 'roadmaps', 'jobs')}
    | {f'/internal/v1/{prefix}/admin/presence' for prefix in ('career', 'cv')}
)


def source_errors(service, tree):
    for node in ast.walk(tree):
        if (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
                and node.func.attr in {'read', 'write'}):
            target = node.args[0] if node.args else next((k.value for k in node.keywords if k.arg == 'service'), None)
            if isinstance(target, ast.Constant) and target.value in PEERS and target.value not in PEERS[service]:
                yield f'{node.lineno}: {service} cannot call {target.value}'
        if isinstance(node, ast.Attribute):
            value = node.attr
        elif isinstance(node, ast.Constant) and isinstance(node.value, str):
            value = node.value
        else:
            continue
        database = value
        if value.startswith(('mongodb://', 'mongodb+srv://')):
            database = value.partition('?')[0].rsplit('/', 1)[-1]
        if database in DATABASE and DATABASE[database] != service:
            yield f'{node.lineno}: {service} cannot access {database}'
        if service in {'dashboard', 'review'} and value in {'MONGODB_DATABASE', 'MONGODB_URI'}:
            yield f'{node.lineno}: {service} has no database'
        if value == 'NOTIFICATION_INTERNAL_TOKEN' and service not in {'roadmap', 'socials', 'notification'}:
            yield f'{node.lineno}: {service} cannot use the notification token'
        if service == 'profile' and value in PROFILE_PRIVATE:
            continue
        targets = set(re.findall(r'(?:^|://)([a-z-]+)-service(?:[:/]|$)', value))
        targets.update(name.lower() for name in re.findall(r'^([A-Z]+)_SERVICE_URL$', value))
        targets.update(SERVICE.get(prefix, prefix) for prefix in re.findall(r'^/(?:api|internal)/v1/([a-z-]+)', value))
        for other in sorted(targets - PEERS[service] - {service}):
            yield f'{node.lineno}: {service} cannot call {other}'


LOCATIONS = re.compile(r'\blocation\s+([^{};]+?)\s*\{((?:[^{}]|\{[^{}]*\})*)\}')
UPLOADS = {'/api/v1/cv/uploads', '/api/v1/career/imports/document', '/api/v1/career/explorations/cv/document'}


def selected_location(path, locations):
    longest, selected, pattern_match = '', None, None
    for location in locations:
        modifier, _, route = location.rpartition(' ')
        if modifier == '=':
            if route == path:
                return location
        elif modifier in {'~', '~*'}:
            if pattern_match is None and re.search(route, path, re.IGNORECASE if modifier == '~*' else 0):
                pattern_match = location
        elif path.startswith(route) and len(route) > len(longest):
            longest, selected = route, location
    if selected and selected.startswith('^~ '):
        return selected
    return pattern_match or selected


def gateway_errors(config, public):
    config = re.sub(r'#[^\n]*', '', config)
    rest, count = re.subn(r'location\s+(?:\^~\s+)?/internal/\s*\{\s*return\s+404;\s*\}', '', config)
    if count != 1 or '/internal/' in rest:
        yield 'Keep /internal/ private with a single 404 rule'
    locations = LOCATIONS.findall(config)
    routes = {}
    uploads = set()
    for location, body in locations:
        prefix = re.match(r'(?:(?:=|\^~|~\*?)\s+)?\^?/api/v1/([a-z-]+)', location)
        for target in re.findall(r'\bproxy_pass\s+([^;]+);', body):
            if (not prefix or prefix[1] == 'admin') and '-service:' not in target:
                continue
            owner = SERVICE.get(prefix[1]) if prefix else None
            if not owner or target != f'http://{owner}-service:8000':
                yield f'{location} must forward the unchanged URI to its owning service'
                continue
            if re.search(r'\b(return|rewrite)\s', re.sub(r'\{[^{}]*\}', '', body)):
                yield f'{location} overrides the public route'
            routes[location] = owner
            if location.startswith('= ') and re.search(r'\bclient_max_body_size\s+3m;', body):
                uploads.add(location[2:])
    for path in sorted(UPLOADS - uploads):
        yield f'{path} requires a 3 MiB upload limit'
    for service, paths in public.items():
        base = f'/api/v1/{PREFIX[service]}'
        for path in paths:
            if path != base and not path.startswith(base + '/'):
                yield f'{path} is outside the {service} prefix'
            location = selected_location(path, (name for name, _ in locations))
            if routes.get(location) != service:
                yield f'{path} has no gateway route'
