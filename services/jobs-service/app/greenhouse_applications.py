import base64
import re
from dataclasses import dataclass

import httpx
from elo_shared.runtime import Problem
from pydantic import ValidationError

from app.application_cv import validate_file
from app.normalise import plain_text, timestamp
from app.schemas import AnswerOption, ApplicationQuestion

CONTACT_FIELDS = {'first_name', 'last_name', 'email', 'phone'}
FIELD_TYPES = {'input_text': 'text', 'textarea': 'textarea', 'multi_value_single_select': 'select'}


def unsupported():
    return Problem('This form needs the employer’s site. No application was sent.', 409, 'employer_site_only')


def closed():
    return Problem('This posting is closed. No application was sent.', 409, 'posting_closed')


def validate_answers(questions, answers):
    if answers.keys() - {question.name for question in questions}:
        raise Problem('Use only the questions on this form.', 422, 'invalid_answers')
    fields = {}
    for question in questions:
        value = answers.get(question.name, '')
        if not value and not question.required:
            continue
        valid = (isinstance(value, str) and value.strip() and len(value) <= question.max_length
                 and not re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]', value))
        if question.kind != 'textarea':
            valid = valid and '\n' not in value and '\r' not in value
        if question.kind == 'select':
            valid = valid and any(str(option.value) == value for option in question.options)
        if question.name == 'email':
            valid = valid and re.fullmatch(r'[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+', value)
        if question.name in {'first_name', 'last_name', 'phone'}:
            valid = valid and not re.search(r'(?:https?://|www\.|[\w-]+\.[a-z]{2,}\b)', value, re.I)
        if not valid:
            raise Problem('Complete all required fields using the choices shown.', 422, 'invalid_answers')
        fields[question.name] = int(value) if question.kind == 'select' else value
    return fields


def parse_question(question):
    fields = question['fields']
    if not isinstance(fields, list) or not fields or type(question['required']) is not bool:
        raise unsupported()
    field = fields[0]
    name = field['name']
    if name == 'resume' and field['type'] == 'input_file':
        if len(fields) == 1 or (len(fields) == 2 and fields[1]['name'] == 'resume_text' and fields[1]['type'] == 'textarea'):
            return None
        raise unsupported()
    if len(fields) != 1 or (name not in CONTACT_FIELDS and not re.fullmatch(r'question_[0-9]{1,20}', name)):
        raise unsupported()
    kind = FIELD_TYPES[field['type']]
    if name in CONTACT_FIELDS and kind != 'text':
        raise unsupported()
    label = plain_text(question['label'])
    if not label or len(label) > 500 or question.get('description'):
        raise unsupported()
    options = []
    if kind == 'select':
        values = field['values']
        if not isinstance(values, list) or not 0 < len(values) <= 100:
            raise unsupported()
        for value in values:
            text = plain_text(value['label'])
            if not text or len(text) > 255 or type(value['value']) is not int:
                raise unsupported()
            options.append(AnswerOption(value=value['value'], label=text))
        if len({option.value for option in options}) != len(options):
            raise unsupported()
    return ApplicationQuestion(name=name, label=label, kind='email' if name == 'email' else kind,
                               required=question['required'] or name in {'first_name', 'last_name', 'email'},
                               options=options, max_length=1000 if kind == 'textarea' else 255)


@dataclass(frozen=True)
class GreenhousePost:
    board: str
    post_id: int

    @property
    def url(self):
        if (not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', self.board) or self.board == 'internal'
                or type(self.post_id) is not int or self.post_id < 1):
            raise unsupported()
        return f'https://boards-api.greenhouse.io/v1/boards/{self.board}/jobs/{self.post_id}'

    def form_request(self):
        return httpx.Request('GET', self.url, params={'questions': 'true'})

    def questions(self, response, now):
        if response.status_code in (404, 410):
            raise closed()
        if response.status_code != 200:
            raise Problem('The application form is unavailable. Try again later.', 503, 'form_unavailable')
        try:
            data = response.json()
            if (data['id'] != self.post_id or type(data['id']) is not int or not data.get('internal_job_id')
                    or any(data.get(key) for key in ('location_questions', 'compliance', 'demographic_questions',
                                                     'data_compliance', 'include_ai_disclaimer', 'ai_disclaimer'))
                    or not isinstance(data['questions'], list) or not 1 <= len(data['questions']) <= 33):
                raise unsupported()
            if data.get('application_deadline') is not None:
                deadline = timestamp(data['application_deadline'])
                if not deadline:
                    raise unsupported()
                if deadline <= now:
                    raise closed()
            fields = [parse_question(question) for question in data['questions']]
            names = {field.name for field in fields if field}
            if (fields.count(None) != 1 or len(names) != len(fields) - 1
                    or not {'first_name', 'last_name', 'email'}.issubset(names)):
                raise unsupported()
            return [field for field in fields if field]
        except (ValueError, ValidationError, KeyError, TypeError, AttributeError, RecursionError):
            raise unsupported() from None

    def submission_request(self, questions, answers, file_type, content, api_key):
        if not api_key or not api_key.strip() or ':' in api_key:
            raise unsupported()
        fields = validate_answers(questions, answers)
        validate_file(file_type, content)
        auth = base64.b64encode(f'{api_key}:'.encode()).decode()
        return httpx.Request('POST', self.url, headers={'Authorization': f'Basic {auth}'}, json={
            **fields, 'resume_content': base64.b64encode(content).decode(), 'resume_content_filename': f'CV.{file_type}',
        })
