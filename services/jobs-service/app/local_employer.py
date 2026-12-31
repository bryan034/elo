import base64
import binascii
import json
import re
import secrets
from uuid import uuid4

import httpx
from elo_shared.runtime import Problem

from app.application_cv import validate_file
from app.greenhouse_applications import GreenhousePost, closed, validate_answers
from app.normalise import posting_id
from app.schemas import TestPosting

BOARD = 'elo-local-test'
PRIVACY = 'I consent to this local test employer processing my synthetic answers and CV for this test only.'


def synthetic_email(value):
    return isinstance(value, str) and bool(re.fullmatch(
        r'[^@\s<>]+@(?:[a-z0-9.-]+\.test|example\.(?:org|net|com))', value, re.I))


def prefill(account):
    email = account.get('email', '')
    if not synthetic_email(email):
        return {}
    first, _, last = (account.get('name') or '').strip().partition(' ')
    return {'first_name': first, 'last_name': last.strip(), 'email': email}


def field(name, label, kind='input_text', options=()):
    return {'required': True, 'label': label, 'fields': [
        {'name': name, 'type': kind, 'values': [{'value': key, 'label': text} for key, text in options]}]}


def questions():
    yes_no = [(1, 'Yes'), (0, 'No')]
    return [
        field('first_name', 'First name'),
        field('last_name', 'Last name'),
        field('email', 'Test email address'),
        field('resume', 'CV', 'input_file'),
        field('question_1', 'Are you authorised to work in Singapore?', 'multi_value_single_select', yes_no),
        field('question_2', 'Will you need visa sponsorship?', 'multi_value_single_select', yes_no),
        field('question_3', 'What would you like to learn in this role?', 'textarea'),
        field('question_4', PRIVACY, 'multi_value_single_select', [(1, 'I agree')]),
    ]


def check_test_answers(fields, answers):
    validate_answers(fields, answers)
    if not synthetic_email(answers['email']):
        raise Problem('Use a synthetic email such as applicant@example.test.', 422, 'test_email')


class LocalEmployer:
    def __init__(self):
        self._key = secrets.token_hex(32)
        self.roles = {}
        for number, (title, scenario, excerpt) in enumerate([
            ('Data analyst intern', 'receipt', 'Explore Singapore travel data and build a weekly report.'),
            ('Product design intern', 'decline', 'Test a form rejection without recording an application.'),
            ('Software engineer intern', 'lost_response', 'Test an interrupted response and duplicate protection.'),
        ], start=1):
            identifier = posting_id('test', BOARD, str(number))
            role = TestPosting(id=identifier, company='Orchard Labs (test employer)', title=title, location='Singapore',
                               job_type='internship', excerpt=excerpt, scenario=scenario)
            self.roles[identifier] = (role, GreenhousePost(BOARD, number))

    def posting(self, identifier, now):
        if identifier not in self.roles:
            raise Problem('This test posting is unavailable. Use the employer’s site for live listings.', 404, 'not_found')
        role, _ = self.roles[identifier]
        if role.application_deadline and role.application_deadline <= now:
            raise closed()
        return role

    def form(self, identifier, now):
        role = self.posting(identifier, now)
        _, post = self.roles[identifier]
        request = post.form_request()
        response = httpx.Response(200, request=request, json={
            'id': post.post_id, 'internal_job_id': post.post_id + 100, 'questions': questions(),
            'application_deadline': role.application_deadline.isoformat() if role.application_deadline else None,
        })
        return role, post.questions(response, now)

    def prepare(self, identifier, fields, answers, document, content):
        _, post = self.roles[identifier]
        return post.submission_request(fields, answers, document.file_type, content, self._key)

    def receive(self, identifier, request, now):
        try:
            role, fields = self.form(identifier, now)
        except Problem:
            return httpx.Response(410)
        _, post = self.roles[identifier]
        auth = 'Basic ' + base64.b64encode(f'{self._key}:'.encode()).decode()
        if (request.method != 'POST' or str(request.url) != post.url
                or not secrets.compare_digest(request.headers.get('Authorization', ''), auth)):
            return httpx.Response(403)
        try:
            body = json.loads(request.content)
            if not isinstance(body, dict):
                raise ValueError
            attachment = body.pop('resume_content_filename')
            if attachment not in ('CV.pdf', 'CV.docx'):
                raise ValueError
            data = base64.b64decode(body.pop('resume_content'), validate=True)
            validate_file(attachment.split('.')[1], data)
            for question in fields:
                if question.kind == 'select':
                    if type(body[question.name]) is not int:
                        raise ValueError
                    body[question.name] = str(body[question.name])
            check_test_answers(fields, body)
        except (KeyError, ValueError, TypeError, binascii.Error, Problem):
            return httpx.Response(422)
        if role.scenario == 'decline':
            return httpx.Response(422)
        if role.scenario == 'lost_response':
            raise httpx.ReadTimeout('No local acknowledgement.')
        return httpx.Response(200, json={'posting_id': identifier, 'test_receipt': 'test-' + uuid4().hex})


def outcome(employer, identifier, request, now):
    try:
        response = employer.receive(identifier, request, now)
        if response.status_code in (400, 401, 403, 404, 410, 422):
            return {'state': 'failed', 'recorded_at': now}
        if response.status_code == 200:
            data = response.json()
            receipt = data.get('test_receipt') if isinstance(data, dict) else None
            if (isinstance(receipt, str) and re.fullmatch(r'test-[0-9a-f]{32}', receipt)
                    and data.get('posting_id') == identifier):
                return {'state': 'received', 'receipt_id': receipt, 'recorded_at': now}
    except (httpx.HTTPError, ValueError, RecursionError):
        pass
    return {'state': 'uncertain', 'recorded_at': now}
