import pytest
from fastapi.testclient import TestClient
from app.domain.privacy import analytics_default
from app.main import create_app
from tests.test_capabilities import database, repo, SessionAccounts


class Profiles:
    def __init__(self, rows):
        self.rows = rows

    def current(self, owner):
        return self.rows.get(owner)


SECONDARY = {"occupational_status": "student", "school_category": "secondary"}


@pytest.fixture
def client(repo):
    profiles = Profiles({"bob": SECONDARY})
    with TestClient(create_app(repository=profiles, accounts=SessionAccounts(), capabilities=repo)) as client:
        yield client


def auth(owner):
    return {"Authorization": f"Bearer {owner}"}


@pytest.mark.parametrize("profile, expected", [
    (None, True),
    ({}, True),
    ({"occupational_status": "student", "school_category": "polytechnic"}, True),
    ({"occupational_status": "employed", "school_category": "secondary"}, True),
    (SECONDARY, False),
])
def test_analytics_default_is_off_only_for_secondary_students(profile, expected):
    assert analytics_default(profile) is expected


def test_defaults_follow_profile_until_the_user_chooses(client, repo):
    assert client.get("/api/v1/profile/privacy", headers=auth("alice")).json() == {
        "analytics_enabled": True, "analytics_chosen": False, "marketing_emails": False}
    assert client.get("/api/v1/profile/privacy", headers=auth("bob")).json() == {
        "analytics_enabled": False, "analytics_chosen": False, "marketing_emails": False}

    saved = client.put("/api/v1/profile/privacy", headers=auth("bob"), json={"analytics_enabled": True})
    assert saved.status_code == 200 and saved.json() == {
        "analytics_enabled": True, "analytics_chosen": True, "marketing_emails": False}
    assert client.get("/api/v1/profile/privacy", headers=auth("bob")).json()["analytics_enabled"] is True

    client.put("/api/v1/profile/privacy", headers=auth("alice"), json={"analytics_enabled": False})
    assert repo.account("alice")["analytics_enabled"] is False
    assert repo.account("alice")["password_hash"] == "preserve-synthetic-hash"
    assert client.get("/api/v1/profile/privacy", headers=auth("bob")).json()["analytics_enabled"] is True


def test_privacy_requires_session_and_strict_body(client):
    assert client.get("/api/v1/profile/privacy").status_code == 401
    assert client.put("/api/v1/profile/privacy", headers=auth("intruder"), json={"analytics_enabled": False}).status_code == 401
    for body in ({}, {"analytics_enabled": "false"}, {"analytics_enabled": 0}, {"analytics_enabled": True, "extra": 1},
                 {"analytics_enabled": None}, {"marketing_emails": None}, {"marketing_emails": "true"},
                 {"analytics_enabled": None, "marketing_emails": True}):
        assert client.put("/api/v1/profile/privacy", headers=auth("alice"), json=body).status_code == 422


def test_marketing_choice_saves_without_choosing_analytics(client, repo):
    saved = client.put("/api/v1/profile/privacy", headers=auth("bob"), json={"marketing_emails": True})
    assert saved.status_code == 200 and saved.json() == {
        "analytics_enabled": False, "analytics_chosen": False, "marketing_emails": True}
    assert "analytics_enabled" not in repo.account("bob")

    changed = client.put("/api/v1/profile/privacy", headers=auth("bob"), json={"analytics_enabled": True})
    assert changed.json() == {"analytics_enabled": True, "analytics_chosen": True, "marketing_emails": True}
    off = client.put("/api/v1/profile/privacy", headers=auth("bob"), json={"marketing_emails": False})
    assert off.json() == {"analytics_enabled": True, "analytics_chosen": True, "marketing_emails": False}
