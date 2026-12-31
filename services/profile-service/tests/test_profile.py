from copy import deepcopy
from unittest.mock import patch
import pytest
from fastapi.testclient import TestClient
from google.auth.exceptions import TransportError
from app.core.auth import current_owner
from app.domain import employment, schools
from app.domain.profile import revise_profile
from app.main import create_app
from app.repositories.profile import VersionConflict
from app.schemas.profile import ProfilePatch


class MemoryRepository:
    def __init__(self):
        self.records = {}

    def current(self, owner):
        return deepcopy(self.records.get(owner, [None])[-1])

    def version(self, owner, version):
        return next((deepcopy(p) for p in self.records.get(owner, []) if p["version"] == version), None)

    def update(self, owner, patch):
        previous = self.current(owner)
        if (previous or {}).get("version", 0) != patch.expected_version:
            raise VersionConflict
        profile = revise_profile(previous, patch)
        if previous != profile:
            self.records.setdefault(owner, []).append(profile)
        return profile


@pytest.fixture
def client():
    app = create_app(MemoryRepository())
    app.dependency_overrides[current_owner] = lambda: "google:alice"
    with TestClient(app) as client:
        yield client


def payload(**updates):
    return {"expected_version": 0, "occupational_status": "student", "school_category": "university", **updates}


def test_employment_suggestions_keep_directory_order_after_browsing(client):
    def names(kind, query):
        response = client.get(f"/api/v1/profile/{kind}", params={"q": query, "limit": 2})
        assert response.status_code == 200
        return [row["name"] for row in response.json()]

    directory = employment.snapshot()
    companies = [row["name"] for row in directory["companies"]]
    assert names("companies", " ") == sorted(companies, key=schools.normalise)[:2]
    assert names("companies", "SÍNGAPORE") == [name for name in companies if "singapore" in name.casefold()][:2]
    assert names("companies", "petroleum national") == [
        name for name in companies if "national" in name.casefold() and "petroleum" in name.casefold()
    ][:2]
    assert names("industries", "") == [row["name"] for row in directory["industries"][:2]]


def test_school_search_combines_names_domains_country_and_pagination(client):
    def search(q, country="SG", offset=0):
        response = client.get("/api/v1/profile/institutions", params={
            "category": "university", "q": q, "country": country, "offset": offset, "limit": 1,
        })
        assert response.status_code == 200
        return response.json()

    first = search("university")
    second = search("university", offset=1)
    assert first["total"] == second["total"] > 1
    assert first["items"][0]["id"] != second["items"][0]["id"]
    assert search("university", offset=first["total"])["items"] == []
    assert search("NÁTIONAL nus.edu.sg")["items"][0]["name"] == "National University of Singapore"
    assert search("national nus.edu.sg", country="GB")["total"] == 0


@pytest.mark.parametrize("status", ["student", "national_service", "unemployed", "employed"])
@pytest.mark.parametrize("category", ["secondary", "ite", "polytechnic", "junior_college", "university"])
def test_status_category_round_trip(client, status, category):
    response = client.patch("/api/v1/profile", json=payload(occupational_status=status, school_category=category))
    assert response.status_code == 200
    saved = response.json()
    assert saved["version"] == 1
    assert saved["education_context"] == ("current" if status == "student" else "last")
    assert saved["school_category"] == category
    assert client.get("/api/v1/profile").json() == saved


@pytest.mark.parametrize("updates", [
    {"occupational_status": None}, {"occupational_status": "working"},
    {"school_category": "primary"}, {"school_category": None},
    {"expected_version": -1}, {"expected_version": True}, {"owner": "google:bob"},
])
def test_invalid_write_does_not_persist(client, updates):
    assert client.patch("/api/v1/profile", json=payload(**updates)).status_code == 422
    assert client.get("/api/v1/profile").json()["version"] == 0


def test_versions_conflict_and_owner_isolation(client):
    first = client.patch("/api/v1/profile", json=payload()).json()
    assert client.patch("/api/v1/profile", json=payload(occupational_status="employed")).status_code == 409
    second = client.patch("/api/v1/profile", json=payload(expected_version=1, occupational_status="employed")).json()
    assert second["education_review_required"]
    assert client.get("/api/v1/profile/versions/1").json() == first
    assert client.patch("/api/v1/profile", json=payload(expected_version=2, occupational_status="employed")).json()["version"] == 2
    client.app.dependency_overrides[current_owner] = lambda: "google:bob"
    assert client.get("/api/v1/profile").json()["version"] == 0
    assert client.get("/api/v1/profile/versions/1").status_code == 404


