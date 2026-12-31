import hashlib
import json
from pymongo import DESCENDING
from app.domain.planning import revise_period
from app.domain.errors import ProfileValidationError
from pymongo.errors import DuplicateKeyError
from app.domain.profile import revise_profile, complete_onboarding
from app.schemas.profile import ProfilePatch


class VersionConflict(Exception):
    pass


class MutationConflict(Exception):
    pass


class ProfileRepository:
    """One history slot per save. The nested profile revision also advances on draft edits."""
    def __init__(self, database):
        self.collection = database.profile_versions
        self.receipts = database.profile_mutations
        self.receipts.create_index([("owner", 1), ("mutation_id", 1)], unique=True)
        self.collection.create_index([("owner", 1), ("mutation_id", 1)], unique=True,
                                     partialFilterExpression={"mutation_id": {"$type": "string"}})
        self.collection.create_index([("owner", 1), ("version", DESCENDING)], unique=True)
        self.collection.create_index([("owner", 1), ("profile.version", 1)])

    @staticmethod
    def unpack(doc):
        return doc["profile"] if doc else None

    def latest(self, owner: str):
        return self.collection.find_one({"owner": owner}, sort=[("version", DESCENDING)])

    def current(self, owner: str):
        return self.unpack(self.latest(owner))

    def version(self, owner: str, version: int):
        return self.unpack(self.collection.find_one({"owner": owner, "profile.version": version,
                                                     "onboarding_draft": {"$ne": True}}))

    @staticmethod
    def fingerprint(operation, data):
        return hashlib.sha256(json.dumps({"operation": operation, "data": data}, sort_keys=True, separators=(",", ":")).encode()).hexdigest()

    def claim(self, owner, mutation_id, fingerprint):
        if not mutation_id:
            return
        try:
            self.receipts.insert_one({"owner": owner, "mutation_id": mutation_id,
                                      "fingerprint": fingerprint, "completed_noop": False})
        except DuplicateKeyError:
            receipt = self.receipts.find_one({"owner": owner, "mutation_id": mutation_id})
            if receipt["fingerprint"] != fingerprint:
                raise MutationConflict

    def replay(self, owner, mutation_id, fingerprint):
        if mutation_id is None:
            return None
        committed = self.collection.find_one({"owner": owner, "mutation_id": mutation_id})
        receipt = self.receipts.find_one({"owner": owner, "mutation_id": mutation_id})
        if any(record and record["fingerprint"] != fingerprint for record in (committed, receipt)):
            raise MutationConflict
        if committed or (receipt and receipt.get("completed_noop")):
            return self.current(owner)
        return None

    def mutate(self, owner, expected_version, transform, mutation_id=None, fingerprint=None, *, onboarding_draft=False):
        replayed = self.replay(owner, mutation_id, fingerprint)
        if replayed is not None:
            return replayed
        latest = self.latest(owner)
        previous = self.unpack(latest)
        if (previous or {}).get("version", 0) != expected_version:
            replayed = self.replay(owner, mutation_id, fingerprint)
            if replayed is not None:
                return replayed
            raise VersionConflict
        if onboarding_draft and (previous or {}).get("onboarding_complete"):
            raise VersionConflict
        profile = transform(previous)
        self.claim(owner, mutation_id, fingerprint)
        if previous == profile:
            if mutation_id:
                self.receipts.update_one({"owner": owner, "mutation_id": mutation_id},
                                         {"$set": {"completed_noop": True}})
            return profile
        profile["version"] = expected_version + 1
        replacing = (latest or {}).get("onboarding_draft") is True
        version = (latest or {}).get("version", 0)
        document = {"owner": owner, "version": version if replacing else version + 1, "profile": profile}
        if onboarding_draft:
            document["onboarding_draft"] = True
        elif replacing and profile.get("onboarding_complete"):
            document["updated_at"] = profile["onboarding_completed_at"]
        if mutation_id:
            document.update(mutation_id=mutation_id, fingerprint=fingerprint)
        try:
            if replacing:
                draft = {"_id": latest["_id"], "owner": owner, "onboarding_draft": True,
                         "profile.version": expected_version}
                if not self.collection.replace_one(draft, document).matched_count:
                    raise VersionConflict
            else:
                self.collection.insert_one(document)
        except (DuplicateKeyError, VersionConflict) as exc:
            replayed = self.replay(owner, mutation_id, fingerprint)
            if replayed is not None:
                return replayed
            raise VersionConflict from exc
        return profile

    def save_progress(self, owner: str, patch: ProfilePatch):
        return self.mutate(owner, patch.expected_version, lambda old: revise_profile(old, patch), onboarding_draft=True)

    def update(self, owner: str, patch: ProfilePatch, mutation_id=None):
        fingerprint = self.fingerprint("profile", patch.model_dump(mode="json", exclude_unset=True))
        return self.mutate(owner, patch.expected_version, lambda old: revise_profile(old, patch), mutation_id, fingerprint)

    def change_period(self, owner, operation, identifier, expected_version, changes, mutation_id):
        fingerprint = self.fingerprint(operation, {"period_id": identifier, "expected_version": expected_version, **changes})
        def transform(previous):
            if previous is None:
                raise ProfileValidationError("weekly_hours", "Save your normal weekly availability before managing periods.")
            return revise_period(previous, operation, identifier, changes)
        return self.mutate(owner, expected_version, transform, mutation_id, fingerprint)

    def finish_onboarding(self, owner, patch, mutation_id):
        fingerprint = self.fingerprint("onboarding", patch.model_dump(mode="json", exclude_unset=True))
        return self.mutate(owner, patch.expected_version, lambda previous: complete_onboarding(previous, patch), mutation_id, fingerprint)
