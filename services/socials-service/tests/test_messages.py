from tests.test_bookings import EXPERT, OPERATOR, OTHER, OWNER, call, expert, key, ok, race, stack
from tests.test_network import CONNECT, change, decision


def command(text='How did you choose your first project?', version=1):
    return {'mutation_id': key(), 'expected_version': version, 'text': text}


def conversations(client, actor=OWNER):
    return ok(call(client, 'GET', '/conversations', actor))


def setup(client):
    expert(client)
    item = ok(call(client, 'POST', CONNECT, body=change()))
    return item, f"/conversations/{item['id']}"


def test_intro_reply_privacy_and_read_receipts(stack):
    client, _, database, upstream = stack
    item, url = setup(client)
    path = url + '/messages'
    assert not conversations(client)
    intro = command()
    first = ok(call(client, 'POST', path, body=intro))
    assert first['mine'] and not first['unread']
    assert ok(call(client, 'POST', path, body=intro)) == first
    assert call(client, 'POST', path, body={**intro, 'text': 'A different message'}).status_code == 409
    assert call(client, 'POST', path, body=command()).status_code == 409
    assert call(client, 'POST', path, EXPERT, command()).status_code == 409
    for actor in (OTHER, OPERATOR):
        assert conversations(client, actor) == []
        assert call(client, 'GET', path, actor).status_code == 404
        assert call(client, 'POST', path, actor, command()).status_code == 404
        assert call(client, 'POST', url + '/read', actor, {'message_ids': [first['id']]}).status_code == 404

    inbox = conversations(client, EXPERT)
    assert inbox == [{**item, 'as_expert': True, 'name': 'Lee', 'unread': True,
                      'latest': {**first, 'mine': False, 'unread': True}}]
    assert ok(call(client, 'GET', path, EXPERT)) == {'messages': [inbox[0]['latest']], 'more': False}
    receipt = {'message_ids': [first['id']]}
    assert ok(call(client, 'POST', url + '/read', OWNER, receipt)) == {'updated': 0}
    assert ok(call(client, 'POST', url + '/read', EXPERT, receipt)) == {'updated': 1}
    assert not conversations(client, EXPERT)[0]['unread']
    ok(call(client, 'POST', f"/connections/{item['id']}/decision", EXPERT, decision(item)))
    answer = ok(call(client, 'POST', path, EXPERT, command('  Pick something you care about.  ', 2)))
    assert answer['text'] == 'Pick something you care about.'
    assert conversations(client)[0]['latest'] == {**answer, 'mine': False, 'unread': True}
    assert conversations(client)[0]['name'] == 'Rao'
    assert conversations(client)[0]['unread']
    assert len(ok(call(client, 'GET', path))['messages']) == 2

    upstream.premium.remove(OWNER)
    assert not conversations(client)
    assert call(client, 'GET', path).status_code == 402
    assert call(client, 'POST', path, body=command(version=2)).status_code == 402
    assert call(client, 'POST', url + '/read', body={'message_ids': [answer['id']]}).status_code == 402
    assert len(conversations(client, EXPERT)) == 1
    database.experts.update_one({'account_id': EXPERT}, {'$set': {'active': False}})
    assert conversations(client, EXPERT) == []
    assert call(client, 'GET', path, EXPERT).status_code == 404
    assert call(client, 'POST', path, EXPERT, command(version=2)).status_code == 404


def test_withdrawn_and_declined_introductions_are_inaccessible(stack):
    client, _, _, _ = stack
    item, url = setup(client)
    path = url + '/messages'
    outcomes = race(*(lambda: call(client, 'POST', path, body=command()) for _ in range(2)))
    assert sorted(result.status_code for result in outcomes) == [200, 409]
    ok(call(client, 'POST', CONNECT, body=change('withdraw', 1)))
    assert call(client, 'GET', path, EXPERT).status_code == 404
    assert not conversations(client, EXPERT)
    again = ok(call(client, 'POST', CONNECT, body=change(version=2)))
    assert ok(call(client, 'GET', path, EXPERT))['messages'] == []
    assert call(client, 'POST', path, body=command()).status_code == 409
    ok(call(client, 'POST', path, body=command('New request', 3)))
    assert conversations(client, EXPERT)[0]['latest']['text'] == 'New request'
    ok(call(client, 'POST', f"/connections/{item['id']}/decision", EXPERT, decision(again, 'decline')))
    assert not conversations(client)
    assert call(client, 'POST', path, body=command(version=4)).status_code == 404


def test_connected_message_validation_retry_and_cursor_pagination(stack):
    client, _, _, _ = stack
    item, url = setup(client)
    path = url + '/messages'
    ok(call(client, 'POST', f"/connections/{item['id']}/decision", EXPERT, decision(item)))
    assert call(client, 'GET', path + '?before=oops').status_code == 422
    for body in [command('  '), command('x' * 2001), {**command(), 'sender': 'expert'}]:
        assert call(client, 'POST', path, body=body).status_code == 422
    body = command('Hello!', 2)
    results = race(*(lambda: ok(call(client, 'POST', path, body=body)) for _ in range(2)))
    assert results[0] == results[1]
    for index in range(40):
        ok(call(client, 'POST', path, body=command(f'Message {index}', 2)))
    page = ok(call(client, 'GET', path, EXPERT))
    assert page['more']
    assert [item['text'] for item in page['messages']] == [f'Message {i}' for i in range(40)]
    older = ok(call(client, 'GET', path + '?before=' + page['messages'][0]['id'], EXPERT))
    assert not older['more'] and [item['text'] for item in older['messages']] == ['Hello!']
    ok(call(client, 'POST', url + '/read', EXPERT, {'message_ids': [msg['id'] for msg in page['messages']]}))
    assert conversations(client, EXPERT)[0]['unread']
    ok(call(client, 'POST', url + '/read', EXPERT, {'message_ids': [older['messages'][0]['id']]}))
    assert not conversations(client, EXPERT)[0]['unread']
