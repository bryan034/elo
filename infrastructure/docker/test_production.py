import json
import os
import subprocess
import unittest
from pathlib import Path

from check_production import check

DOCKER = Path(__file__).resolve().parent


def render(override, **settings):
    env = {name: os.environ[name] for name in ('HOME', 'PATH', 'SYSTEMROOT', 'USERPROFILE') if name in os.environ}
    for user in ('MONGO_ROOT', 'PROFILE_DB', 'CAREER_DB', 'CV_DB', 'ASSESSMENT_DB', 'ROADMAP_DB', 'JOBS_DB', 'SOCIALS_DB', 'NOTIFICATION_DB'):
        env[user + '_PASSWORD'] = 'synthetic-password-only-' + user
    env.update(UMAMI_DB_PASSWORD='synthetic-umami-db', UMAMI_APP_SECRET='synthetic-umami-app')
    env.update(ELO_DOMAIN='app.example.org', OTP_HASH_SECRET='0' * 64, SMTP_USERNAME='synthetic',
               SMTP_PASSWORD='synthetic', SMTP_FROM='sender@example.org', AUTH_MODE='google',
               GOOGLE_CLIENT_ID='synthetic.apps.googleusercontent.com')
    result = subprocess.run(
        ['docker', 'compose', '--env-file', '.env.example', '-f', 'compose.yaml', '-f', f'compose.{override}.yaml',
         'config', '--format', 'json'], cwd=DOCKER, env={**env, **settings}, capture_output=True, check=True)
    return json.loads(result.stdout)


