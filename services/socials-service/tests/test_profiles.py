import base64
from io import BytesIO

from PIL import Image

from tests.test_bookings import EXPERT, OTHER, call, expert, key, ok, stack, workspace
from tests.test_network import change, decision

EXPERIENCE = {'role': 'Developer', 'company': 'Example', 'dates': '2025', 'description': 'Built an app.'}


def portrait():
    data = BytesIO()
    Image.new('RGB', (400, 400), 'teal').save(data, format='JPEG')
    return 'data:image/jpeg;base64,' + base64.b64encode(data.getvalue()).decode('ascii')


def edit(profile, **changes):
    fields = {name: profile[name] for name in ('headline', 'experiences', 'photo', 'discoverable')}
    fields.update(changes)
    return {**fields, 'adult_attested': fields['discoverable'], 'expected_version': profile['version']}


def test_host_and_directory_read_the_same_photo_even_after_listing_edits(stack):
    client, _, _, _ = stack
    expert(client)

    def check_photo(expected):
        host = ok(call(client, 'GET', '/expert/listing', EXPERT))
        listed, = workspace(client)['experts']
        assert host['expert']['photo'] == listed['photo'] == expected
        return host

    check_photo(None)
    empty = ok(call(client, 'GET', '/profile', EXPERT))
    unlisted = ok(call(client, 'PUT', '/profile', EXPERT, edit(empty, photo=portrait(), experiences=[EXPERIENCE])))
    assert unlisted['photo']
    check_photo(None)
    shared = ok(call(client, 'PUT', '/profile', EXPERT, edit(unlisted, discoverable=True)))
    host = check_photo(unlisted['photo'])
    assert workspace(client)['members'] == []
    listing = {'mutation_id': key(), 'expected_version': host['version'], 'bio': 'I review SQL projects.',
               'years_experience': 4, 'skill_ids': ['language.sql']}
    assert call(client, 'PUT', '/expert/listing', EXPERT, {**listing, 'photo': shared['photo']}).status_code == 422
    saved = ok(call(client, 'PUT', '/expert/listing', EXPERT, listing))
    assert saved['expert']['photo'] == shared['photo']
    availability = {'mutation_id': key(), 'expected_version': saved['version'], 'accepting': False, 'weekly': None}
    paused = ok(call(client, 'PUT', '/expert/availability', EXPERT, availability))
    assert paused['expert']['photo'] == shared['photo']
    hidden = ok(call(client, 'PUT', '/profile', EXPERT, edit(shared, discoverable=False)))
    assert hidden['photo'] == shared['photo']
    assert ok(call(client, 'PUT', '/expert/availability', EXPERT, availability))['expert']['photo'] is None
    resume = {**availability, 'mutation_id': key(), 'expected_version': paused['version'], 'accepting': True}
    assert ok(call(client, 'PUT', '/expert/availability', EXPERT, resume))['expert']['photo'] is None
    check_photo(None)
    ok(call(client, 'PUT', '/profile', EXPERT, edit(hidden, discoverable=True, photo=None)))
    check_photo(None)


def test_peer_privacy_and_photo_removal_preserve_saved_experience(stack):
    client, _, _, _ = stack
    empty = ok(call(client, 'GET', '/profile', OTHER))
    details = edit(empty, headline='Developer', experiences=[EXPERIENCE], photo=portrait())
    unlisted = ok(call(client, 'PUT', '/profile', OTHER, details))
    assert workspace(client)['members'] == []
    publish = edit(unlisted, discoverable=True)
    assert call(client, 'PUT', '/profile', OTHER, {**publish, 'adult_attested': False}).status_code == 422
    shared = ok(call(client, 'PUT', '/profile', OTHER, publish))
    card, = workspace(client)['members']
    assert card['photo'] == unlisted['photo']
    request = ok(call(client, 'POST', f"/experts/{card['id']}/connection", body=change()))
    ok(call(client, 'POST', f"/connections/{request['id']}/decision", OTHER, decision(request)))
    assert workspace(client)['connected_members'] == [card]
    hidden = ok(call(client, 'PUT', '/profile', OTHER, edit(shared, discoverable=False)))
    stale = call(client, 'PUT', '/profile', OTHER, edit(shared, photo=None))
    assert (stale.status_code, stale.json()['code']) == (409, 'profile_changed')
    assert ok(call(client, 'GET', '/profile', OTHER)) == hidden
    directory = workspace(client)
    assert directory['members'] == []
    assert directory['connected_members'] == [{**card, 'photo': None, 'headline': '', 'experiences': []}]
    removed = ok(call(client, 'PUT', '/profile', OTHER, edit(hidden, photo=None)))
    assert removed == {**hidden, 'photo': None, 'version': hidden['version'] + 1}
    ok(call(client, 'PUT', '/profile', OTHER, edit(removed, discoverable=True)))
    directory = workspace(client)
    assert directory['members'] == directory['connected_members'] == [{**card, 'photo': None}]


def test_experience_description_round_trips_at_the_unicode_limit(stack):
    client, _, _, _ = stack
    empty = ok(call(client, 'GET', '/profile'))
    long_entry = {**EXPERIENCE, 'description': 'x' * 999 + '\U0001f4bb'}
    saved = ok(call(client, 'PUT', '/profile', body=edit(empty, experiences=[long_entry])))
    too_long = {**long_entry, 'description': long_entry['description'] + 'x'}
    assert call(client, 'PUT', '/profile', body=edit(saved, experiences=[too_long])).status_code == 422
    assert ok(call(client, 'GET', '/profile'))['experiences'] == [long_entry]
