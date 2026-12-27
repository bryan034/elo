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


def test_editor_url_and_waitlist_email_question(monkeypatch):
    from contextlib import nullcontext

    forms = Forms()
    forms.questions[0]['title'] = 'Email?'
    forms.pages[None] = {'responses': [answer('alex@example.test', 11)]}
    monkeypatch.setenv('WAITLIST_FORM_ID', 'https://docs.google.com/forms/d/synthetic/edit#responses')
    monkeypatch.setenv('WAITLIST_SERVICE_ACCOUNT_JSON', json.dumps({'private_key': 'fake\\nkey'}))

    def credentials(info, scopes):
        assert info['private_key'] == 'fake\nkey'
        assert scopes
        return object()

    monkeypatch.setattr('app.clients.waitlist.Credentials.from_service_account_info', credentials)
    monkeypatch.setattr('app.clients.waitlist.AuthorizedSession', lambda *_args, **_kwargs: nullcontext(forms))
    assert list(waitlist()) == ['alex@example.test']
    forms.questions.append({**forms.questions[0], 'title': 'Email'})
    with pytest.raises(HTTPException, match='exactly one'):
        waitlist()


def test_portal_only_forwards_known_waitlist_errors(monkeypatch):
    import httpx
    from admin_portal.reports import profile
    from app.clients.waitlist import WAITLIST_ERRORS

    monkeypatch.setenv('ADMIN_INTERNAL_TOKEN', 'synthetic')
    for message in (WAITLIST_ERRORS['disabled'], 'sensitive provider error'):
        with httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(503, json={'detail': message}))) as client:
            with pytest.raises(HTTPException) as error:
                profile(client, 'requests')
            assert (error.value.detail == message) == (message == WAITLIST_ERRORS['disabled'])
            assert 'sensitive' not in error.value.detail