class ProductionTest(unittest.TestCase):
    def test_events_and_application_pilots_are_development_only(self):
        switches = {
            'ELO_EVENT_DISCOVERY': ('socials-service',),
            'ELO_EVENT_HOSTING': ('socials-service', 'notification-service'),
            'ELO_JOB_APPLICATIONS': ('jobs-service',),
        }
        development = render('dev')['services']
        self.assertEqual(development['frontend']['environment']['NEXT_PUBLIC_ELO_APP_ENV'], 'development')
        for flag, owners in switches.items():
            self.assertEqual(development['frontend']['environment']['NEXT_PUBLIC_' + flag], 'true')
            for owner in owners:
                self.assertEqual(development[owner]['environment']['APP_ENV'], 'development')
            self.assertEqual({name: service['environment'][flag] for name, service in development.items()
                              if flag in service.get('environment', {})}, dict.fromkeys(owners, 'true'))
        for disabled in switches:
            services = render('dev', **{disabled: 'false'})['services']
            for flag, owners in switches.items():
                expected = 'false' if flag == disabled else 'true'
                self.assertEqual(services['frontend']['environment']['NEXT_PUBLIC_' + flag], expected)
                for owner in owners:
                    self.assertEqual(services[owner]['environment'][flag], expected)

        production = render('production', **dict.fromkeys(switches, 'true'))
        self.assertEqual(list(check(production)), [])
        for flag, owners in switches.items():
            self.assertNotIn(flag, json.dumps(production))
            for owner in owners:
                environment = production['services'][owner]['environment']
                environment[flag] = 'true'
                self.assertTrue(list(check(production)))
                del environment[flag]

    def test_deploy_reloads_edge_without_rebinding_public_ports(self):
        result = subprocess.run(
            ['bash', '-c', """
                docker() {
                    case "$*" in
                        *" ps "*) return 0 ;;
                    esac
                    echo "$*"
                    case "$*" in
                        *"edge caddy reload"*) cat ;;
                    esac
                }
                python3() { cat >/dev/null; }
                source ./deploy.sh
            """], cwd=DOCKER, capture_output=True, text=True, check=True)
        restarts = [line.split(' restart ')[1] for line in result.stdout.splitlines() if ' restart ' in line]
        self.assertEqual(restarts, ['gateway'])
        self.assertNotIn('--profile admin', result.stdout)
        self.assertIn('exec -T edge caddy reload --config - --adapter caddyfile', result.stdout)
        self.assertIn((DOCKER.parent / 'gateway/Caddyfile').read_text(), result.stdout)

    def test_build_and_up_include_an_already_running_admin_portal(self):
        for script in ('source ./deploy.sh', 'source ./dev-shell.sh && dc up -d --build'):
            with self.subTest(script=script):
                result = subprocess.run(
                    ['bash', '-c', """
                        docker() {
                            case "$*" in
                                *" --profile admin ps --status running -q admin-portal") echo portal-id ;;
                                *" config "*|*" build"|*" up "*) echo "$*" >&2 ;;
                            esac
                        }
                        python3() { cat >/dev/null; }
                    """ + script], cwd=DOCKER, capture_output=True, text=True, check=True)
                commands = result.stderr.splitlines()
                self.assertTrue(any(' up ' in command for command in commands))
                self.assertTrue(all('--profile admin' in command for command in commands), commands)

    def test_isolated_stack_with_only_http_and_https_exposed(self):
        model = render('production')
        self.assertEqual(list(check(model)), [])
        services = model['services']
        self.assertEqual({n for n, s in services.items() if s.get('ports')}, {'edge', 'umami'})
        self.assertEqual([port['host_ip'] for port in services['umami']['ports']], ['127.0.0.1'])
        self.assertEqual({port['published'] for port in services['edge']['ports']}, {'80', '443'})
        self.assertEqual(set(services['edge']['networks']), {'ingress'})
        self.assertEqual(set(services['gateway']['networks']), {'ingress', 'web', 'backend'})
        self.assertTrue(model['networks']['database']['internal'])
        self.assertEqual(services['frontend']['build']['target'], 'production')
        self.assertEqual(services['frontend']['build']['args']['NEXT_PUBLIC_GOOGLE_CALENDAR_COMING_SOON'], 'true')
        self.assertEqual(services['roadmap-service']['environment']['ROADMAP_GOOGLE_REDIRECT_URI'],
                         'https://app.example.org/calendar-oauth.html')
        for name, service in services.items():
            if name.endswith('-init'):
                self.assertEqual(service['image'], services['mongodb']['image'])
                self.assertEqual(service['restart'], 'no')
            else:
                self.assertEqual(service['restart'], 'unless-stopped')
        dev = render('dev')
        self.assertNotEqual(dev['volumes']['profile_data']['name'], model['volumes']['profile_data']['name'])
        self.assertEqual(dev['services']['gateway']['ports'][0]['host_ip'], '127.0.0.1')
        self.assertEqual(dev['services']['frontend']['build']['target'], 'development')
        self.assertNotIn('edge', dev['services'])

    def test_development_admin_uses_the_workspace_gateway(self):
        self.assertNotIn('admin-portal', render('dev')['services'])
        services = render('dev', COMPOSE_PROFILES='admin', GATEWAY_PORT='8181',
                          ADMIN_OWNER_EMAIL='owner@example.test', PORTAL_DB_PASSWORD='synthetic',
                          ADMIN_INTERNAL_TOKEN='a' * 64)['services']
        portal = services['admin-portal']
        self.assertNotIn('ports', portal)
        self.assertEqual(portal['environment']['APP_ENV'], 'development')
        self.assertEqual(portal['environment']['GATEWAY_PORT'], '8181')
        self.assertEqual(portal['environment']['ADMIN_INTERNAL_TOKEN'],
                         services['profile-service']['environment']['ADMIN_INTERNAL_TOKEN'])
        self.assertIn('mongodb-portal-init', portal['depends_on'])
        self.assertIn('/etc/nginx/dev/admin.map', [v['target'] for v in services['gateway']['volumes']])

    def test_admin_portal_requires_private_ports_and_reporting_access(self):
        self.assertNotIn('admin-portal', render('production')['services'])
        model = render('production', COMPOSE_PROFILES='admin', ELO_DOMAIN='elocareers.com',
                       ADMIN_OWNER_EMAIL='owner@example.test', ADMIN_INTERNAL_TOKEN='a' * 64,
                       PORTAL_DB_PASSWORD='synthetic-password-only-PORTAL_DB', UMAMI_WEBSITE_ID='synthetic',
                       UMAMI_REPORT_USER='readonly', UMAMI_REPORT_PASSWORD='fixture')
        self.assertEqual(list(check(model)), [])
        services = model['services']
        self.assertEqual({n for n, s in services.items() if 'ADMIN_INTERNAL_TOKEN' in s.get('environment', {})},
                         {'admin-portal', 'profile-service'})
        self.assertEqual({n for n, s in services.items() if 'WAITLIST_SERVICE_ACCOUNT_JSON' in s.get('environment', {})},
                         {'profile-service'})
        self.assertEqual({n for n, s in services.items() if 'ADMIN_RECORDS_TOKEN' in s.get('environment', {})},
                         {f'{s}-service' for s in ('cv', 'profile', 'career', 'assessment', 'roadmap', 'jobs')})
        self.assertNotIn('ports', services['admin-portal'])
        self.assertEqual({n for n, s in services.items() if s.get('ports')}, {'edge', 'umami'})
        services['admin-portal']['ports'] = [{'host_ip': '127.0.0.1'}]
        self.assertTrue(list(check(model)))
        del services['admin-portal']['ports']
        services['admin-portal']['environment']['ADMIN_OWNER_EMAIL'] = ''
        self.assertTrue(list(check(model)))

    def test_umami_reporting_key_stays_in_the_portal_and_can_replace_a_password(self):
        for mode in ('production', 'dev'):
            model = render(mode, COMPOSE_PROFILES='admin', ELO_DOMAIN='elocareers.com',
                           ADMIN_OWNER_EMAIL='owner@example.test', ADMIN_INTERNAL_TOKEN='a' * 64,
                           PORTAL_DB_PASSWORD='synthetic-password-only-PORTAL_DB',
                           UMAMI_WEBSITE_ID='4338880d-ab38-4e9d-b262-1404b2af8eec', UMAMI_REPORT_API_KEY='private-fixture')
            services = model['services']
            self.assertEqual({name for name, service in services.items() if 'private-fixture' in json.dumps(service)},
                             {'admin-portal'})
            if mode == 'production':
                self.assertEqual(list(check(model)), [])
                services['admin-portal']['environment']['UMAMI_REPORT_API_KEY'] = ''
                self.assertIn('Configure read-only Umami reporting for the admin portal.', list(check(model)))

    def test_running_portal_upgrade_warns_only_for_missing_umami_settings(self):
        model = render('production', COMPOSE_PROFILES='admin', ELO_DOMAIN='elocareers.com',
                       ADMIN_OWNER_EMAIL='owner@example.test', ADMIN_INTERNAL_TOKEN='a' * 64,
                       PORTAL_DB_PASSWORD='synthetic-password-only-PORTAL_DB')

        def deploy():
            return subprocess.run(['bash', '-c', """
                docker() {
                    case "$*" in
                        *" ps "*) echo portal-id ;;
                        *" config --format json"*) cat ;;
                        *" build") echo building ;;
                    esac
                }
                source ./deploy.sh
            """], cwd=DOCKER, input=json.dumps(model), capture_output=True, text=True)

        self.assertIn('Configure read-only Umami reporting for the admin portal.', list(check(model)))
        result = deploy()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('building', result.stdout)
        self.assertIn('::warning::', result.stderr)
        self.assertIn('UMAMI_WEBSITE_ID', result.stderr)
        self.assertIn('UMAMI_REPORT_API_KEY', result.stderr)
        self.assertNotIn('a' * 64, result.stderr)

        portal = model['services']['admin-portal']['environment']
        portal['UMAMI_WEBSITE_ID'] = '4338880d-ab38-4e9d-b262-1404b2af8eec'
        portal['ADMIN_INTERNAL_TOKEN'] = 'b' * 64
        result = deploy()
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn('building', result.stdout)
        self.assertNotIn('UMAMI_WEBSITE_ID', result.stderr)
        self.assertIn('UMAMI_REPORT_API_KEY', result.stderr)
        self.assertIn('dedicated reporting token', result.stderr)

    def test_linkedin_settings_are_profile_only_and_match_the_public_callback(self):
        model = render('production', LINKEDIN_CLIENT_ID='synthetic-id', LINKEDIN_CLIENT_SECRET='synthetic-secret',
                       LINKEDIN_REDIRECT_URI='https://app.example.org/linkedin-oauth.html')
        self.assertEqual(list(check(model)), [])
        for name, service in model['services'].items():
            if name != 'profile-service':
                self.assertNotIn('LINKEDIN_', json.dumps(service))
        model['services']['profile-service']['environment']['LINKEDIN_REDIRECT_URI'] = 'https://other.example.org/linkedin-oauth.html'
        self.assertTrue(list(check(model)))
        self.assertTrue(list(check(render('production', LINKEDIN_CLIENT_ID='synthetic-id'))))
        self.assertEqual(render('dev')['services']['frontend']['environment']['NEXT_PUBLIC_GOOGLE_CLIENT_ID'],
                         'synthetic.apps.googleusercontent.com')

    def test_only_socials_receives_the_reviewer_allowlist(self):
        key = 'SOCIALS_REVIEWER_EMAILS'
        self.assertEqual(render('dev')['services']['socials-service']['environment'][key], '')
        emails = 'first@example.test,second@example.test'
        services = render('production', **{key: emails})['services']
        self.assertEqual({name: service['environment'][key] for name, service in services.items()
                          if key in service.get('environment', {})}, {'socials-service': emails})

    def test_only_notification_emitters_receive_the_notification_token(self):
        key = 'NOTIFICATION_INTERNAL_TOKEN'
        services = render('production', **{key: 'synthetic-notification-token'})['services']
        self.assertEqual({name for name, service in services.items() if key in service.get('environment', {})},
                         {'notification-service', 'roadmap-service', 'socials-service'})
        for name in ('roadmap-service', 'socials-service'):
            self.assertEqual(services[name]['environment']['NOTIFICATION_SERVICE_URL'], 'http://notification-service:8000')

    def test_rejects_unsafe_or_incomplete_settings_without_echoing_values(self):
        for key, value in [('ELO_DOMAIN', 'http://localhost'), ('GOOGLE_CLIENT_ID', ''),
                           ('AUTH_MODE', 'local_test'), ('SMTP_SECURITY', 'plain'), ('SMTP_PORT', '465'),
                           ('SMTP_USERNAME', '   '), ('SMTP_PASSWORD', '   '), ('OTP_HASH_SECRET', 'weak'),
                           ('STRIPE_SECRET_KEY', 'sk_test_synthetic'), ('STRIPE_WEEK_PRICE_ID', 'price_orphan'),
                           ('PROFILE_DB_PASSWORD', 'synthetic-password-only-CV_DB'),
                           ('ROADMAP_GOOGLE_CLIENT_SECRET', 'synthetic-secret'),
                           ('STRIPE_PAYMENTS_ENABLED', 'sometimes')]:
            with self.subTest(key=key):
                errors = list(check(render('production', **{key: value})))
                self.assertTrue(errors)
                if value.strip():
                    self.assertNotIn(value, ' '.join(errors))
        self.assertEqual(list(check(render('production', SMTP_SECURITY='ssl', SMTP_PORT='465'))), [])
        self.assertTrue(list(check(render('production', SMTP_SECURITY='ssl', SMTP_PORT='587'))))

    def test_rejects_unexpected_frontend_inputs_without_printing_them(self):
        errors = list(check(render('production', AUTH_MODE='email', GOOGLE_CLIENT_ID='private-synthetic')))
        self.assertTrue(errors)
        self.assertNotIn('private-synthetic', ' '.join(errors))
        model = render('production')
        del model['services']['frontend']['build']['args']['NEXT_PUBLIC_GOOGLE_CALENDAR_COMING_SOON']
        self.assertEqual(list(check(model)), [])
        for section in ('args', 'environment', 'secrets', 'build_secrets', 'development', 'calendar'):
            with self.subTest(section=section):
                model = render('production')
                frontend = model['services']['frontend']
                if section == 'args':
                    frontend['build']['args']['NEXT_PUBLIC_PRIVATE_KEY'] = 'private-synthetic'
                elif section == 'calendar':
                    frontend['build']['args']['NEXT_PUBLIC_GOOGLE_CALENDAR_COMING_SOON'] = 'private-synthetic'
                elif section == 'development':
                    del frontend['build']['args']['NEXT_PUBLIC_ELO_PRODUCTION']
                elif section == 'build_secrets':
                    frontend['build']['secrets'] = ['private-synthetic']
                else:
                    frontend[section] = {'PRIVATE_KEY': 'private-synthetic'}
                errors = list(check(model))
                self.assertTrue(errors)
                self.assertNotIn('private-synthetic', ' '.join(errors))

    def test_rejects_a_public_analytics_dashboard(self):
        model = render('production')
        model['services']['umami']['ports'][0]['host_ip'] = '0.0.0.0'
        self.assertEqual(list(check(model)), ['Remove public ports from umami.'])

    def test_billing_origin_must_match_the_front_door(self):
        settings = dict(STRIPE_SECRET_KEY='sk_live_synthetic', STRIPE_WEBHOOK_SECRET='whsec_synthetic',
                        STRIPE_PREMIUM_PRICE_ID='price_month', STRIPE_WEEK_PRICE_ID='price_week',
                        STRIPE_APP_ORIGIN='https://app.example.org')
        self.assertEqual(list(check(render('production', **settings))), [])
        settings['STRIPE_APP_ORIGIN'] = 'https://other.example.org'
        self.assertTrue(list(check(render('production', **settings))))


if __name__ == '__main__':
    unittest.main()
