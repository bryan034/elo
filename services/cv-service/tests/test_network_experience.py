from tests.conftest import docx, mutation, ready, select, upload
from tests.test_storage_capacity import expire


PATH = '/api/v1/cv/network-experience'


def test_experience_is_owner_selected_correctable_and_evidence_bound(harness):
    client, app, extractor, *_ = harness
    assert client.get(PATH, headers={'Authorization': ''}).status_code == 401
    assert client.get(PATH).json() == {'experiences': []}
    work = 'Orchid Labs | Systems Analyst, 2024 to Present. Automated reports.'
    second = 'Designer at Paper Works'
    extractor.payload = {'items': [
        {'kind': 'experience', 'title': 'Orchid Labs | Systems Analyst', 'role': 'Systems Analyst',
         'company': 'Orchid Labs', 'description': 'Automated reports.\nEmail: test@example.invalid',
         'start_date': '2024', 'ongoing': True, 'explicit': True, 'evidence': [{'block_id': 'b1', 'excerpt': work}]},
        {'kind': 'experience', 'title': second, 'role': 'Invented', 'company': 'Invented',
         'description': 'Created print designs.', 'explicit': True, 'evidence': [{'block_id': 'b2', 'excerpt': second}]},
        {'kind': 'education', 'title': 'College', 'description': 'Course', 'explicit': True,
         'evidence': [{'block_id': 'b3', 'excerpt': 'College'}]},
    ]}
    cv = upload(client, data=docx([work, second, 'College'])).json()
    assert client.get(PATH).json() == {'experiences': []}
    app.state.worker.run_once()
    path = '/api/v1/cv/' + cv['id']
    cv = client.get(path).json()
    assert cv['status'] == 'ready', cv
    assert select(client, cv['id']).status_code == 200
    response = client.get(PATH)
    assert response.headers['cache-control'] == 'no-store'
    assert response.json() == {'experiences': [
        {'role': 'Systems Analyst', 'company': 'Orchid Labs', 'dates': '2024 – Present', 'description': 'Automated reports.'},
        {'role': 'Designer', 'company': 'Paper Works', 'dates': '', 'description': 'Created print designs.'}]}
    assert client.get(PATH, headers={'Authorization': 'Bearer owner-b'}).json() == {'experiences': []}
    first, second, _ = cv['items']
    updated = client.patch(path + '/items/' + first['id'], json=mutation(
        cv['version'], action='update', title='Senior Analyst at Green Labs', description='A' * 1100))
    assert updated.status_code == 200, updated.text
    removed = client.patch(path + '/items/' + second['id'], json=mutation(updated.json()['version'], action='remove'))
    assert removed.status_code == 200, removed.text
    assert client.get(PATH).json() == {'experiences': [
        {'role': 'Senior Analyst', 'company': 'Green Labs', 'dates': '2024 – Present', 'description': 'A' * 1000}]}
    assert client.request('DELETE', path, json=mutation(removed.json()['version'])).status_code == 200
    assert client.get(PATH).json() == {'experiences': []}


def test_experience_strips_private_lines_and_bounds_fields(harness):
    client, app, extractor, *_ = harness
    line = 'R' * 130 + ' at ' + 'C' * 130
    extractor.payload = {'items': [
        {'kind': 'experience', 'title': 'Legacy job', 'role': 'R' * 130, 'company': 'C' * 130,
         'description': 'Built products.\n+65 8888 9999\nhttps://example.test/me\n12 Maple Road\nname＠example.test\nname [at] example [dot] org',
         'explicit': True, 'evidence': [{'block_id': 'b1', 'excerpt': line}]},
        {'kind': 'experience', 'title': 'name@example.test', 'description': 'Contact details',
         'explicit': True, 'evidence': [{'block_id': 'b2', 'excerpt': 'name@example.test'}]},
    ]}
    cv = upload(client, data=docx([line, 'name@example.test'])).json()
    app.state.worker.run_once()
    assert select(client, cv['id']).status_code == 200
    assert client.get(PATH).json() == {'experiences': [
        {'role': 'R' * 120, 'company': 'C' * 120, 'dates': '', 'description': 'Built products.'}]}


def test_legacy_suggestions_follow_selection_and_survive_original_expiry(harness):
    client, app, extractor, *_ = harness
    other = ready(harness)
    line = 'Coordinator at Anvil'
    contact = 'person at example dot org'
    extractor.payload = {'items': [
        {'kind': 'experience', 'title': title, 'description': 'Scheduled events.', 'explicit': True,
         'evidence': [{'block_id': f'b{index}', 'excerpt': title}]}
        for index, title in enumerate([line, contact], 1)
    ]}
    saved = upload(client, data=docx([line, contact])).json()
    app.state.worker.run_once()
    expire(app.state.repository, 'owner-a', saved['id'])
    app.state.worker.cleanup()
    assert select(client, other['id']).status_code == 200
    assert client.get(PATH).json() == {'experiences': []}
    assert select(client, saved['id']).status_code == 200
    assert client.get(PATH).json() == {'experiences': [
        {'role': 'Coordinator', 'company': 'Anvil', 'dates': '', 'description': 'Scheduled events.'}]}
