import pytest
from fastapi.testclient import TestClient

from app.bookings import Socials
from app.main import create_app
from tests.test_bookings import OTHER, OWNER, Sessions, call, ok

ROLE = '/dev/role'


@pytest.fixture
def development(socials_database, monkeypatch):
    monkeypatch.setenv('APP_ENV', 'development')
    monkeypatch.setenv('SOCIALS_REVIEWER_EMAILS', '')
    store = Socials(socials_database)
    try:
        with TestClient(create_app(store=store, upstream=Sessions(), operator_ids=set(), recover=False)) as client:
            yield client, socials_database
    finally:
        for collection in socials_database.list_collection_names():
            socials_database[collection].delete_many({})


def test_routes_are_absent_outside_development(socials_database, monkeypatch):
    monkeypatch.delenv('APP_ENV', raising=False)
    with TestClient(create_app(store=Socials(socials_database), upstream=Sessions(), recover=False)) as client:
        assert call(client, 'GET', ROLE).status_code == 404
        assert call(client, 'PUT', ROLE, body={'role': 'expert'}).status_code == 404


def test_member_is_the_default_role(development):
    client, _ = development
    assert ok(call(client, 'GET', ROLE)) == {'role': 'member'}
    assert ok(call(client, 'GET', '/workspace'))['expert_inbox'] is False


def test_expert_role_adds_one_listing_and_member_removes_it(development):
    client, database = development
    assert ok(call(client, 'PUT', ROLE, body={'role': 'expert'})) == {'role': 'expert'}
    assert ok(call(client, 'PUT', ROLE, body={'role': 'expert'})) == {'role': 'expert'}
    assert database.experts.count_documents({'account_id': OWNER}) == 1
    workspace = ok(call(client, 'GET', '/workspace'))
    assert workspace['expert_inbox'] is True and workspace['expert_application_status'] == 'approved'
    assert ok(call(client, 'GET', '/expert/listing'))['expert']['verified'] is True
    assert ok(call(client, 'PUT', ROLE, body={'role': 'member'})) == {'role': 'member'}
    assert database.experts.count_documents({'account_id': OWNER}) == 0
    assert ok(call(client, 'GET', '/workspace'))['expert_inbox'] is False


def test_reviewer_role_unlocks_review_for_that_account_only(development):
    client, _ = development
    assert ok(call(client, 'GET', '/workspace'))['operator'] is False
    assert call(client, 'GET', '/operator/expert-applications').status_code == 403
    ok(call(client, 'PUT', ROLE, body={'role': 'reviewer'}))
    assert ok(call(client, 'GET', '/workspace'))['operator'] is True
    assert call(client, 'GET', '/operator/expert-applications').status_code == 200
    assert ok(call(client, 'GET', '/workspace', OTHER))['operator'] is False
    ok(call(client, 'PUT', ROLE, body={'role': 'member'}))
    assert ok(call(client, 'GET', '/workspace'))['operator'] is False


def test_rejects_an_unknown_role(development):
    client, _ = development
    assert call(client, 'PUT', ROLE, body={'role': 'admin'}).status_code == 422


def test_listing_edit_keeps_custom_skills_and_requires_a_bio_and_a_skill(development):
    client, _ = development
    ok(call(client, 'PUT', ROLE, body={'role': 'expert'}))
    listing = ok(call(client, 'GET', '/expert/listing'))
    edit = {'bio': 'I review SQL projects.', 'years_experience': 6, 'skill_ids': ['language.sql'], 'custom_skills': ['Prompt design']}
    body = {**edit, 'expected_version': listing['version'], 'mutation_id': '00000000-0000-4000-8000-000000000001'}
    saved = ok(call(client, 'PUT', '/expert/listing', body=body))
    assert saved['expert']['skills'] == [{'id': 'language.sql', 'name': 'SQL'}, {'id': 'custom.prompt-design', 'name': 'Prompt design'}]
    for changes in ({'bio': ''}, {'skill_ids': [], 'custom_skills': []}):
        rejected = {**edit, **changes, 'expected_version': saved['version'], 'mutation_id': '00000000-0000-4000-8000-000000000002'}
        assert call(client, 'PUT', '/expert/listing', body=rejected).status_code == 422
