import json
from pathlib import Path

from app.main import create_app


def test_published_contract_matches_the_running_service(monkeypatch):
    monkeypatch.setenv('APP_ENV', 'production')
    monkeypatch.setenv('ELO_JOB_APPLICATIONS', 'true')
    contract = Path(__file__).resolve().parents[3] / 'contracts/api/jobs.yaml'
    assert json.loads(contract.read_text()) == create_app().openapi()


def test_development_contract_matches_the_running_service(monkeypatch):
    monkeypatch.setenv('APP_ENV', 'development')
    monkeypatch.setenv('ELO_JOB_APPLICATIONS', 'true')
    contract = Path(__file__).resolve().parents[3] / 'contracts/api/jobs.development.yaml'
    assert json.loads(contract.read_text()) == create_app().openapi()
