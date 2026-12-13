import pytest
from pydantic import ValidationError
from app.core.passwords import meets_password_rules
from app.schemas.accounts import Complete, ResetComplete


@pytest.mark.parametrize('length', [7, 8, 128, 129])
@pytest.mark.parametrize('schema', [Complete, ResetComplete])
def test_password_length_policy_is_consistent_for_access_and_reset(schema, length):
    secret = 'A' * 43
    fields = ({'flow_id': secret, 'attempt_id': secret, 'session_token': secret}
              if schema is Complete else {'challenge_id': secret, 'code': '123456'})
    if 8 <= length <= 128:
        assert schema(**fields, password='x' * length).password == 'x' * length
    else:
        with pytest.raises(ValidationError):
            schema(**fields, password='x' * length)


@pytest.mark.parametrize('password, accepted', [
    ('Abcdef!1', True), ('Abcde f!', True), ('Ébcdefg?', True),
    ('Abc!def', False), ('abcdefg!', False), ('Abcdefg1', False), ('Abcd efgh', False),
])
def test_new_passwords_need_a_capital_and_a_special_character(password, accepted):
    assert meets_password_rules(password) is accepted
