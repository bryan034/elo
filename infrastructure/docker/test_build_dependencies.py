import runpy
import sys
import tomllib
import unittest
from pathlib import Path
from unittest.mock import patch

DOCKER = Path(__file__).resolve().parent
ROOT = DOCKER.parents[1]
SHARED = ROOT / 'packages/elo-shared/pyproject.toml'


def pip_arguments(*args):
    with patch.object(sys, 'argv', ['installer', str(SHARED), *args]), patch('subprocess.run') as run:
        runpy.run_path(str(DOCKER / 'install-python-dependencies.py'), run_name='__main__')
        run.assert_called_once()
        return run.call_args.args[0]


class BuildDependenciesTest(unittest.TestCase):
    def test_shared_layer_and_offline_packaging_cover_every_service(self):
        shared = tomllib.loads(SHARED.read_text())
        project = shared['project']
        common = project['dependencies']
        build_tools = shared['build-system']['requires']
        self.assertEqual(pip_arguments()[-len(common):], common)
        self.assertEqual(pip_arguments('--build-tools')[-len(build_tools):], build_tools)
        for dockerfile in ROOT.glob('services/*/Dockerfile'):
            with self.subTest(service=dockerfile.parent.name):
                manifest = dockerfile.with_name('pyproject.toml')
                service = tomllib.loads(manifest.read_text())
                self.assertEqual(service['build-system']['requires'], build_tools)
                required = set(common + service['project']['dependencies'])
                required.remove(f"{project['name']}=={project['version']}")
                command = pip_arguments(str(manifest))
                self.assertCountEqual(command[command.index('install') + 1:], required)


if __name__ == '__main__':
    unittest.main()
