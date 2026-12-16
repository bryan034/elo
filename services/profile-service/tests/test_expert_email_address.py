import pytest
from fastapi import HTTPException

from app.core.mail import normalize_work_email


@pytest.mark.parametrize('value', ['Person@Gmail.com', ' someone@outlook.com ', 'a@employer.example'])
def test_personal_and_employer_addresses_are_accepted(value):
    assert normalize_work_email(value) == value.strip().casefold()


@pytest.mark.parametrize('value', ['not-an-email', 'a@', ''])
def test_malformed_addresses_are_rejected(value):
    with pytest.raises(HTTPException) as caught:
        normalize_work_email(value)
    assert caught.value.status_code == 422
