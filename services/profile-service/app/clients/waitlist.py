import json
import os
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
    form = session.get(url, params={'fields': 'items(title,questionItem(question(questionId,required,textQuestion)))'},
                       timeout=5)
    form.raise_for_status()
    questions = [item['questionItem']['question'] for item in form.json()['items']
                 if item.get('title', '').strip().casefold() == 'email' and 'questionItem' in item]
    question, = questions
    if not question.get('required') or 'textQuestion' not in question:
        raise ValueError('Expected a required Email question.')
    key = question['questionId']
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
    try:
        form_id = os.environ['WAITLIST_FORM_ID']
        info = json.loads(os.environ['WAITLIST_SERVICE_ACCOUNT_JSON'])
        credentials = Credentials.from_service_account_info(info, scopes=SCOPES)
        with AuthorizedSession(credentials, refresh_timeout=5) as session:
            return read_submissions(session, form_id)
    except (KeyError, TypeError, ValueError, AttributeError, GoogleAuthError, requests.RequestException):
        raise HTTPException(503, 'Cannot verify the waitlist. Check Google Forms access and the Email question.') from None
