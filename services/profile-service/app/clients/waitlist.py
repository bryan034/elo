import json
import os
import re
from dataclasses import dataclass
from datetime import datetime

import requests
from fastapi import HTTPException
from google.auth.exceptions import GoogleAuthError
from google.auth.transport.requests import AuthorizedSession
from google.oauth2.service_account import Credentials
from pydantic import AwareDatetime, BaseModel, Field

from app.core.mail import normalize_email

SCOPES = ('https://www.googleapis.com/auth/forms.body.readonly',
          'https://www.googleapis.com/auth/forms.responses.readonly')


WAITLIST_ERRORS = {
    'id': 'Use the Google Forms editor ID for WAITLIST_FORM_ID in Profile.',
    'missing': 'Profile has no waitlist service account. Set WAITLIST_SERVICE_ACCOUNT_JSON and recreate Profile.',
    'key': 'Profile could not read the waitlist service account key. Check the JSON and private key formatting.',
    'auth': 'Google rejected the waitlist credentials. Check the service account and active key.',
    'disabled': 'Enable the Google Forms API in the service account project, then refresh.',
    'denied': 'Google denied access. Check that the configured service account can read the form and responses.',
    'form': 'Google could not find the waitlist form. Check the editor ID and service account access.',
    'question': 'The waitlist form needs exactly one required text question titled “Email” or “Email?”.',
    'read': 'Could not read all Google Forms responses. Try refreshing in a moment.',
}


class EmailQuestionError(ValueError):
    pass


@dataclass(frozen=True)
class Submission:
    identifier: str
    submitted: datetime


class FormResponse(BaseModel):
    responseId: str
    lastSubmittedTime: AwareDatetime
    answers: dict[str, dict] = Field(default_factory=dict)


class ResponsePage(BaseModel):
    responses: list[FormResponse] = Field(default_factory=list)
    nextPageToken: str = ''


def read_submissions(session, form_id):
    url = 'https://forms.googleapis.com/v1/forms/' + form_id
    form = session.get(url, params={'fields': 'items(title,questionItem)'},
                       timeout=5)
    form.raise_for_status()
    questions = [item['questionItem']['question'] for item in form.json().get('items', [])
                 if item.get('title', '').strip().removesuffix('?').rstrip().casefold() == 'email' and 'questionItem' in item]
    if len(questions) != 1 or not questions[0].get('required') or 'textQuestion' not in questions[0]:
        raise EmailQuestionError
    key = questions[0]['questionId']
    submissions = {}
    seen = set()
    params = {'fields': 'nextPageToken,responses(responseId,lastSubmittedTime,answers)', 'pageSize': 500}
    while True:
        response = session.get(url + '/responses', params=params, timeout=8)
        response.raise_for_status()
        page = ResponsePage.model_validate_json(response.content)
        for row in page.responses:
            values = row.answers.get(key, {}).get('textAnswers', {}).get('answers', [])
            if len(values) != 1 or not isinstance(values[0].get('value'), str) or not row.responseId:
                continue
            try:
                email = normalize_email(values[0]['value'].strip())
            except ValueError:
                continue
            if email not in submissions or row.lastSubmittedTime > submissions[email].submitted:
                submissions[email] = Submission(row.responseId, row.lastSubmittedTime)
        if not page.nextPageToken:
            return submissions
        if page.nextPageToken in seen:
            raise ValueError('Repeated form response page.')
        seen.add(page.nextPageToken)
        params['pageToken'] = page.nextPageToken


def waitlist():
    form_id = os.getenv('WAITLIST_FORM_ID', '').strip()
    editor = re.fullmatch(r'https://docs.google.com/forms/d/([\w-]+)/edit(?:[?#].*)?', form_id)
    if editor:
        form_id = editor[1]
    if not re.fullmatch(r'[a-zA-Z0-9_-]+', form_id):
        raise HTTPException(503, WAITLIST_ERRORS['id'])
    raw = os.getenv('WAITLIST_SERVICE_ACCOUNT_JSON', '').strip()
    if not raw:
        raise HTTPException(503, WAITLIST_ERRORS['missing'])
    try:
        info = json.loads(raw)
        info['private_key'] = info['private_key'].replace('\\n', '\n')
        credentials = Credentials.from_service_account_info(info, scopes=SCOPES)
    except (KeyError, TypeError, ValueError, AttributeError, GoogleAuthError):
        raise HTTPException(503, WAITLIST_ERRORS['key']) from None
    try:
        with AuthorizedSession(credentials, refresh_timeout=5) as session:
            return read_submissions(session, form_id)
    except EmailQuestionError:
        reason = 'question'
    except requests.HTTPError as error:
        reason = {401: 'auth', 403: 'denied', 404: 'form'}.get(error.response.status_code, 'read')
        if reason == 'denied' and b'SERVICE_DISABLED' in error.response.content:
            reason = 'disabled'
    except GoogleAuthError:
        reason = 'auth'
    except (KeyError, TypeError, ValueError, AttributeError, requests.RequestException):
        reason = 'read'
    raise HTTPException(503, WAITLIST_ERRORS[reason])
