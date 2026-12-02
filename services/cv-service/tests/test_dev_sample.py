"""Development sample CV is extracted and selected without a provider call."""
import pytest
from app import dev_sample
from tests.conftest import docx, upload


@pytest.fixture(autouse=True)
def development(monkeypatch):
    monkeypatch.setenv('APP_ENV', 'development')
    monkeypatch.setattr(dev_sample, 'PAUSE_SECONDS', 0)


def test_sample_route_queues_a_cv_that_processes_into_a_ready_selected_cv_with_personal_skill_claims(harness):
    client, app, extractor, *_ = harness
    extractor.failure = 'Sample data must not reach the provider.'
    response = client.post('/api/v1/cv/dev/sample')
    assert response.status_code == 200, response.text
    identifier = response.json()['cv_id']
    assert client.get('/api/v1/cv/' + identifier).json()['status'] == 'queued'
    app.state.worker.run_once()
    assert client.get('/api/v1/cv').json()['selection']['cv_id'] == identifier
    cv = client.get('/api/v1/cv/' + identifier).json()
    assert cv['status'] == 'ready'
    assert {'Python', 'SQL', 'Excel', 'Git'} <= {skill['name'] for skill in cv['skills']}
    internship = next(item for item in cv['items'] if item['kind'] == 'experience')
    assert {fact['attribution'] for fact in internship['review_evidence']} == {'personal'}


def test_other_documents_still_reach_the_configured_extractor(harness):
    client, app, extractor, *_ = harness
    extractor.failure = 'Synthetic provider outage.'
    response = upload(client, docx())
    app.state.worker.run_once()
    assert client.get('/api/v1/cv/' + response.json()['id']).json()['status'] == 'failed'
