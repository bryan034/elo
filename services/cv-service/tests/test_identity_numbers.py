"""Synthetic identifiers only; none of these belong to a real person."""
from uuid import NAMESPACE_URL, uuid4, uuid5

from tests.conftest import TEXT, docx, upload


def test_upload_with_an_nric_is_rejected_before_anything_is_stored(harness):
    client, app, *_ = harness
    key = str(uuid4())
    response = upload(client, data=docx([*TEXT, 'NRIC: S1234567D']), mutation_id=key)
    assert response.status_code == 422
    assert response.json()['code'] == 'identity_number'
    assert 'NRIC or FIN' in response.json()['detail']
    assert client.get('/api/v1/cv').json()['cvs'] == []
    assert app.state.repository.by_upload_key('owner-a', key) is None
    identifier = str(uuid5(NAMESPACE_URL, 'elo:cv:owner-a:' + key))
    assert not app.state.files.exists(identifier)
    assert app.state.service.capacity.entry(identifier) is None
    accepted = upload(client, data=docx(TEXT))
    assert accepted.status_code == 202, accepted.text


def test_other_personal_details_are_masked_before_extraction(harness):
    client, app, extractor, *_ = harness
    seen = []
    original = extractor.extract
    def extract(blocks, **options):
        seen.extend(block['text'] for block in blocks)
        return original(blocks, **options)
    extractor.extract = extract
    lines = [*TEXT, 'Contact jane@example.test or +65 9123 4567, Blk 12 Example Ave 3 #05-67 Singapore 123456']
    assert upload(client, data=docx(lines)).status_code == 202
    app.state.worker.run_once()
    joined = '\n'.join(seen)
    assert 'Example University' in joined
    for detail in ('jane@example.test', '9123 4567', '#05-67', '123456'):
        assert detail not in joined
    assert '[EMAIL]' in joined and '[PHONE]' in joined
