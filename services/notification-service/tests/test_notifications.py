from datetime import datetime

import pytest

from app.store import OWNER_CAP, Notifications
from tests.conftest import OTHER, OWNER, TOKEN

PREFIX = '/api/v1/notifications'
INTERNAL = '/internal/v1/notifications'


def emit(client, key, account_id=OWNER, **changes):
    return client.post(INTERNAL, headers={'X-Notification-Token': TOKEN}, json={
        'account_id': account_id, 'section': 'roadmap', 'title': f'Update {key}', 'body': 'Open it.',
        'action_label': 'Open', 'link': '/roadmap', 'dedupe_key': key, **changes})


def call(client, method, path='', actor=OWNER):
    return client.request(method, PREFIX + path, headers={'Authorization': f'Bearer {actor}'})


def page(client, actor=OWNER, query=''):
    response = call(client, 'GET', query, actor)
    assert response.status_code == 200, response.text
    return response.json()


def test_event_notices_follow_hosting_across_restarts(stack, monkeypatch):
    client, database = stack

    def restart(environment, switch):
        monkeypatch.setenv('APP_ENV', environment)
        monkeypatch.setenv('ELO_EVENT_HOSTING', switch)
        client.app.state.notifications = Notifications(database)

    restart('development', 'true')
    chat = emit(client, 'chat', section='network', link='/chats-socials').json()
    event = emit(client, 'socials:event:sign-up', section='network', link='/events/community/one').json()
    assert page(client) == {'items': [event, chat], 'unread_count': 2}

    restart('development', 'false')
    assert page(client, query='?limit=1') == {'items': [chat], 'unread_count': 1}
    assert call(client, 'GET', '/unread-count').json() == {'unread_count': 1}
    assert call(client, 'GET', '?before=' + event['id']).status_code == 404
    assert call(client, 'POST', '/' + event['id'] + '/read').status_code == 404
    assert call(client, 'POST', '/read-all').status_code == 204
    assert page(client)['unread_count'] == 0
    assert call(client, 'DELETE', '/' + event['id']).status_code == 204
    assert call(client, 'DELETE', '?section=network').status_code == 204
    assert call(client, 'DELETE').status_code == 204
    assert page(client) == {'items': [], 'unread_count': 0}

    restart('development', 'true')
    assert page(client) == {'items': [event], 'unread_count': 1}
    restart('production', 'true')
    assert page(client) == {'items': [], 'unread_count': 0}
    assert client.delete(INTERNAL + '/account', headers={'Authorization': f'Bearer {OWNER}'}).status_code == 204
    assert database.notifications.count_documents({'owner': OWNER}) == 0


@pytest.mark.parametrize('environment, switch', [
    ('development', 'false'), ('development', 'True'), ('production', 'true'), ('test', 'true'), (None, None),
])
def test_disabled_hosting_ignores_late_event_notices(stack, monkeypatch, environment, switch):
    client, database = stack
    for key, value in [('APP_ENV', environment), ('ELO_EVENT_HOSTING', switch)]:
        if value is None:
            monkeypatch.delenv(key, raising=False)
        else:
            monkeypatch.setenv(key, value)
    client.app.state.notifications = Notifications(database)
    for link in ['/events/community/one', '/events/going']:
        assert emit(client, 'socials:event:paused', section='network', link=link).status_code == 204
    assert database.notifications.count_documents({}) == 0
    assert emit(client, 'direct', section='network', link='/chats-socials').status_code == 201
    assert page(client)['unread_count'] == 1


def test_emitting_is_idempotent_per_owner_and_dedupe_key(stack):
    client, database = stack
    first = emit(client, 'roadmap:week:2', title='  Week 2 is ready ', action_label=None)
    assert first.status_code == 201
    created = first.json()
    assert created['title'] == 'Week 2 is ready' and created['action_label'] is None and created['read_at'] is None
    assert datetime.fromisoformat(created['created_at']).utcoffset().total_seconds() == 0
    repeat = emit(client, 'roadmap:week:2', title='Changed')
    assert repeat.status_code == 200 and repeat.json() == created
    assert emit(client, 'roadmap:week:2', account_id=OTHER).status_code == 201
    assert database.notifications.count_documents({}) == 2
    assert page(client) == {'items': [created], 'unread_count': 1}


def test_invalid_service_messages_are_rejected(stack):
    client, database = stack
    for changes in ({'link': 'https://evil.example'}, {'link': '//evil.example'}, {'title': '  '},
                    {'section': 'billing'}, {'extra': 1}, {'body': 'x' * 401}):
        response = emit(client, 'k', **changes)
        assert response.status_code == 422, changes
        assert response.json()['code'] == 'validation'
    assert database.notifications.count_documents({}) == 0


def test_owners_list_newest_first_with_limit_and_unread_count(stack):
    client, _ = stack
    ids = [emit(client, f'k{index}').json()['id'] for index in range(5)]
    emit(client, 'theirs', account_id=OTHER)
    listed = page(client)
    assert [item['id'] for item in listed['items']] == ids[::-1]
    assert listed['unread_count'] == 5
    assert [item['id'] for item in page(client, query='?limit=2')['items']] == ids[::-1][:2]
    for limit in ('0', '101', 'x'):
        assert call(client, 'GET', f'?limit={limit}').status_code == 422
    assert call(client, 'GET', '/unread-count', OTHER).json() == {'unread_count': 1}


