"""C07 repository invariants run against memory and disposable real MongoDB."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
import os
from threading import RLock
from threading import Event
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pymongo import MongoClient
from pymongo.errors import AutoReconnect, DuplicateKeyError
from app.domain.capabilities import CapabilityConflict, CapabilityLimit, revise_declarations, skill_id
from app.main import create_app
from app.repositories.capabilities import CapabilityRepository
from app.schemas.capabilities import CapabilityAttachment, CapabilityCreate


def matches(document, query):
    for field, value in query.items():
        if field == "$or":
            if not any(matches(document, part) for part in value):
                return False
        elif isinstance(value, dict) and "$exists" in value:
            if (field in document) != value["$exists"]:
                return False
        elif document.get(field) != value:
            return False
    return True


class MemoryCollection:
    def __init__(self):
        self.rows, self.lock = [], RLock()

    def create_index(self, *_args, **_kwargs):
        pass

    def find_one(self, query):
        with self.lock:
            return next((deepcopy(row) for row in self.rows if matches(row, query)), None)

    def insert_one(self, document):
        with self.lock:
            key = {k: document[k] for k in ("user_id", "mutation_id") if k in document}
            if key and any(matches(row, key) for row in self.rows):
                raise DuplicateKeyError("duplicate mutation")
            self.rows.append(deepcopy(document))

    def update_one(self, query, update):
        with self.lock:
            for row in self.rows:
                if matches(row, query):
                    before = deepcopy(row)
                    row.update(deepcopy(update["$set"]))
                    for key in update.get("$unset", {}):
                        row.pop(key, None)
                    return SimpleNamespace(matched_count=1, modified_count=int(row != before))
            return SimpleNamespace(matched_count=0, modified_count=0)


@pytest.fixture(params=["memory", "mongo"])
def database(request):
    if request.param == "memory":
        yield SimpleNamespace(accounts=MemoryCollection(), capability_mutations=MemoryCollection())
    else:
        if not os.getenv("MONGODB_TEST_URI"):
            pytest.skip("Set MONGODB_TEST_URI for real MongoDB C07 coverage")
        client = MongoClient(os.environ["MONGODB_TEST_URI"], serverSelectionTimeoutMS=5000)
        database = client["elo_capability_test_" + uuid4().hex]
        try:
            yield database
        finally:
            client.drop_database(database.name)
            client.close()


@pytest.fixture
def repo(database):
    database.accounts.insert_one({"id": "alice-id", "owner": "alice", "identity": "synthetic:alice",
        "password_hash": "preserve-synthetic-hash", "email_verified": True,
        "onboarding_complete": True, "planning_preferences": {"hours": 12}})
    database.accounts.insert_one({"id": "bob-id", "owner": "bob", "identity": "synthetic:bob"})
    return CapabilityRepository(database)


def payload(**updates):
    return CapabilityCreate(expected_version=updates.pop("expected_version", 0),
        mutation_id=updates.pop("mutation_id", "add-one"), name=updates.pop("name", "Python"),
        description=updates.pop("description", "I cleaned synthetic tabular data using pandas."),
        mode=updates.pop("mode", "new"), **updates)


class SessionAccounts:
    def session(self, token, _settings):
        if token not in {"alice", "bob"}:
            raise HTTPException(401, "Session expired")
        return {"owner": token, "id": token + "-id"}


@pytest.fixture
def client(repo):
    with TestClient(create_app(repository=object(), accounts=SessionAccounts(), capabilities=repo)) as client:
        yield client


def test_before_cv_fields_versions_and_account_preservation(repo):
    before = repo.account("alice")
    saved = repo.create("alice", payload())
    assert saved["user_id"] == "alice-id" and saved["version"] == 1
    receipt = repo.receipts.find_one({"user_id": "alice-id", "mutation_id": "add-one"})
    assert receipt["completed"] and "declarations" not in receipt
    row = saved["declarations"][0]
    assert row["provenance"] == "user_declared" and row["attached_to"] is None
    assert row["proficiency"] is row["experience_months"] is row["independence"] is None
    assert row["skill_id"] == "skill:python"
    assert len(row["contributions"]) == 1
    assert all(repo.account("alice")[key] == value for key, value in before.items())
    assert repo.current("bob") == {"user_id": "bob-id", "version": 0, "declarations": []}
    restored = CapabilityRepository(SimpleNamespace(accounts=repo.accounts, capability_mutations=repo.receipts))
    assert restored.current("alice") == saved


def test_duplicate_noop_stale_and_old_replay_do_not_change_versions(repo):
    request = payload()
    saved = repo.create("alice", request)
    assert repo.create("alice", request) == saved
    with pytest.raises(CapabilityConflict) as error:
        repo.create("alice", payload(description="Changed uncertain retry"))
    assert error.value.code == "mutation_conflict"
    noop = payload(expected_version=1, mutation_id="noop", mode="attach", attach_to_id=saved["declarations"][0]["id"])
    assert repo.create("alice", noop) == saved
    latest = repo.create("alice", payload(expected_version=1, mutation_id="second", name="SQL"))
    assert latest["version"] == 2
    assert repo.create("alice", request) == latest
    assert repo.create("alice", noop) == latest
    with pytest.raises(CapabilityConflict):
        repo.create("alice", payload(expected_version=1, mutation_id="stale", name="Java"))


def test_explicit_cv_attachment_records_version_without_copying_or_claiming_cv_text(repo):
    reference = {"cv_id": "source-one", "item_id": "skill-one", "cv_version": 8}
    request = payload(mode="attach", cv_match=reference)
    item = {"id": "skill-one", "kind": "skill", "skill_ids": ["skill:python"]}
    saved = repo.create("alice", request, lambda: item)
    row = saved["declarations"][0]
    assert row["attached_to"] == reference and row["provenance"] == "user_declared"
    assert "evidence" not in row and row["proficiency"] is None
    def unavailable():
        raise AssertionError("Committed retries must not revalidate changed foreign state")
    assert repo.create("alice", request, unavailable) == saved
    repeated = repo.create("alice", payload(expected_version=1, mutation_id="reattach", mode="attach", cv_match=reference), lambda: item)
    assert repeated == saved
    extended = repo.create("alice", payload(expected_version=1, mutation_id="extend", mode="attach", cv_match=reference,
        description="I also wrote unit tests for the cleaning functions."), lambda: item)
    assert extended["version"] == 2 and len(extended["declarations"]) == 1
    assert len(extended["declarations"][0]["contributions"]) == 2


def test_api_auth_owner_input_rejection_limits_and_no_cv_dependency(client):
    path = "/api/v1/profile/capabilities"
    headers = {"Authorization": "Bearer alice"}
    assert client.get(path).status_code == 401
    assert client.get(path, headers={"Authorization": "Bearer expired"}).status_code == 401
    with patch("app.api.v1.capabilities.validate_cv_match", side_effect=AssertionError("No CV requested")):
        response = client.post(path, headers=headers, json=payload().model_dump())
    assert response.status_code == 200, response.text
    assert response.headers["Cache-Control"] == "no-store"
    assert response.json()["limits"] == {"max_declarations": 100, "name": 120, "description": 2000, "max_contributions": 10}
    assert client.get(path, headers={"Authorization": "Bearer bob"}).json()["declarations"] == []
    body = payload(expected_version=1, mutation_id="next").model_dump()
    assert client.post(path, headers=headers, json={**body, "user_id": "bob-id"}).status_code == 422
    assert client.post(path, headers=headers, json=body).json()["code"] == "matching_capability"
    assert client.get(path, headers=headers).json()["version"] == 1


def attachment(declaration_id, **updates):
    return CapabilityAttachment(expected_version=updates.pop("expected_version", 1),
        mutation_id=updates.pop("mutation_id", "link-one"), declaration_id=declaration_id,
        cv_match=updates.pop("cv_match", {"cv_id": "source-one", "item_id": "project-one", "cv_version": 8}), **updates)


def source_item(fingerprint="a" * 64):
    return {"id": "project-one", "kind": "project", "skill_ids": ["skill:python"],
        "_matched_skill_id": "skill:python", "_attachment_fingerprint": fingerprint}


def test_public_manual_declaration_uses_same_canonical_identity_as_cv_and_goal():
    from datetime import datetime,timezone
    from app.schemas.capabilities import Declaration
    value=Declaration(id='synthetic',name='SQL',description='I have used SQL.',skill_id='skill:sql',provenance='user_declared',
        contributions=[],created_at=datetime.now(timezone.utc),updated_at=datetime.now(timezone.utc))
    assert value.canonical_skill_id=='language.sql'
    assert value.skill_id=='skill:sql'


def withdrawal(**updates):
    from app.schemas.capabilities import CapabilityWithdrawal
    return CapabilityWithdrawal(**{"expected_version": 1, "mutation_id": "undo-one", **updates})


def test_withdrawal_route(client):
    headers = {"Authorization": "Bearer alice"}
    created = client.post("/api/v1/profile/capabilities", headers=headers, json={"expected_version": 0, "mutation_id": "a1", "name": "SQL", "description": "Wrote joins.", "mode": "new"}).json()
    row = created["declarations"][0]
    response = client.post("/api/v1/profile/capabilities/withdrawal", headers=headers, json={"expected_version": 1, "mutation_id": "u1", "declaration_id": row["id"], "contribution_id": row["contributions"][0]["id"]})
    assert response.status_code == 200 and response.json()["declarations"] == []
    assert client.post("/api/v1/profile/capabilities/withdrawal", json={"expected_version": 1, "mutation_id": "u2", "declaration_id": "x", "contribution_id": "y"}).status_code == 401
