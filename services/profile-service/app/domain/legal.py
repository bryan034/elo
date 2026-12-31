from datetime import datetime

PRIVACY_VERSION = "2026-12-25-free-release"
TERMS_VERSION = "2026-12-25-free-release"
OUTDATED_DOCUMENTS = "These documents changed. Reload to read the latest versions."


def is_current(terms_version: str, privacy_version: str) -> bool:
    return (terms_version, privacy_version) == (TERMS_VERSION, PRIVACY_VERSION)


def acceptance(terms_version: str, privacy_version: str, accepted_at: datetime) -> dict:
    return {"terms_version": terms_version, "privacy_version": privacy_version, "accepted_at": accepted_at}


def acceptance_required(account: dict) -> bool:
    stored = account.get("legal")
    return not (stored and is_current(stored.get("terms_version"), stored.get("privacy_version")))