def test_reading_is_owner_scoped_and_idempotent(stack):
    client, _ = stack
    mine = emit(client, 'a').json()['id']
    emit(client, 'b')
    theirs = emit(client, 'c', account_id=OTHER).json()['id']
    for _ in range(2):
        assert call(client, 'POST', f'/{mine}/read').status_code == 204
    read_at = next(item for item in page(client)['items'] if item['id'] == mine)['read_at']
    assert read_at is not None
    assert call(client, 'POST', f'/{mine}/read').status_code == 204
    assert next(item for item in page(client)['items'] if item['id'] == mine)['read_at'] == read_at
    assert call(client, 'GET', '/unread-count').json() == {'unread_count': 1}
    assert call(client, 'POST', f'/{theirs}/read').status_code == 404
    assert call(client, 'POST', '/missing/read').status_code == 404
    assert call(client, 'GET', '/unread-count', OTHER).json() == {'unread_count': 1}
    for _ in range(2):
        assert call(client, 'POST', '/read-all').status_code == 204
    assert call(client, 'GET', '/unread-count').json() == {'unread_count': 0}
    assert call(client, 'GET', '/unread-count', OTHER).json() == {'unread_count': 1}


def test_deleting_and_clearing_by_section(stack):
    client, _ = stack
    roadmap = emit(client, 'a').json()['id']
    emit(client, 'b', section='network', link='/network')
    emit(client, 'c', section='calendar', link='/calendar')
    theirs = emit(client, 'd', account_id=OTHER, section='network').json()['id']
    for _ in range(2):
        assert call(client, 'DELETE', f'/{roadmap}').status_code == 204
    assert call(client, 'DELETE', f'/{theirs}').status_code == 204
    assert [item['section'] for item in page(client)['items']] == ['calendar', 'network']
    assert call(client, 'DELETE', '?section=billing').status_code == 422
    assert call(client, 'DELETE', '?section=network').status_code == 204
    assert [item['section'] for item in page(client)['items']] == ['calendar']
    assert call(client, 'DELETE').status_code == 204
    assert page(client) == {'items': [], 'unread_count': 0}
    assert [item['id'] for item in page(client, OTHER)['items']] == [theirs]


def test_each_owner_keeps_only_the_newest_notifications(stack):
    client, database = stack
    ids = [emit(client, f'k{index}').json()['id'] for index in range(OWNER_CAP + 3)]
    emit(client, 'theirs', account_id=OTHER)
    kept = {row['_id'] for row in database.notifications.find({'owner': OWNER}, {'_id': 1})}
    assert kept == set(ids[3:])
    assert database.notifications.count_documents({'owner': OTHER}) == 1
    assert len(page(client, query='?limit=100')['items']) == 100


def preferences(client, actor=OWNER, **changes):
    method = 'PUT' if changes else 'GET'
    return client.request(method, f'{PREFIX}/preferences', headers={'Authorization': f'Bearer {actor}'},
                          json=changes or None)


def test_preferences_start_on_and_save_per_owner(stack):
    client, database = stack
    every = {'week_ready': True, 'missed_sessions': True, 'pip_replies': True, 'direct_messages': True,
             'message_previews': True, 'coffee_chats': True}
    assert preferences(client).json() == every
    saved = preferences(client, missed_sessions=False, message_previews=False)
    assert saved.status_code == 200 and saved.json() == {**every, 'missed_sessions': False, 'message_previews': False}
    assert preferences(client, OTHER).json() == every
    for body in ({}, {'week_ready': None}, {'week_ready': 'no'}, {'unknown': True}):
        response = client.put(f'{PREFIX}/preferences', headers={'Authorization': f'Bearer {OWNER}'}, json=body)
        assert response.status_code == 422, body


def test_muted_kinds_are_not_stored_and_hidden_previews_drop_the_text(stack):
    client, database = stack
    preferences(client, missed_sessions=False, coffee_chats=False, message_previews=False)
    assert emit(client, 'backlog', kind='missed_sessions').status_code == 204
    assert emit(client, 'chat', kind='chat_accepted', section='network').status_code == 204
    assert emit(client, 'backlog', account_id=OTHER, kind='missed_sessions').status_code == 201
    message = emit(client, 'message', kind='direct_message', section='network', body='Private words')
    assert message.status_code == 201 and message.json()['body'] == 'Open the conversation to read it.'
    assert emit(client, 'week', kind='week_ready').status_code == 201
    assert emit(client, 'untyped').status_code == 201
    assert database.notifications.count_documents({'owner': OWNER}) == 3
    assert emit(client, 'kind', kind='unknown').status_code == 422


def test_account_deletion_erases_preferences(stack):
    client, database = stack
    preferences(client, week_ready=False)
    assert client.delete(f'{INTERNAL}/account', headers={'Authorization': f'Bearer {OWNER}'}).status_code == 204
    assert database.notification_preferences.count_documents({'_id': OWNER}) == 0


def test_older_pages_are_owner_scoped_and_stable_at_the_retention_limit(stack):
    client, database = stack
    first = emit(client, 'one').json()
    foreign = emit(client, 'foreign', OTHER).json()
    row = database.notifications.find_one({'_id': first['id']})
    database.notifications.insert_many([{**row, '_id': f'notice-{i:03}', 'dedupe_key': str(i)}
                                        for i in range(1, OWNER_CAP)])
    assert call(client, 'GET', '?before=' + foreign['id']).status_code == 404
    seen = []
    for _ in range(4):
        query = '?limit=50' + ('&before=' + seen[-1] if seen else '')
        result = page(client, query=query)
        assert result['unread_count'] == OWNER_CAP
        seen.extend(item['id'] for item in result['items'])
    assert len(seen) == len(set(seen)) == OWNER_CAP and foreign['id'] not in seen
    assert call(client, 'POST', '/read-all').status_code == 204
    assert page(client)['unread_count'] == 0 and page(client, OTHER)['unread_count'] == 1
    assert database.notifications.count_documents({'owner': OWNER}) == OWNER_CAP
