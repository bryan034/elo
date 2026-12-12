"""Validate the closed-pilot Compose inputs and merged model without printing values."""
import argparse
import ipaddress
import json
import os
from pathlib import Path
import re
import ssl
import subprocess
import sys
from urllib.parse import urlsplit

DOCKER = Path(__file__).resolve().parents[1] / 'docker'
FILES = (DOCKER / 'compose.yaml', DOCKER / 'compose.production.yaml')
OWNERS = ('profile', 'cv', 'career', 'assessment', 'roadmap', 'jobs', 'socials')
APIS = {f'{owner}-service' for owner in (*OWNERS, 'dashboard')}
JOBS = {f'mongodb-{name}-init' for name in ('career', 'planning', 'jobs', 'socials')}
RUNNING = APIS | {'gateway', 'frontend', 'mongodb'}
DB_KEYS = ['MONGO_ROOT_PASSWORD', *(f'{name.upper()}_DB_PASSWORD' for name in OWNERS)]
MODEL_SERVICES = ('career', 'cv', 'assessment', 'roadmap')
DISABLED = {
    'GOOGLE_CLIENT_ID', 'NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'ELO_SYNTHETIC_TEST_FIXTURES',
    'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PREMIUM_PRICE_ID',
    'STRIPE_WEEK_PRICE_ID', 'STRIPE_APP_ORIGIN', 'OPENROUTER_API_KEY',
    'CAREER_RESEARCH_API_KEY', 'CAREER_DECISIONS_API_KEY', 'CV_DECISIONS_API_KEY',
    'ROADMAP_DECISIONS_API_KEY', 'ROADMAP_CALENDAR_KEY', 'ROADMAP_GOOGLE_CLIENT_SECRET',
    *(f'{name.upper()}_LLM_API_KEY' for name in MODEL_SERVICES),
}
REQUIRED = {'APP_ENV': 'production', 'AUTH_MODE': 'email', 'INVITE_ONLY': 'true'}
OFF = {
    'AI_ENABLED': 'false', 'OPPORTUNITY_ENABLED': 'false', 'CV_DECISIONS_MODE': 'off',
    **{f'{name.upper()}_LLM_ALLOW_HTTP': 'false' for name in MODEL_SERVICES},
}
MAIL_KEYS = ('SMTP_HOST', 'SMTP_FROM', 'SMTP_SECURITY', 'SMTP_PORT', 'SMTP_USERNAME', 'SMTP_PASSWORD')
RENDER_KEYS = {*DB_KEYS, *MAIL_KEYS, 'OTP_HASH_SECRET', 'ALLOWED_TESTER_EMAILS',
               'GATEWAY_PORT', 'SMTP_CA_FILE', 'ELO_RELEASE'}


def email(value):
    local, _, domain = value.rpartition('@')
    return (bool(re.fullmatch(r"[\w!#$%&'*+/=?^`{|}~.-]{1,64}", local)) and not local.startswith('.') and
            not local.endswith('.') and '..' not in local and '.' in domain and hostname(domain))


def hostname(value):
    return len(value) <= 253 and all(len(label) <= 63 and label.strip('-') == label
                                     and label.replace('-', '').isalnum() for label in value.split('.'))


def check_site(values):
    errors = set()
    issuer = values.get('CADDY_TLS', 'internal')
    if issuer not in ('internal', 'acme'):
        errors.add('CADDY_TLS')
    try:
        bind = ipaddress.ip_address(values.get('CADDY_BIND', '127.0.0.1'))
        if issuer == 'internal' and not bind.is_loopback:
            errors.add('CADDY_BIND')
    except ValueError:
        errors.add('CADDY_BIND')
    try:
        site = urlsplit(values.get('ELO_SITE_URL', 'https://localhost'))
        if (site.scheme != 'https' or not hostname(site.hostname or '') or site.username is not None
                or site.path or site.query or site.fragment or site.port == 0):
            errors.add('ELO_SITE_URL')
    except ValueError:
        errors.add('ELO_SITE_URL')
    return errors


def check_inputs(values):
    errors = check_site(values)
    for key, expected in REQUIRED.items():
        if values.get(key) != expected:
            errors.add(key)
    for key, expected in OFF.items():
        if values.get(key, expected) != expected:
            errors.add(key)
    errors.update(key for key in DISABLED if values.get(key))
    if not re.fullmatch(r'[a-f0-9]{40}(?:[a-f0-9]{24})?', values.get('ELO_RELEASE', '')):
        errors.add('ELO_RELEASE')
    seen = {}
    for key in DB_KEYS:
        secret = values.get(key, '')
        if not re.fullmatch(r'[A-Za-z0-9._~-]{24,}', secret):
            errors.add(key)
        elif secret in seen:
            errors.update((key, seen[secret]))
        seen[secret] = key
    return errors


