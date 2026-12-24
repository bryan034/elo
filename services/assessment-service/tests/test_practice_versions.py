import pytest
from fastapi.testclient import TestClient
from elo_shared.runtime import MemoryStore
from app.main import create_app
from tests.test_assessment import H, Interpreter, Sources
from tests.test_practice import EXCEL, PRACTICE, PYTHON, read, save


def project(client, version, skills, expected=None):
    return client.post(PRACTICE, json={'roadmap_version': version, 'expected_digest': expected, 'skills': skills}, headers=H)


def test_practice_version_rejects_late_or_conflicting_writes_and_allows_undo():
    with TestClient(create_app(MemoryStore(), Sources(), Interpreter())) as client:
        legacy = save(client, [PYTHON]).json()['digest']
        assert project(client, 12, [PYTHON], legacy).status_code == 200
        assert project(client, 13, [PYTHON], legacy).status_code == 200
        assert project(client, 13, [PYTHON]).json() == {'digest': legacy}
        for rejected in (project(client, 12, [], legacy), project(client, 13, [EXCEL], legacy),
                         project(client, 14, []), save(client, [], legacy)):
            assert rejected.status_code == 409 and rejected.json()['code'] == 'practice_changed'
        context = read(client, '/context')
        assert (context['practice_roadmap_version'], context['practice_digest']) == (13, legacy)
        assert project(client, 14, [], legacy).json() == {'digest': None}
        assert project(client, 13, [PYTHON]).status_code == 409
        context = read(client, '/context')
        assert (context['practice_roadmap_version'], context['practice_digest']) == (14, None)


@pytest.mark.parametrize('version', [True, -1, '2'])
def test_invalid_source_revision_does_not_update_practice(version):
    with TestClient(create_app(MemoryStore(), Sources(), Interpreter())) as client:
        assert project(client, version, [PYTHON]).status_code == 422
        assert read(client, '/context')['practice_digest'] is None
