from datetime import datetime, timezone
import pytest
from fastapi.testclient import TestClient
from app.domain.legal import PRIVACY_VERSION, TERMS_VERSION, acceptance, acceptance_required
from app.main import create_app
from tests.test_capabilities import database, repo, SessionAccounts

URL = "/api/v1/profile/legal/acceptance"
CURRENT = {"terms_version": TERMS_VERSION, "privacy_version": PRIVACY_VERSION}


@pytest.fixture
def client(repo):
    with TestClient(create_app(repository=object(), accounts=SessionAccounts(), capabilities=repo)) as client:
        yield client


def auth(owner):
    return {"Authorization": f"Bearer {owner}"}


@pytest.mark.parametrize("account, required", [
    ({}, True),
    ({"legal": None}, True),
    ({"legal": acceptance("2000-01-01", PRIVACY_VERSION, datetime.now(timezone.utc))}, True),
    ({"legal": acceptance(TERMS_VERSION, "2000-01-01", datetime.now(timezone.utc))}, True),
    ({"legal": acceptance(TERMS_VERSION, PRIVACY_VERSION, datetime.now(timezone.utc))}, False),
])
def test_acceptance_is_required_until_both_current_versions_are_stored(account, required):
    assert acceptance_required(account) is required


def test_auth_config_publishes_the_current_versions(client):
    config = client.get("/api/v1/profile/auth-config").json()
    assert (config["terms_version"], config["privacy_version"]) == (TERMS_VERSION, PRIVACY_VERSION)


def test_acceptance_is_stored_once_for_the_signed_in_account(client, repo):
    repo.accounts.update_one({"owner": "alice"}, {"$set": {
        "legal": acceptance("2000-01-01", "2000-01-01", datetime.now(timezone.utc))}})
    response = client.post(URL, headers=auth("alice"), json=CURRENT)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body == {**CURRENT, "legal_acceptance_required": False, "accepted_at": body["accepted_at"]}
    assert datetime.fromisoformat(body["accepted_at"]).tzinfo
    assert acceptance_required(repo.account("alice")) is False
    assert "legal" not in repo.account("bob")

    stored = repo.account("alice")["legal"]
    assert client.post(URL, headers=auth("alice"), json=CURRENT).status_code == 200
    assert repo.account("alice")["legal"] == stored


def test_acceptance_requires_session_current_versions_and_strict_body(client, repo):
    assert client.post(URL, json=CURRENT).status_code == 401
    assert client.post(URL, headers=auth("intruder"), json=CURRENT).status_code == 401
    for stale in ({**CURRENT, "terms_version": "2000-01-01"}, {**CURRENT, "privacy_version": "2000-01-01"}):
        response = client.post(URL, headers=auth("alice"), json=stale)
        assert response.status_code == 409
        assert response.json()["detail"] == "These documents changed. Reload to read the latest versions."
    for body in ({}, {"terms_version": TERMS_VERSION}, {**CURRENT, "marketing_emails": True}):
        assert client.post(URL, headers=auth("alice"), json=body).status_code == 422
    assert "legal" not in repo.account("alice")
