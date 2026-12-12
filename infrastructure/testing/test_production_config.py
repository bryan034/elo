"""Render the production model in isolation with OpenSSL and the Compose CLI."""
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]


class ProductionConfig(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.scratch = tempfile.TemporaryDirectory(prefix='elo-production-check-')
        cls.addClassCleanup(cls.scratch.cleanup)
        cls.root = Path(cls.scratch.name)
        for file in ('deployment/validate.py', 'docker/compose.yaml', 'docker/compose.production.yaml',
                     'docker/career-browser-seccomp.json'):
            path = cls.root / file
            path.parent.mkdir(exist_ok=True)
            shutil.copyfile(ROOT / file, path)
        ca = cls.root / 'ca.pem'
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                        '-subj', '/CN=Elo test CA', '-addext', 'basicConstraints=critical,CA:TRUE',
                        '-keyout', '-', '-out', str(ca)], cwd=cls.root,
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=30)
        empty = Path('/dev/null') if os.name == 'posix' else cls.root / 'empty'
        if os.name != 'posix':
            empty.touch()
        cls.command = [sys.executable, '-I', 'deployment/validate.py', '--env-file', str(empty),
                       '-p', 'elo-rehearsal', '-f', 'docker/compose.yaml', '-f', 'docker/compose.production.yaml']
        cls.env = {key: os.environ[key] for key in ('PATH', 'SystemRoot', 'LOCALAPPDATA', 'USERPROFILE', 'TMP', 'TEMP')
                   if key in os.environ}
        cls.env.update(HOME=str(cls.root), ELO_RELEASE='a' * 40, APP_ENV='production', AUTH_MODE='email',
                       INVITE_ONLY='true', ALLOWED_TESTER_EMAILS='one@example.test, two@example.test',
                       OTP_HASH_SECRET=secrets.token_hex(32), SMTP_HOST='mailpit', SMTP_USERNAME='smtp-user',
                       SMTP_PASSWORD=secrets.token_hex(24), SMTP_FROM='from@example.test', SMTP_CA_FILE=str(ca),
                       AI_ENABLED='false', OPPORTUNITY_ENABLED='false', MONGO_ROOT_PASSWORD=secrets.token_hex(24))
        for name in ('PROFILE', 'CAREER', 'CV', 'ASSESSMENT', 'ROADMAP', 'JOBS', 'SOCIALS'):
            cls.env[f'{name}_DB_PASSWORD'] = secrets.token_hex(24)

    def validate(self, *args, **changes):
        env = self.env | changes
        result = subprocess.run([*self.command, *args], cwd=self.root, env=env,
                                text=True, capture_output=True, timeout=90)
        output = result.stdout + result.stderr
        for text in ('private-test-value', '@example.test', self.env['OTP_HASH_SECRET'],
                     self.env['SMTP_PASSWORD'], self.env['MONGO_ROOT_PASSWORD']):
            if text in output:
                self.fail('Validation exposed a sensitive value')
        return result.returncode, output

    def test_closed_pilot(self):
        code, output = self.validate(ROADMAP_GOOGLE_REDIRECT_URI='http://127.0.0.1:8080/calendar-oauth.html')
        self.assertEqual(code, 0, output)

    def test_rejects_a_malformed_ca_bundle(self):
        invalid = self.root / 'invalid.pem'
        invalid.write_text('private-test-value')
        code, output = self.validate(SMTP_CA_FILE=str(invalid))
        self.assertEqual(code, 1)
        self.assertIn('SMTP_CA_FILE', output)

    def test_roadmap_cannot_inherit_calendar_or_decisions_settings(self):
        settings = ('GOOGLE_CLIENT_ID', 'ROADMAP_CALENDAR_KEY', 'ROADMAP_GOOGLE_CLIENT_SECRET',
                    'ROADMAP_GOOGLE_REDIRECT_URI', 'ROADMAP_DECISIONS_API_KEY', 'ROADMAP_DECISIONS_BASE_URL',
                    'ROADMAP_DECISIONS_MODEL', 'ROADMAP_DECISIONS_TIMEOUT_SECONDS')
        result = subprocess.run(['docker', 'compose', *self.command[3:], 'config', '--format', 'json'],
                                cwd=self.root, env=self.env | dict.fromkeys(settings, 'private-test-value'),
                                text=True, capture_output=True, timeout=60, check=True)
        roadmap = json.loads(result.stdout)['services']['roadmap-service']['environment']
        for key in settings:
            self.assertFalse(roadmap.get(key), key)

    def test_invalid_inputs_do_not_reach_launch(self):
        for name, value in (
            ('APP_ENV', 'development'), ('AUTH_MODE', 'local_test'), ('INVITE_ONLY', 'false'),
            ('ALLOWED_TESTER_EMAILS', 'one@example.test,'), ('SMTP_SECURITY', 'plain'),
            ('SMTP_PASSWORD', ''), ('SMTP_CA_FILE', str(self.root / 'untrusted.pem')),
            ('OTP_HASH_SECRET', 'private-test-value'), ('GOOGLE_CLIENT_ID', 'private-test-value'),
            ('STRIPE_WEBHOOK_SECRET', 'private-test-value'), ('CAREER_DECISIONS_API_KEY', 'private-test-value'),
            ('ROADMAP_CALENDAR_KEY', 'private-test-value'), ('ROADMAP_GOOGLE_CLIENT_SECRET', 'private-test-value'),
            ('ROADMAP_DECISIONS_API_KEY', 'private-test-value'),
            ('CV_DECISIONS_MODE', 'enforce'), ('ASSESSMENT_LLM_ALLOW_HTTP', 'true'),
            ('AI_ENABLED', 'true'), ('OPPORTUNITY_ENABLED', 'true'), ('ROADMAP_DB_PASSWORD', ''),
            ('CV_DB_PASSWORD', self.env['PROFILE_DB_PASSWORD']), ('GATEWAY_PORT', '0'),
            ('CADDY_BIND', '0.0.0.0'), ('ELO_SITE_URL', 'http://localhost'), ('ELO_RELEASE', 'latest'),
        ):
            with self.subTest(setting=name):
                code, output = self.validate(**{name: value})
                self.assertEqual(code, 1)
                self.assertIn(name, output)

    def test_refuses_extra_layers_even_if_combined_with_production(self):
        for file in ('compose.dev.yaml', 'compose.test.yaml'):
            with self.subTest(file=file):
                code, output = self.validate('-f', f'docker/{file}')
                self.assertEqual(code, 1)
                self.assertIn('COMPOSE_FILE', output)

    def test_rejects_a_mutated_effective_model(self):
        file = self.root / 'docker/compose.production.yaml'
        original = file.read_text()
        self.addCleanup(file.write_text, original)
        file.write_text(original.replace('target: production', 'target: development')
                        .replace('  frontend:\n', '  frontend:\n    command: ["next", "dev"]\n')
                        .replace('internal: true', 'internal: false'))
        code, output = self.validate()
        self.assertEqual(code, 1)
        self.assertIn('frontend build', output)
        self.assertIn('development override', output)
        self.assertIn('networks', output)


if __name__ == '__main__':
    unittest.main()