def test_google_claim_verification_requires_audience_issuer_subject_and_attempt_nonce(monkeypatch):
    from app.core.auth import verify_google
    from fastapi import HTTPException
    for claims in ({"iss": "evil", "sub": "alice", "nonce": "nonce"},
                   {"iss": "accounts.google.com", "nonce": "nonce"},
                   {"iss": "accounts.google.com", "sub": "alice", "nonce": "nonce", "azp": "other"},
                   {"iss": "accounts.google.com", "sub": "alice", "nonce": "wrong"}):
        with patch("app.core.auth.id_token.verify_oauth2_token", return_value=claims):
            with pytest.raises(HTTPException) as error:
                verify_google("token", "client", "nonce")
            assert error.value.status_code == 401
    with patch("app.core.auth.id_token.verify_oauth2_token", return_value={"iss": "https://accounts.google.com", "sub": "alice", "nonce": "nonce"}) as verify:
        assert verify_google("token", "client", "nonce")["sub"] == "alice"
        assert verify.call_args.args[2] == "client"
    with patch("app.core.auth.id_token.verify_oauth2_token", side_effect=TransportError("offline")):
        with pytest.raises(HTTPException) as error:
            verify_google("token", "client", "nonce")
        assert error.value.status_code == 503


@pytest.mark.parametrize("environment", [None, "production", "staging", "test", "Development"])
def test_local_identity_refuses_non_development_startup(monkeypatch, environment):
    monkeypatch.setenv("AUTH_MODE", "local_test")
    if environment is None:
        monkeypatch.delenv("APP_ENV", raising=False)
    else:
        monkeypatch.setenv("APP_ENV", environment)
    with pytest.raises(RuntimeError, match="APP_ENV"):
        with TestClient(create_app(MemoryRepository())):
            pass


@pytest.mark.parametrize("category", ["secondary", "ite", "polytechnic", "junior_college", "university"])
def test_custom_education_roundtrip_for_every_category(client, category):
    body = payload(school_category=category, education={
        "institution": {"kind": "custom", "name": "  École Test — International  ", "country_code": "FR"},
        "course": "  Computing & Design (Double Programme)  ", "study_year": 5,
    })
    response = client.patch("/api/v1/profile", json=body)
    assert response.status_code == 200, response.text
    saved = response.json()
    assert saved["education"]["institution"]["name"] == "École Test — International"
    assert saved["education"]["institution"]["id"] is None
    assert saved["education"]["course"] == "Computing & Design (Double Programme)"
    assert saved["education"]["study_year"] == 5
    assert saved["education"]["study_year_label"] == ({"secondary": "Secondary", "junior_college": "JC"}.get(category, "Year") + " 5")
    assert saved["current_study_year"] == 5
    assert client.get("/api/v1/profile").json() == saved


def test_employment_round_trip_partial_updates_history_and_inactive_status(client):
    first = client.patch('/api/v1/profile', json=payload(occupational_status='employed', employment={'employer':'  Synthetic company  ','role':'Synthetic analyst'}))
    assert first.status_code == 200
    assert first.json()['employment'] == {'employer':'Synthetic company','role':'Synthetic analyst','industry':None}
    second = client.patch('/api/v1/profile', json={'expected_version':1,'employment':{'role':'Senior analyst'}})
    assert second.json()['employment'] == {'employer':'Synthetic company','role':'Senior analyst','industry':None}
    assert client.get('/api/v1/profile/versions/1').json()['employment']['role'] == 'Synthetic analyst'
    inactive = client.patch('/api/v1/profile', json={'expected_version':2,'occupational_status':'unemployed'})
    assert inactive.json()['employment'] == second.json()['employment']
    assert client.patch('/api/v1/profile', json={'expected_version':3,'employment':{'employer':'Another company'}}).status_code == 422
    assert client.get('/api/v1/profile').json()['version'] == 3


def test_graduation_year_round_trip_version_history_and_completion():
    from app.domain.profile import complete_onboarding
    from app.domain.errors import ProfileValidationError
    base = dict(expected_version=0, occupational_status='unemployed', previously_employed=False,
                school_category='university', education={'institution':{'kind':'custom','name':'Synthetic graduate school'}})
    with pytest.raises(ProfileValidationError, match='graduation year'):
        complete_onboarding(None, ProfilePatch(**base))
    base['education']['graduation_year'] = 2024
    finished = complete_onboarding(None, ProfilePatch(**base))
    assert finished['education']['graduation_year'] == 2024
    assert finished['education']['course'] is None
    assert finished['onboarding_complete']
    assert complete_onboarding(None, ProfilePatch(expected_version=0, occupational_status='unemployed', previously_employed=False,
                                                school_category=None, no_previous_education=True))['onboarding_complete']
