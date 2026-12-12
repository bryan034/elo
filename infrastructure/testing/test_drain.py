"""Offline checks for backup worker quiescence."""
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'deployment'))

import drain


class WorkerDrain(unittest.TestCase):
    def test_work_discovered_on_second_pass_requires_two_more_idle_passes(self):
        project = Mock()
        visits = []

        def probe(command, flag, service, *args, timeout):
            visits.append(service)
            return 'busy' if service == 'assessment-service' and visits.count(service) == 2 else 'idle'

        project.compose.side_effect = probe
        with patch('drain.time.sleep'):
            drain.wait_for_idle(project)
        self.assertEqual(visits.count('assessment-service'), 4)
        self.assertEqual(set(visits[-5:]), {'cv-service', 'career-service', 'assessment-service',
                                            'roadmap-service', 'socials-service'})

    def test_persistent_queue_times_out(self):
        project = Mock()
        project.compose.return_value = 'busy'
        with patch('drain.time.monotonic', side_effect=[0, 0, 1, 2]), patch('drain.time.sleep'):
            with self.assertRaisesRegex(RuntimeError, 'did not drain'):
                drain.wait_for_idle(project, timeout=2)
        self.assertEqual(project.compose.call_count, 2)

    def test_unavailable_or_ambiguous_probe_stops_backup(self):
        project = Mock()
        project.compose.return_value = ''
        with self.assertRaisesRegex(RuntimeError, 'could not be verified'):
            drain.wait_for_idle(project)
        project.compose.side_effect = RuntimeError('probe unavailable')
        with self.assertRaisesRegex(RuntimeError, 'probe unavailable'):
            drain.wait_for_idle(project)


if __name__ == '__main__':
    unittest.main()
