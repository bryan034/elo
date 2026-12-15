import base64
from io import BytesIO

import pytest
from PIL import Image

from tests.test_bookings import EXPERT, OPERATOR, OTHER, OWNER, call, expert, ok, race, set_access, stack, workspace
from tests.test_messages import command, conversations
from tests.test_network import change, decision

EXPERIENCE = {'role': 'Senior Developer', 'company': 'Example Studio', 'dates': '2024–2025',
              'description': 'Developed mobile applications.'}


def photo(size=(400, 400), format_name='JPEG'):
    buffer = BytesIO()
    Image.new('RGB', size, 'red').save(buffer, format=format_name, comment=b'Private camera information')
    return 'data:image/jpeg;base64,' + base64.b64encode(buffer.getvalue()).decode('ascii')


def details(**fields):
    return {'headline': 'Mobile engineer', 'experiences': [EXPERIENCE], 'photo': None,
            'discoverable': True, 'adult_attested': True, 'expected_version': 0, **fields}


def save(client, actor=OTHER, **fields):
    return ok(call(client, 'PUT', '/profile', actor, details(**fields)))


def test_private_initial_profile_and_atomic_owner_edits(stack):
    client, _, _, upstream = stack
    upstream.premium.remove(OTHER)
    initial = ok(call(client, 'GET', '/profile', OTHER))
    assert initial == {'id': initial['id'], 'name': 'Tan', 'headline': '', 'experiences': [], 'photo': None,
                       'discoverable': False, 'version': 0}
    assert initial['id'] != OTHER
    assert ok(call(client, 'GET', '/profile', OWNER))['id'] != initial['id']
    updates = race(*(lambda text=text: call(client, 'PUT', '/profile', OTHER,
                                           details(headline=text, discoverable=False)) for text in ['One', 'Two']))
    assert sorted(item.status_code for item in updates) == [200, 409]
    updated = next(ok(item) for item in updates if item.is_success)
    assert updated['id'] == initial['id'] and updated['version'] == 1
    assert updated == ok(call(client, 'GET', '/profile', OTHER))
    assert not workspace(client)['members']
    assert call(client, 'PUT', '/profile', OTHER, details()).status_code == 409
    assert not workspace(client)['members']
    assert save(client, expected_version=1)['version'] == 2
    assert workspace(client)['members'][0]['id'] == initial['id']
    assert not workspace(client, OTHER)['members']
    assert save(client, expected_version=2, discoverable=False)['discoverable'] is False
    assert not workspace(client)['members']


@pytest.mark.parametrize('patch', [
    {'id': OWNER}, {'name': 'Forged'}, {'account_id': OWNER}, {'headline': 'x' * 221},
    {'experiences': [EXPERIENCE] * 21}, {'experiences': [{**EXPERIENCE, 'company': '', 'role': '  '}]},
    *({'experiences': [{**EXPERIENCE, key: 'x' * length}]} for key, length in
      [('role', 121), ('company', 121), ('dates', 81), ('description', 1001)]),
    {'adult_attested': False}, {'adult_attested': 1}, {'discoverable': 1}, {'expected_version': True}, {'photo': 'https://example.test/photo.jpg'},
    {'photo': photo((400, 399))}, {'photo': photo(format_name='PNG')}, {'photo': photo()[:-100]},
    {'photo': 'data:image/jpeg;base64,!!!!'}, {'photo': 'data:image/jpeg;base64,' + 'a' * (512 * 1024)},
])
def test_invalid_profile_input_is_rejected_without_publication(stack, patch):
    client, _, _, _ = stack
    result = call(client, 'PUT', '/profile', OTHER, details(**patch))
    assert result.status_code == 422
    assert ok(call(client, 'GET', '/profile', OTHER))['version'] == 0
    assert not workspace(client)['members']


