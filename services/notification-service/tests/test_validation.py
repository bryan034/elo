import pytest
from pydantic import ValidationError

from app.schemas import NotificationCreate


def command(**changes):
    return {'account_id': 'owner-id', 'section': 'roadmap', 'title': 'Week 2 is ready', 'body': 'Open it to start.',
            'action_label': 'Open roadmap', 'link': '/roadmap?week=2#today', 'dedupe_key': 'roadmap:week:2', **changes}


def test_text_is_trimmed_and_optional_label_may_be_omitted():
    values = command(title='  Week 2 is ready  ', body='  ', link=' /roadmap ', dedupe_key=' key ')
    del values['action_label']
    parsed = NotificationCreate.model_validate(values)
    assert (parsed.title, parsed.body, parsed.action_label, parsed.link, parsed.dedupe_key) == (
        'Week 2 is ready', '', None, '/roadmap', 'key')


@pytest.mark.parametrize('link', [
    'roadmap', '//evil.example', 'https://evil.example/x', 'javascript:alert(1)', '/\\evil.example', '/a\\b',
    '/a b', '/a\tb', '/a\nb', '/a\x00b', '/a\x7fb', '/' + 'a' * 300, '', '   ',
])
def test_links_must_be_in_app_paths(link):
    with pytest.raises(ValidationError):
        NotificationCreate.model_validate(command(link=link))


@pytest.mark.parametrize('changes', [
    {'title': '   '}, {'title': 'x' * 121}, {'body': 'x' * 401}, {'action_label': ''}, {'action_label': 'x' * 41},
    {'section': 'billing'}, {'dedupe_key': ''}, {'dedupe_key': 'x' * 201}, {'account_id': 'not an id'},
    {'unknown': True}, {'body': None},
])
def test_invalid_fields_are_rejected(changes):
    with pytest.raises(ValidationError):
        NotificationCreate.model_validate(command(**changes))


def test_limits_are_inclusive():
    parsed = NotificationCreate.model_validate(command(title='x' * 120, body='x' * 400, action_label='x' * 40,
                                                       link='/' + 'a' * 299, dedupe_key='x' * 200))
    assert len(parsed.link) == 300
