import pytest


@pytest.fixture(autouse=True)
def isolated_decisions(monkeypatch):
    for name in ('MODEL', 'BASE_URL', 'API_KEY', 'TIMEOUT_SECONDS'):
        monkeypatch.delenv('ASSESSMENT_DECISIONS_' + name, raising=False)
    monkeypatch.delenv('ASSESSMENT_LLM_API_KEY', raising=False)
    monkeypatch.delenv('ASSESSMENT_LLM_BASE_URL', raising=False)
