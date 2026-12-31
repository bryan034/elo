import base64
import json
from io import BytesIO
from zipfile import ZipFile

import httpx
import pytest
from elo_shared.runtime import Problem

from app.application_cv import validate_file
from app.greenhouse_applications import GreenhousePost, validate_answers
from app.local_employer import LocalEmployer, outcome
from jobs_fixtures import NOW

POST = GreenhousePost('synthetic-board', 1234)
PDF = b'%PDF-1.7\nSynthetic applicant\n%%EOF'
ANSWERS = {'first_name': 'Jamie', 'last_name': 'Fixture', 'email': 'fixture@example.test', 'question_89': '0'}


def form_data():
    return {'id': 1234, 'internal_job_id': 9999, 'questions': [
        *[{'required': True, 'label': key, 'fields': [{'name': key, 'type': 'input_text'}]}
          for key in ('first_name', 'last_name', 'email')],
        {'required': True, 'label': 'CV', 'fields': [{'name': 'resume', 'type': 'input_file'},
                                                    {'name': 'resume_text', 'type': 'textarea'}]},
        {'required': True, 'label': 'Work eligibility', 'fields': [{'name': 'question_89', 'type': 'multi_value_single_select',
            'values': [{'value': 0, 'label': 'No'}, {'value': 1, 'label': 'Yes'}]}]},
        {'required': False, 'label': 'Optional question', 'fields': [{'name': 'question_90', 'type': 'textarea'}]},
    ]}


def test_offline_greenhouse_form_and_application_wire_format():
    read = POST.form_request()
    assert read.method == 'GET' and 'Authorization' not in read.headers
    assert str(read.url) == 'https://boards-api.greenhouse.io/v1/boards/synthetic-board/jobs/1234?questions=true'
    fields = POST.questions(httpx.Response(200, json=form_data()), NOW)
    assert fields[-2].options[0].value == 0 and fields[-2].options[0].label == 'No'
    request = POST.submission_request(fields, ANSWERS, 'pdf', PDF, 'synthetic-key')
    assert request.method == 'POST' and str(request.url) == 'https://boards-api.greenhouse.io/v1/boards/synthetic-board/jobs/1234'
    assert request.headers['Content-Type'] == 'application/json'
    assert base64.b64decode(request.headers['Authorization'].split(' ')[1]) == b'synthetic-key:'
    assert json.loads(request.content) == {**ANSWERS, 'question_89': 0, 'resume_content_filename': 'CV.pdf',
                                           'resume_content': base64.b64encode(PDF).decode()}
    for key in ('', '  ', 'invalid:key'):
        with pytest.raises(Problem):
            POST.submission_request(fields, ANSWERS, 'pdf', PDF, key)
    for changes in [{'first_name': 'https://example.test'}, {'email': 'spoof'}, {'question_89': '2'},
                    {'question_89': ''}, {'resume_url': 'https://example.test'}, {'question_90': 'a' * 1001}]:
        with pytest.raises(Problem):
            validate_answers(fields, {**ANSWERS, **changes})


def test_unsupported_or_expired_greenhouse_forms_fall_back_without_an_application():
    for board in ('internal', '', '../unsafe', 'bad?x=1'):
        with pytest.raises(Problem):
            GreenhousePost(board, 123).form_request()
    for extra in ({'id': 9999}, {'internal_job_id': None}, {'location_questions': [{'type': 'input_hidden'}]},
                  {'data_compliance': [{'requires_processing_consent': True}]}, {'compliance': [{}]},
                  {'demographic_questions': {'questions': [{}]}}, {'include_ai_disclaimer': True},
                  {'application_deadline': 'invalid'}, {'questions': []}):
        with pytest.raises(Problem) as error:
            POST.questions(httpx.Response(200, json={**form_data(), **extra}), NOW)
        assert error.value.code == 'employer_site_only'
    for field in ({'type': 'input_hidden'}, {'name': 'resume_content'}, {'type': 'multi_value_multi_select'},
                  {'values': [{'label': 'empty', 'value': None}]}, {'values': []}):
        data = form_data()
        data['questions'][-2]['fields'][0].update(field)
        with pytest.raises(Problem):
            POST.questions(httpx.Response(200, json=data), NOW)
    for status, code in [(404, 'posting_closed'), (410, 'posting_closed'), (429, 'form_unavailable'), (503, 'form_unavailable')]:
        with pytest.raises(Problem) as error:
            POST.questions(httpx.Response(status), NOW)
        assert error.value.code == code
    with pytest.raises(Problem) as error:
        POST.questions(httpx.Response(200, json={**form_data(), 'application_deadline': NOW.isoformat()}), NOW)
    assert error.value.code == 'posting_closed'


def test_conservative_response_classification_and_docx_validation():
    employer = LocalEmployer()
    identifier = next(iter(employer.roles))
    request = httpx.Request('POST', 'https://invalid.test')
    assert employer.receive(identifier, request, NOW).status_code == 403
    for response in (httpx.Response(200, json={'ok': True}), httpx.Response(200, text='OK'), httpx.Response(429),
                     httpx.Response(200, json={'test_receipt': 'test-' + '1' * 32, 'posting_id': 'other'}),
                     httpx.Response(503), httpx.Response(302)):
        employer.receive = lambda *_: response
        assert outcome(employer, identifier, request, NOW)['state'] == 'uncertain'
    buffer = BytesIO()
    with ZipFile(buffer, 'w') as archive:
        archive.writestr('[Content_Types].xml', '<Types/>')
        archive.writestr('word/document.xml', '<document/>')
    validate_file('docx', buffer.getvalue())
    for content in (b'PK\x03\x04not-a-document', PDF):
        with pytest.raises(Problem) as error:
            validate_file('docx', content)
        assert error.value.code == 'invalid_cv'