def test_only_publication_requires_explicit_adult_attestation(stack):
    client, _, _, _ = stack
    body = details()
    del body['adult_attested']
    assert call(client, 'PUT', '/profile', body=body).status_code == 422
    assert not ok(call(client, 'PUT', '/profile', body={**body, 'discoverable': False}))['discoverable']
    assert call(client, 'PUT', '/profile', body={**body, 'expected_version': 1}).status_code == 422
    assert save(client, OWNER, expected_version=1)['discoverable']


def test_photo_is_reencoded_without_metadata_and_private_photos_never_reach_listings(stack):
    client, _, _, _ = stack
    uploaded = photo()
    saved = save(client, EXPERT, photo=uploaded, discoverable=False)
    data = base64.b64decode(saved['photo'].split(',')[1])
    assert saved['photo'] != uploaded and b'Private camera information' not in data
    with Image.open(BytesIO(data)) as cleaned:
        assert cleaned.size == (400, 400) and cleaned.format == 'JPEG'
    expert(client)
    assert workspace(client)['experts'][0]['photo'] is None
    published = save(client, EXPERT, expected_version=1, photo=saved['photo'])
    directory = workspace(client)
    assert directory['members'] == []
    assert directory['experts'][0]['photo'] == published['photo'] == saved['photo']
    assert call(client, 'POST', f"/experts/{saved['id']}/connection", body=change()).status_code == 404
    save(client, EXPERT, expected_version=2, photo=None)
    assert workspace(client)['experts'][0]['photo'] is None


def test_profile_request_size_is_limited_separately(stack):
    client, _, _, _ = stack
    buffer = BytesIO()
    Image.effect_noise((400, 400), 90).save(buffer, format='JPEG', quality=90)
    image = 'data:image/jpeg;base64,' + base64.b64encode(buffer.getvalue()).decode('ascii')
    assert len(image) > 65536
    assert save(client, photo=image)['photo']
    assert call(client, 'PUT', '/profile', body=details(photo='x' * (768 * 1024))).status_code == 413
    assert call(client, 'PUT', '/expert-application', body={'a': 'x' * 65536}).status_code == 413


def test_only_role_or_company_matches_and_experience_order_is_preserved_for_owner(stack):
    client, _, _, upstream = stack
    other = {**EXPERIENCE, 'role': 'Manager', 'company': 'Agency'}
    person = save(client, experiences=[other, EXPERIENCE])
    save(client, OWNER)
    save(client, EXPERT, headline='Developer', experiences=[
        {**other, 'description': 'Developer at Example Studio', 'company': 'Example Studio Two'},
    ])
    upstream.goal = {'role': '  Junior DEVELOPER ', 'field': 'Manager'}
    directory = workspace(client)
    assert directory['members'] == [{'id': person['id'], 'name': 'Tan', 'headline': person['headline'],
                                     'experiences': [EXPERIENCE, other], 'photo': None}]
    assert ok(call(client, 'GET', '/profile', OTHER))['experiences'] == [other, EXPERIENCE]
    upstream.goal = {'company': '  example   STUDIO  '}
    current = workspace(client)
    assert current['goal_company'] == 'example   STUDIO' and current['goal_role'] is None
    assert current['members'] == directory['members']
    for goal in [None, {}, {'role': 'Develop', 'company': 'Example'}, {'field': 'Manager'},
                 {'role': 'Example Studio', 'company': 'Developer'}, {'company': 1, 'role': ['Developer']}]:
        upstream.goal = goal
        assert not workspace(client)['members']
    upstream.goal_available = False
    assert not workspace(client)['members']


