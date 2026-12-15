from tests.conftest import OTHER, OWNER, TOKEN

INTERNAL = '/internal/v1/notifications'


def test_account_deletion_erases_only_the_owner_and_can_repeat(stack):
    client, database = stack
    for account_id, key in ((OWNER, 'a'), (OWNER, 'b'), (OTHER, 'a')):
        response = client.post(INTERNAL, headers={'X-Notification-Token': TOKEN}, json={
            'account_id': account_id, 'section': 'network', 'title': 'New message', 'body': '',
            'link': '/network', 'dedupe_key': key})
        assert response.status_code == 201
    for _ in range(2):
        assert client.delete(f'{INTERNAL}/account', headers={'Authorization': f'Bearer {OWNER}'}).status_code == 204
    assert database.notifications.count_documents({'owner': OWNER}) == 0
    assert database.notifications.count_documents({'owner': OTHER}) == 1
