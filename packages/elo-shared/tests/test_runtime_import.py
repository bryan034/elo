import subprocess
import sys


def test_non_model_services_can_load_runtime_without_the_provider_sdk():
    subprocess.run(
        [sys.executable, "-c", "import sys; import elo_shared.runtime; assert 'openai' not in sys.modules"],
        check=True,
    )
