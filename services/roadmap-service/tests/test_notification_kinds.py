from app.planning.notices import adviser_reply


def test_adviser_replies_are_sent_as_pip_replies():
    row = {'messages': [{'id': 'op:reply', 'content': 'Here is your plan.'}]}
    notice = adviser_reply('owner', row, 'op')
    assert notice['kind'] == 'pip_reply' and notice['section'] == 'pip_chats'
