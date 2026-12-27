import getpass
import json
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import warnings

import feedback_demo as demo


class LauncherTests(unittest.TestCase):
    def test_only_explicit_project_and_synthetic_configuration_reach_compose(self):
        with patch.dict(demo.os.environ, {'COMPOSE_FILE': 'unrelated', 'DOCKER_HOST': 'tcp://remote',
                                          'APP_ENV': 'production', 'DEEPSEEK_API_KEY': 'unused'}, clear=True):
            with patch.object(demo.subprocess, 'run', return_value=SimpleNamespace(returncode=0, stdout='')) as run:
                demo.Demo().compose('config', '--quiet')
        args, kwargs = run.call_args
        self.assertEqual(args[0][:6], ['docker', 'compose', '-p', demo.PROJECT, '-f', str(demo.FILE)])
        self.assertEqual(kwargs['env'], {'COMPOSE_DISABLE_ENV_FILE': '1', 'FEEDBACK_CONSOLE_PORT': '8787',
                                         'FEEDBACK_GATEWAY_PORT': '8788'})

    @patch.object(demo.shutil, 'which', return_value='docker')
    def test_remote_engines_rejected_before_info_or_compose(self, _):
        for endpoint in ['npipe:////server/pipe/docker', 'unix://server/socket', 'tcp://host', 'ssh://host']:
            app = demo.Demo()
            with patch.object(app, 'docker', return_value=endpoint) as docker:
                with self.assertRaisesRegex(demo.DemoError, 'Remote engines'):
                    app.check()
                docker.assert_called_once()

    def test_gateway_must_belong_to_this_project(self):
        app = demo.Demo(integrated=True)
        with patch.object(app, 'check'), patch.object(app, 'active', side_effect=[True, False]), \
                patch.object(app, 'ready') as ready:
            with self.assertRaisesRegex(demo.DemoError, 'up --integrated'):
                app.run('status')
            ready.assert_not_called()

    def test_missing_assets_are_named_before_starting_any_containers(self):
        with patch.object(demo.Path, 'is_file', return_value=False):
            with self.assertRaisesRegex(demo.DemoError, 'feedback-mongo.js.*nginx.conf'):
                demo.Demo(integrated=True).check_sources()

    def test_noninteractive_calls_cannot_show_or_prompt_for_secrets(self):
        with patch.object(demo.sys.stdin, 'isatty', return_value=False), patch.object(demo.Demo, 'docker') as docker:
            for command in (demo.Demo().live, demo.Demo().open, lambda: demo.Demo().decisions('cv')):
                with self.assertRaises(demo.DemoError):
                    command()
            docker.assert_not_called()

    def test_echoing_terminal_fails_before_any_paid_request(self):
        def fallback(prompt):
            warnings.warn('no echo control', getpass.GetPassWarning)
            self.fail('getpass would now read a key with echo enabled')

        with patch.object(demo.sys.stdin, 'isatty', return_value=True), \
                patch.object(demo.sys.stdout, 'isatty', return_value=True), patch('builtins.print'), \
                patch.object(demo.Demo, 'docker', return_value='image-id') as docker, \
                patch.object(getpass, 'getpass', side_effect=fallback):
            with self.assertRaisesRegex(demo.DemoError, 'echo control'):
                demo.Demo().live()
            self.assertEqual(docker.call_count, 1)
            self.assertEqual(docker.call_args.args[0], 'image')

    def test_provider_errors_are_allowlisted_and_never_repeat_raw_output(self):
        for error in ['Provider rate limited', 'Investigation timed out', 'untrusted private output']:
            result = SimpleNamespace(returncode=1, stdout=json.dumps({'error': error}), stderr='private stderr')
            with patch.object(demo.subprocess, 'run', return_value=result) as run:
                with self.assertRaises(demo.DemoError) as stop:
                    demo.Demo().docker('run', '--rm', '-i', data='fake-input', private=True)
                self.assertNotIn('private', str(stop.exception))
                self.assertNotIn('fake-input', str(run.call_args.args))
                self.assertNotIn('fake-input', str(run.call_args.kwargs['env']))
                if error in demo.LIVE_ERRORS:
                    self.assertIn(error, str(stop.exception))

    def test_decisions_takes_only_a_bundled_case_and_cannot_fall_back(self):
        app = demo.Demo()
        with patch.object(app, 'paid_check', side_effect=demo.DemoError('blocked')) as paid, \
                patch.object(app, 'compose') as compose, patch.object(app, 'live') as flash:
            with self.assertRaises(demo.DemoError):
                app.decisions('typed feedback')
            paid.assert_not_called()
            with self.assertRaisesRegex(demo.DemoError, 'blocked'):
                app.decisions('calendar')
            paid.assert_called_once()
            compose.assert_not_called()
            flash.assert_not_called()

    def test_only_screening_crosses_between_isolated_provider_and_reviewer(self):
        app = demo.Demo()
        proof = json.dumps({'model': 'gpt-6-luna', 'case': 'cv', 'troubleshooting_only': 0.99,
                            'requires_restriction': 0.01})
        with patch.object(demo.sys.stdin, 'isatty', return_value=True), \
                patch.object(demo.sys.stdout, 'isatty', return_value=True), patch('builtins.print') as output, \
                patch.object(app, 'docker', return_value=proof) as docker, \
                patch.object(app, 'compose', side_effect=['console-image-id', 'unapproved']) as compose, \
                patch.object(getpass, 'getpass', return_value='synthetic-only'):
            app.decisions('cv')
        run = docker.call_args
        self.assertEqual(run.args[0], 'run')
        self.assertEqual(compose.call_args_list[0].args, ('images', '-q', 'console'))
        self.assertEqual(run.args[-5], 'console-image-id')
        self.assertEqual(run.args[-4:], ('python', '-m', 'app.feedback.decisions', 'cv'))
        self.assertIn('--rm', run.args)
        self.assertTrue({'--volume', '-v', '--mount', '--network', '--env', '-e'}.isdisjoint(run.args))
        self.assertNotIn('synthetic-only', str((run.args, compose.call_args, output.call_args_list)))
        self.assertEqual(run.kwargs['data'], 'synthetic-only\n')
        self.assertTrue(run.kwargs['private'])
        self.assertEqual(compose.call_count, 2)
        compose.assert_called_with('exec', '-T', 'console', 'python', '-m', 'app.feedback.demo',
                                   'decisions-review', 'cv', data=proof + '\n', private=True)

    def test_ambiguous_or_missing_reviewer_image_stops_before_the_key_prompt(self):
        for image in ('', 'one\ntwo'):
            with patch.object(demo.sys.stdin, 'isatty', return_value=True), \
                    patch.object(demo.sys.stdout, 'isatty', return_value=True), \
                    patch.object(demo.Demo, 'compose', return_value=image), \
                    patch.object(demo.Demo, 'docker') as docker, patch.object(getpass, 'getpass') as prompt:
                with self.assertRaises(demo.DemoError):
                    demo.Demo().decisions('notification')
                prompt.assert_not_called()
                docker.assert_not_called()