def check_profile(service):
    env = service['environment']
    errors = {key for key in MAIL_KEYS if not env.get(key, '').strip()}
    errors.update(key for key, value in REQUIRED.items() if env.get(key) != value)
    if len(env.get('OTP_HASH_SECRET', '').strip()) < 32:
        errors.add('OTP_HASH_SECRET')
    if not all(email(value.strip()) for value in env.get('ALLOWED_TESTER_EMAILS', '').split(',')):
        errors.add('ALLOWED_TESTER_EMAILS')
    host = env.get('SMTP_HOST', '')
    if not hostname(host) or host.lower() == 'localhost' or host.startswith('127.') or host == '0.0.0.0':
        errors.add('SMTP_HOST')
    if not email(env.get('SMTP_FROM', '')):
        errors.add('SMTP_FROM')
    if env.get('SMTP_SECURITY') not in ('ssl', 'starttls'):
        errors.add('SMTP_SECURITY')
    port = env.get('SMTP_PORT', '')
    if not re.fullmatch('[0-9]{1,5}', port) or not 1 <= int(port) <= 65535:
        errors.add('SMTP_PORT')
    mounts = service.get('volumes', [])
    if (len(mounts) != 1 or mounts[0].get('type') != 'bind' or not mounts[0].get('read_only')
            or mounts[0].get('target') != env.get('SSL_CERT_FILE')):
        errors.add('SMTP_CA_FILE')
    else:
        try:
            ssl.create_default_context(cafile=mounts[0]['source'])
        except (OSError, ValueError):
            errors.add('SMTP_CA_FILE')
    return errors


def check_model(model, project, release):
    errors = set()
    services = model['services']
    if set(services) != RUNNING | JOBS or model['name'] != project:
        return {'COMPOSE_FILE'}
    for group in ('networks', 'volumes'):
        if any(item.get('external') or not item['name'].startswith(project + '_') for item in model[group].values()):
            errors.add(group)
    if not all(model['networks'][name].get('internal') for name in ('backend', 'database')):
        errors.add('networks')
    if services['gateway'].get('entrypoint') != ['/bin/sh', '/etc/elo/start.sh']:
        errors.add('gateway entrypoint')
    for name in MODEL_SERVICES:
        if set(services[f'{name}-service']['networks']) != {'backend', 'database'}:
            errors.add('networks')
    for name, service in services.items():
        env = service.get('environment', {})
        errors.update(key for key in DISABLED if env.get(key))
        errors.update(key for key, value in OFF.items() if env.get(key, value) != value)
        if name in APIS and env.get('APP_ENV') != 'production':
            errors.add('APP_ENV')
        if name in APIS | {'frontend'}:
            if service['image'] != f'{project}-{name}:{release}':
                errors.add('ELO_RELEASE')
            if (service.get('command') or service.get('entrypoint') or env.get('WATCHPACK_POLLING')
                    or (name != 'profile-service' and service.get('volumes'))):
                errors.add('development override')
        if name in RUNNING:
            probe = service.get('healthcheck', {})
            if service.get('restart') != 'unless-stopped' or not probe.get('test') or probe.get('disable'):
                errors.add('readiness or restart policy')
        elif service.get('restart') != 'no':
            errors.add('init restart policy')
        logging = service.get('logging', {})
        if logging.get('driver') != 'local' or not {'max-size', 'max-file'} <= logging.get('options', {}).keys():
            errors.add('log rotation')
        if name != 'gateway' and service.get('ports'):
            errors.add('published ports')
    ports = services['gateway'].get('ports', [])
    if (len(ports) != 1 or ports[0].get('host_ip') != '127.0.0.1' or ports[0]['target'] != 80
            or not re.fullmatch('[0-9]{1,5}', ports[0].get('published', ''))
            or not 1 <= int(ports[0]['published']) <= 65535):
        errors.add('GATEWAY_PORT')
    frontend = services['frontend']
    if frontend['build'].get('target') != 'production' or frontend['environment'].get('NODE_ENV') != 'production':
        errors.add('frontend build')
    if frontend['build']['args'].get('NEXT_PUBLIC_GOOGLE_CLIENT_ID'):
        errors.add('GOOGLE_CLIENT_ID')
    return errors | check_profile(services['profile-service'])


def validate(args):
    if os.getenv('COMPOSE_FILE') or os.getenv('COMPOSE_PROFILES') or (
            args.file and tuple(path.resolve() for path in args.file) != FILES):
        return {'COMPOSE_FILE', 'COMPOSE_PROFILES'}
    if not re.fullmatch(r'[a-z0-9][a-z0-9_-]*', args.project_name) or args.project_name == 'elo-profile':
        return {'COMPOSE_PROJECT_NAME'}
    command = ['docker', 'compose', '--env-file', args.env_file, '-p', args.project_name,
               '-f', str(FILES[0]), '-f', str(FILES[1]), 'config']
    rendered = subprocess.run([*command, '--format', 'json'], capture_output=True, text=True, timeout=60)
    if rendered.returncode:
        return {key for key in RENDER_KEYS if key in rendered.stderr} or {'Compose configuration'}
    inputs = subprocess.run([*command, '--environment'], capture_output=True, text=True, timeout=60, check=True)
    values = dict(line.split('=', 1) for line in inputs.stdout.splitlines() if '=' in line)
    return check_inputs(values) | check_model(json.loads(rendered.stdout), args.project_name, values.get('ELO_RELEASE'))


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('--env-file', default='/dev/null')
    parser.add_argument('-p', '--project-name', required=True)
    parser.add_argument('-f', '--file', action='append', type=Path)
    try:
        args, unknown = parser.parse_known_args()
        if unknown:
            parser.error('Only project, env file and Compose file flags are supported.')
        errors = validate(args)
    except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.SubprocessError):
        errors = {'Compose configuration'}
    if errors:
        print('Rejected settings: ' + ', '.join(sorted(errors)), file=sys.stderr)
        return 1
    print('Closed-pilot configuration validated.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
