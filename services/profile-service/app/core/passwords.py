from argon2 import PasswordHasher
from argon2.exceptions import VerificationError, InvalidHashError

hasher = PasswordHasher(time_cost=2, memory_cost=19456, parallelism=1)
_dummy_hash = hasher.hash('synthetic-timing-only-not-an-account-password')


PASSWORD_RULES = 'Use at least 8 characters, with 1 capital letter and 1 special character.'


def meets_password_rules(password):
    return (len(password) >= 8 and any(char.isupper() for char in password)
            and any(not char.isalnum() and not char.isspace() for char in password))


def password_matches(encoded, password):
    try:
        return hasher.verify(encoded or _dummy_hash, password) and bool(encoded)
    except (VerificationError, InvalidHashError):
        return False