def test_bookmarks_connections_messages_and_hidden_profiles(stack):
    client, store, database, upstream = stack
    person = save(client, photo=photo())
    target = person['id']
    bookmark = f'/experts/{target}/saved'
    connect = f'/experts/{target}/connection'
    assert call(client, 'POST', connect, OTHER, change()).status_code == 403
    assert call(client, 'PUT', bookmark, OTHER, {'saved': True}).status_code == 403
    assert call(client, 'GET', f'/experts/{target}/slots').status_code == 404
    assert call(client, 'POST', connect, EXPERT, change()).status_code == 402
    assert call(client, 'PUT', bookmark, EXPERT, {'saved': True}).status_code == 402
    ok(call(client, 'PUT', bookmark, body={'saved': True}))
    pending = ok(call(client, 'POST', connect, body=change()))
    upstream.goal = {'role': 'Teacher'}
    current = workspace(client)
    assert not current['members'] and current['saved_expert_ids'] == [target]
    assert current['saved_members'] == current['connected_members']
    assert current['connected_members'][0]['photo'] == person['photo']
    assert not workspace(client, OTHER)['saved_members']
    assert not workspace(client, OPERATOR)['incoming']
    assert workspace(client, OTHER)['incoming'] == [{**pending, 'member_name': 'Lee'}]
    decide = f"/connections/{pending['id']}/decision"
    messages = f"/conversations/{pending['id']}/messages"
    assert call(client, 'POST', decide, OPERATOR, decision(pending)).status_code == 404
    ok(call(client, 'POST', messages, body=command('Introduction')))
    assert call(client, 'POST', messages, OTHER, command('Early')).status_code == 409
    assert conversations(client, OTHER)[0]['name'] == 'Lee'
    assert conversations(client)[0]['name'] == 'Tan'
    upstream.premium.remove(OTHER)
    inbox = workspace(client, OTHER)
    assert inbox['incoming'] == [{**pending, 'member_name': 'Lee'}]
    assert inbox['access'] == 'locked' and not inbox['members'] and not inbox['experts']
    assert conversations(client, OTHER)[0]['name'] == 'Lee'
    assert ok(call(client, 'GET', messages, OTHER))['messages'][0]['text'] == 'Introduction'
    set_access(client, OTHER, enabled=False)
    assert not conversations(client, OTHER) and not workspace(client, OTHER)['incoming']
    assert call(client, 'GET', messages, OTHER).status_code == 403
    assert call(client, 'POST', decide, OTHER, decision(pending)).status_code == 403
    set_access(client, OTHER)
    ok(call(client, 'POST', decide, OTHER, decision(pending)))
    assert ok(call(client, 'POST', messages, OTHER, command('Hello', 2)))['mine']
    assert call(client, 'GET', messages, OPERATOR).status_code == 404
    save(client, expected_version=1, discoverable=False, photo=person['photo'])
    current = workspace(client)
    assert current['connected_members'] == [{'id': target, 'name': 'Tan', 'headline': '', 'experiences': [], 'photo': None}]
    assert current['saved_expert_ids'] == current['saved_members'] == current['members'] == []
    assert call(client, 'POST', connect, OPERATOR, change()).status_code == 404
    assert call(client, 'PUT', bookmark, OPERATOR, {'saved': True}).status_code == 404
    assert len(ok(call(client, 'GET', messages))['messages']) == 2
    set_access(client, enabled=False)
    assert workspace(client)['connected_members'] == []
    assert call(client, 'GET', messages).status_code == 403
    store.delete_account(OTHER)
    store.delete_account(OTHER)
    for collection in ('member_profiles', 'connections', 'saved_experts', 'direct_messages'):
        assert database[collection].count_documents({}) == 0
    assert conversations(client, OWNER) == []


def test_hidden_pending_request_can_be_withdrawn_and_bookmark_removed(stack):
    client, _, _, _ = stack
    target = save(client)['id']
    bookmark = f'/experts/{target}/saved'
    connect = f'/experts/{target}/connection'
    ok(call(client, 'PUT', bookmark, body={'saved': True}))
    ok(call(client, 'POST', connect, body=change()))
    save(client, expected_version=1, discoverable=False)
    ok(call(client, 'PUT', bookmark, body={'saved': False}))
    ok(call(client, 'POST', connect, body=change('withdraw', 1)))
    save(client, expected_version=2)
    assert not workspace(client)['saved_members'] and not workspace(client)['connected_members']
    assert not workspace(client, OTHER)['incoming']
