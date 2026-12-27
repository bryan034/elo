"""Synthetic identifiers only; none of these belong to a real person."""
import asyncio
import json

import httpx
import pytest

from elo_shared.model_sdk import async_model_response, sync_model_response
from elo_shared.pii import contains_identity_number, mask_model_payload, mask_text


@pytest.mark.parametrize('text, expected', [
    ('NRIC S1234567D', 'NRIC [NRIC/FIN]'),
    ('NRIC S1234567D 2019', 'NRIC [NRIC/FIN] 2019'),
    ('fin: g 1234567 x.', 'fin: [NRIC/FIN].'),
    ('Email jane.tan+cv@example.test now', 'Email [EMAIL] now'),
    ('Call +65 9123 4567 or 6123-4567 or (65) 8123 4567', 'Call [PHONE] or 6123-4567 or [PHONE]'),
    ('Mobile 91234567.', 'Mobile [PHONE].'),
    ('Tel +1 (415) 555-0100', 'Tel [PHONE]'),
    ('Card 4111 1111 1111 1111', 'Card [CARD NUMBER]'),
    ('Date of birth: 1 Jan 2000', 'Date of birth: [DATE OF BIRTH]'),
    ('DOB 2000-01-31', 'DOB [DATE OF BIRTH]'),
    ('Passport No: K1234567A', 'Passport No: [PASSPORT NUMBER]'),
    ('Blk 123A Example Ave 3 #12-345 Singapore 123456', 'Blk [ADDRESS] [UNIT] [POSTAL CODE]'),
    ('10 Example Street', '[ADDRESS]'),
    ('Blk 45 near the station', '[BLOCK] near the station'),
])
def test_masks_personal_identifiers(text, expected):
    assert mask_text(text) == expected
    assert mask_text(expected) == expected


@pytest.mark.parametrize('text', [
    'Salary SGD 8000-9000 a month, 2019 - 2023, 3 years',
    'Grew revenue by 45% to $8000 9000 in Q3',
    'See https://jobs.example.test/role/91234567?ref=S1234567D and job-91234567',
    'Order 1234 5678 9012 3456 failed the checksum',
    'Python, SQL, Tableau; led a team of 12 across 3 markets',
])
def test_keeps_ordinary_work_text(text):
    assert mask_text(text) == text


def test_identity_numbers_are_detected_case_insensitively():
    assert contains_identity_number('Identity t0123456z')
    assert not contains_identity_number('Course CS1234567 and code AS1234567DX')


def test_payload_masks_only_content_fields():
    payload = {'model': 'S1234567D', 'response_format': {'description': 'Email a@b.test'},
               'messages': [{'role': 'user', 'content': 'Reach me at a@b.test'}],
               'input': [{'content': [{'type': 'input_json', 'data': {'phone': '+65 9123 4567', 'count': 3}}]}],
               'instructions': 'NRIC S1234567D'}
    masked = mask_model_payload(payload)
    assert masked['model'] == 'S1234567D' and masked['response_format'] == payload['response_format']
    assert masked['messages'][0]['content'] == 'Reach me at [EMAIL]'
    assert masked['input'][0]['content'][0]['data'] == {'phone': '[PHONE]', 'count': 3}
    assert masked['instructions'] == 'NRIC [NRIC/FIN]'


@pytest.mark.parametrize('asynchronous', [False, True])
def test_model_transport_never_sends_identifiers(asynchronous):
    sent = []
    def handler(request):
        sent.append(json.loads(request.content))
        return httpx.Response(200, json={'choices': [{'finish_reason': 'stop', 'message': {'content': '{}'}}]})
    payload = {'model': 'synthetic-model', 'messages': [{'role': 'user', 'content': 'I am S1234567D, a@b.test'}]}
    base = 'https://provider.example.test/v1'
    if asynchronous:
        async def run():
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
                async with async_model_response(http, base, 'synthetic-secret', 12, payload) as response:
                    await response.aread()
        asyncio.run(run())
    else:
        with httpx.Client(transport=httpx.MockTransport(handler)) as http:
            with sync_model_response(http, base, 'synthetic-secret', 12, payload) as response:
                response.read()
    assert sent == [{'model': 'synthetic-model', 'messages': [{'role': 'user', 'content': 'I am [NRIC/FIN], [EMAIL]'}]}]
    assert payload['messages'][0]['content'] == 'I am S1234567D, a@b.test'


@pytest.mark.parametrize('identifier', [
    '80323588-adc2-53a8-868d-0c7330e1bd6a',
    '91234567-face-4abc-9def-0123456789ab',
])
def test_model_payload_keeps_question_ids_and_masks_adjacent_phone_numbers(identifier):
    question = {'active_question': {'id': identifier}, 'message': 'Call 80323588 or 91234567.'}
    payload = {'messages': [{'role': 'user', 'content': json.dumps(question)}], 'input': question}
    masked = mask_model_payload(payload)
    expected = {'active_question': {'id': identifier}, 'message': 'Call [PHONE] or [PHONE].'}
    assert json.loads(masked['messages'][0]['content']) == expected
    assert masked['input'] == expected
    assert mask_text('Call 80323588-abcd') == 'Call [PHONE]-abcd'
