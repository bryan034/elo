"""Validate a production Compose model from stdin without printing configuration."""
import argparse
import base64
import json
import re
import sys
from urllib.parse import urlsplit


def check(model, *, allow_missing_umami=False):
    services = model['services']
    if model['name'] != 'elo-production':
        yield 'Use the isolated elo-production Compose project.'
    for name, service in services.items():
        env = service.get('environment', {})
        ports = service.get('ports', [])
        if name == 'umami':
            ports = [port for port in ports if port.get('host_ip') != '127.0.0.1']
        if name != 'edge' and ports:
            yield f'Remove public ports from {name}.'
        if name.endswith('-service') and env.get('APP_ENV') != 'production':
            yield f'Use production mode in {name}.'
        if {'ELO_EVENT_DISCOVERY', 'ELO_EVENT_HOSTING', 'ELO_JOB_APPLICATIONS'} & env.keys():
            yield f'Remove development event and application switches from {name}.'
        if env.get('ELO_SYNTHETIC_TEST_FIXTURES') or '--reload' in (service.get('command') or []):
            yield f'Remove the test or development override from {name}.'

    domain = services['edge']['environment']['ELO_DOMAIN']
    if (not re.fullmatch(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}', domain)
            or domain.endswith(('.test', '.example', '.localhost', '.invalid'))):
        yield 'Set ELO_DOMAIN to a public DNS name without a scheme, port or path.'
    profile = services['profile-service']['environment']
    if 'admin-portal' in services:
        portal = services['admin-portal']['environment']
        token = portal.get('ADMIN_INTERNAL_TOKEN', '')
        if len(token) < 32 or token != profile.get('ADMIN_INTERNAL_TOKEN') or token == profile['OTP_HASH_SECRET']:
            yield 'Generate a dedicated reporting token shared by Profile and the admin portal.'
        owner = portal.get('ADMIN_OWNER_EMAIL', '').strip()
        if (domain != 'elocareers.com' or not re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+', owner)):
            yield 'Workspace admin requires elocareers.com and a valid owner address.'
        records = profile.get('ADMIN_RECORDS_TOKEN', '')
        if records and (len(records) < 32 or records in (token, profile['OTP_HASH_SECRET'])):
            yield 'Generate an independent private record reporting token.'
        missing = []
        if not portal.get('UMAMI_WEBSITE_ID', '').strip():
            missing.append('UMAMI_WEBSITE_ID')
        credentials = portal.get('UMAMI_REPORT_USER', '').strip() and portal.get('UMAMI_REPORT_PASSWORD')
        if not (portal.get('UMAMI_REPORT_API_KEY', '').strip() or credentials):
            missing.append('UMAMI_REPORT_API_KEY or both UMAMI_REPORT_USER and UMAMI_REPORT_PASSWORD')
        if missing:
            if allow_missing_umami:
                print('::warning::Admin Umami reports unavailable. Set ' + ' and '.join(missing) + '.', file=sys.stderr)
            else:
                yield 'Configure read-only Umami reporting for the admin portal.'
    if profile['AUTH_MODE'] not in ('email', 'google'):
        yield 'Choose email or google for AUTH_MODE.'
    if len(profile['OTP_HASH_SECRET']) < 32:
        yield 'Generate a dedicated OTP_HASH_SECRET.'
    smtp_security = profile['SMTP_SECURITY'].strip().casefold()
    smtp_host = profile['SMTP_HOST'].strip()
    smtp_from = profile['SMTP_FROM'].strip()
    smtp_port = str(profile.get('SMTP_PORT', '587')).strip()
    smtp_user = profile['SMTP_USERNAME'].strip()
    smtp_pass = profile['SMTP_PASSWORD'].strip()
    if (smtp_security not in ('starttls', 'ssl') or smtp_from.endswith('.test')
            or not smtp_host or smtp_host in ('localhost', '127.0.0.1')
            or not smtp_user or not smtp_pass):
        yield 'Use an external encrypted SMTP service and a verified sender.'
    if (smtp_security == 'starttls' and smtp_port == '465') or (smtp_security == 'ssl' and smtp_port == '587'):
        yield 'Match SMTP_PORT to the selected SMTP_SECURITY mode.'

    roadmap = services['roadmap-service']['environment']
    client_id = profile['GOOGLE_CLIENT_ID']
    if client_id or profile['AUTH_MODE'] == 'google' or roadmap['ROADMAP_GOOGLE_CLIENT_SECRET']:
        if not re.fullmatch(r'[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com', client_id):
            yield 'Set the Google web client ID.'
    linkedin = [profile.get(key) for key in ('LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET', 'LINKEDIN_REDIRECT_URI')]
    if any(linkedin) and (not all(linkedin) or profile.get('LINKEDIN_REDIRECT_URI') != f'https://{domain}/linkedin-oauth.html'):
        yield 'Set both LinkedIn credentials and the matching HTTPS callback, or leave all LinkedIn settings blank.'
    frontend = services['frontend']
    build = frontend['build']
    args = build.get('args', {})
    if build.get('target') != 'production' or args.get('NEXT_PUBLIC_ELO_PRODUCTION') != '1':
        yield 'Use the production frontend build with development tools excluded.'
    calendar_flag = 'NEXT_PUBLIC_GOOGLE_CALENDAR_COMING_SOON'
    public_args = {'NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'NEXT_PUBLIC_ELO_PRODUCTION', 'NEXT_PUBLIC_UMAMI_WEBSITE_ID',
                   calendar_flag}
    if (set(args) - public_args
            or args.get(calendar_flag, 'true') != 'true'
            or frontend.get('environment') or frontend.get('env_file') or frontend.get('secrets')
            or build.get('secrets')):
        yield 'Remove unexpected frontend build arguments, environment settings or secrets.'
    if args.get('NEXT_PUBLIC_GOOGLE_CLIENT_ID') != client_id:
        yield 'Match the Google client ID in Profile and the frontend build.'
    key = roadmap['ROADMAP_CALENDAR_KEY']
    if key or roadmap['ROADMAP_GOOGLE_CLIENT_SECRET']:
        try:
            valid = len(base64.b64decode(key, altchars=b'-_', validate=True)) == 32
        except ValueError:
            valid = False
        if not valid:
            yield 'Provide a dedicated Fernet key for calendar connections.'

    stripe = profile['STRIPE_SECRET_KEY']
    if profile['STRIPE_PAYMENTS_ENABLED'] not in {'true', 'false'}:
        yield 'Set STRIPE_PAYMENTS_ENABLED to true or false, or leave it blank.'
    if any(value for name, value in profile.items()
           if name.startswith('STRIPE_') and name != 'STRIPE_PAYMENTS_ENABLED'):
        if not stripe.startswith(('sk_live_', 'rk_live_')):
            yield 'Use a live Stripe secret key or leave all Stripe settings blank.'
        if not (profile['STRIPE_WEBHOOK_SECRET'].startswith('whsec_')
                and profile['STRIPE_PREMIUM_PRICE_ID'].startswith('price_')
                and profile['STRIPE_APP_ORIGIN'] == 'https://' + domain):
            yield 'Set the live webhook secret, recurring Price ID and matching HTTPS origin.'
        week = profile['STRIPE_WEEK_PRICE_ID']
        if week and (not week.startswith('price_') or week == profile['STRIPE_PREMIUM_PRICE_ID']):
            yield 'Use a distinct one-time Stripe Price ID for roadmap weeks.'

    passwords = [services['mongodb']['environment']['MONGO_INITDB_ROOT_PASSWORD']]
    for service in services.values():
        uri = service.get('environment', {}).get('MONGODB_URI')
        if uri:
            passwords.append(urlsplit(uri).password or '')
    if len(set(passwords)) != len(passwords) or any(len(p) < 24 for p in passwords):
        yield 'Generate a separate strong URI-safe password for each MongoDB user.'


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--allow-missing-umami', action='store_true')
    args = parser.parse_args()
    try:
        errors = list(check(json.load(sys.stdin), allow_missing_umami=args.allow_missing_umami))
    except (ValueError, KeyError, TypeError, AttributeError):
        sys.exit('Invalid Compose model. Check the selected files and required variables.')
    if errors:
        sys.exit('\n'.join(errors))
    print('Production configuration checks passed. Verify provider access separately.')
