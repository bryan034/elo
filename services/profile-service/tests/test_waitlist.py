import json

import pytest
import requests
from fastapi import HTTPException

from app.clients.waitlist import read_submissions, waitlist


class Forms:
    def __init__(self):
        self.questions = [{'title': 'Email', 'questionItem': {'question': {
            'questionId': 'contact', 'textQuestion': {}, 'required': True}}}]
        self.pages = {}

    def get(self, url, params, timeout):
        assert timeout <= 8
        if url.endswith('/responses'):
            body = self.pages[params.get('pageToken')]
        else:
            assert url == 'https://forms.googleapis.com/v1/forms/synthetic'
            body = {'items': self.questions}
        response = requests.Response()
        response.status_code = 200 if body is not None else 503
        response._content = json.dumps(body).encode()
        return response


def answer(email, day, field='contact'):
    return {'responseId': str(day), 'lastSubmittedTime': f'2026-12-{day}T02:00:00Z',
            'answers': {field: {'textAnswers': {'answers': [{'value': email}]}}}}


def test_only_latest_submitted_email_answer_matches_across_all_pages():
    forms = Forms()
    forms.pages = {None: {'nextPageToken': 'next', 'responses': [
        answer('alex@example.test', 11), answer('other@example.test', 12, 'feedback')]},
        'next': {'responses': [answer(' ALEX@example.test ', 13), answer('bad', 14)]}}
    result = read_submissions(forms, 'synthetic')
    assert list(result) == ['alex@example.test']
    assert result['alex@example.test'].identifier == '13'
    forms.pages['next'] = None
    with pytest.raises(requests.HTTPError):
        read_submissions(forms, 'synthetic')
    forms.questions *= 2
    with pytest.raises(ValueError):
        read_submissions(forms, 'synthetic')


def test_unconfigured_forms_cannot_grant(monkeypatch):
    monkeypatch.delenv('WAITLIST_SERVICE_ACCOUNT_JSON', raising=False)
    with pytest.raises(HTTPException) as caught:
        waitlist()
    assert caught.value.status_code == 503
