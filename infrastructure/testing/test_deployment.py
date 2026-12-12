"""Offline failure paths for the Linux deployment scripts."""
from pathlib import Path
import os
import signal
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'deployment'))

import checks
import operations
import recovery


def project():
    target = operations.Project.__new__(operations.Project)
    target.name = 'elo-restore-test'
    target.services = ['frontend', 'gateway', 'profile-service']
    target.writers = ['profile-service']
    target.databases = ['elo_profile']
    target.volume = target.name + '_profile_data_83'
    target.model = {'volumes': {'profile_data': {'name': target.volume}}}
    target.history = {}
    target.current = None
    target.revision = 'a' * 40
    target.pending = MagicMock()
    target.pending.exists.return_value = False
    target.compose = MagicMock(return_value='gateway\nfrontend\nprofile')
    return target


class Deployment(unittest.TestCase):
    def test_existing_resources_stop_restore_before_build(self):
        for position in range(4):
            target = project()
            target.build = MagicMock()
            results = [''] * 4
            results[position] = target.volume
            with self.subTest(position=position), patch('operations.run', side_effect=results):
                with self.assertRaisesRegex(RuntimeError, 'already'):
                    recovery.restore(target, Path('snapshot'), Path('identity'))
                target.build.assert_not_called()

    def test_database_volume_drift_stops_release(self):
        target = project()
        target.current = 'b' * 40
        target.history = {'volume': [target.volume, 'previous']}
        target.database_identity = lambda: [target.volume, 'unexpected']
        with self.assertRaisesRegex(RuntimeError, 'volume'):
            target.start_database()
        self.assertFalse(any(call.args[0] in ('create', 'start', 'up') for call in target.compose.call_args_list))

    def test_failed_update_recovers_the_last_good_application(self):
        target = project()
        target.name = 'elo-pilot'
        target.check_addresses = MagicMock()
        target.current = 'b' * 40
        target.build, target.start_database, target.select, target.save = [MagicMock() for _ in range(4)]
        target.switch = MagicMock(side_effect=[RuntimeError('not ready'), None])
        with self.assertRaisesRegex(RuntimeError, 'not ready'):
            target.deploy(False)
        target.select.assert_called_once_with(target.current)
        self.assertEqual(target.switch.call_count, 2)
        target.save.assert_not_called()

    def test_partial_restore_cannot_be_promoted(self):
        target = project()
        target.pending.exists.return_value = True
        with self.assertRaisesRegex(RuntimeError, 'Recovery projects'):
            target.deploy(False)
        target.compose.assert_not_called()

    def test_wrong_database_mount_stops_backup_before_maintenance(self):
        target = project()
        target.history = {'volume': 'expected'}
        target.database_identity = lambda: 'expected'
        target.mongo = 'pinned'
        with patch('operations.run', return_value='pinned replacement'), self.assertRaisesRegex(RuntimeError, 'volume'):
            with recovery.maintenance(target):
                self.fail('Started a backup of a different database.')
        target.compose.assert_called_once_with('ps', '--all', '--quiet', 'mongodb')

    @patch('recovery.wait_for_idle')
    def test_interruption_and_failed_drain_always_restart_writers(self, idle):
        for problem in ('signal', 'kill', 'dump'):
            target = project()
            target.assert_database = MagicMock()
            target.compose.side_effect = ['gateway\nfrontend\nprofile', 'profile', '', '', '', '']
            state = 'exited 137' if problem == 'kill' else 'exited 0'
            with self.subTest(problem=problem), patch('subprocess.check_output', return_value=state) as inspect:
                with self.assertRaises(RuntimeError):
                    with recovery.maintenance(target):
                        if problem == 'signal':
                            os.kill(os.getpid(), signal.SIGTERM)
                        if problem == 'kill':
                            self.fail('Dump started after a writer was killed.')
                        raise RuntimeError('dump interrupted')
                calls = [c.args[0] for c in target.compose.call_args_list]
                self.assertEqual(calls, ['ps', 'ps', 'stop', 'stop', 'start', 'exec'])
                self.assertEqual(inspect.call_args.args[0][4:], ['profile'])
        self.assertEqual(idle.call_count, 3)

    def test_alert_contains_no_server_details(self):
        settings = {'ELO_ALERT_URL': 'http://127.0.0.1:9061/hook', 'SMTP_PASSWORD': 'private-test-value'}
        with patch('checks.request') as send:
            checks.notify(settings, 'backup')
        send.assert_called_once_with(settings['ELO_ALERT_URL'], {'application': 'elo', 'event': 'backup_failed'})
        with self.assertRaises(RuntimeError):
            checks.request('http://outside.example.test/')

    def test_pipeline_detects_either_failed_process(self):
        for left, right in ((1, 0), (0, 1)):
            with self.assertRaises(RuntimeError):
                recovery.pipe([sys.executable, '-c', f'raise SystemExit({left})'],
                              [sys.executable, '-c', f'raise SystemExit({right})'])

    def test_missing_mount_and_redirected_vault_are_rejected(self):
        target = project()
        with tempfile.TemporaryDirectory() as root:
            target.settings = {'ELO_BACKUP_DIR': root}
            with self.assertRaises(RuntimeError):
                recovery.vault(target)
            (Path(root) / target.name).symlink_to(Path(root))
            with patch.object(Path, 'is_mount', return_value=True), self.assertRaises(RuntimeError):
                recovery.vault(target)


if __name__ == '__main__':
    unittest.main()
