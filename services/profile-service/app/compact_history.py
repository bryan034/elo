"""Preview, back up or remove superseded setup answers and acknowledged retry payloads."""
import argparse
from collections import Counter
import hashlib
import json
import os
import sys

from bson import BSON
from cryptography.fernet import Fernet, InvalidToken
from pymongo import MongoClient
from pymongo.errors import PyMongoError


def candidates(database):
    versions = database.profile_versions
    unfinished = {
        "profile.onboarding_complete": False, "profile.onboarding_completed_at": None,
        "mutation_id": {"$exists": False}, "onboarding_draft": {"$exists": False},
        "profile.weekly_hours": None, "profile.application_date": None,
        "profile.availability_periods": [], "profile.planning_revision": 0,
    }
    previous_owner = boundary = None
    for row in versions.find(unfinished).sort([("owner", 1), ("version", -1)]):
        owner, version = row.get("owner"), row.get("version")
        if not owner or not isinstance(version, int) or row["profile"].get("version") != version:
            continue
        if owner != previous_owner:
            previous_owner = owner
            boundary = versions.find_one({"owner": owner, "profile.onboarding_complete": True},
                                         {"version": 1}, sort=[("version", 1)])
            if not boundary:
                boundary = versions.find_one({"owner": owner}, {"version": 1, "profile.onboarding_complete": 1},
                                             sort=[("version", -1)])
                if not boundary or boundary.get("profile", {}).get("onboarding_complete") is not False:
                    boundary = None
        if boundary:
            if version < boundary["version"]:
                yield "superseded", row
            elif version == boundary["version"]:
                yield "resume", row
    sealed = {"completed": True, "$or": [{"values.skills_profile": {"$exists": True}},
                                        {"declarations": {"$type": "array"}}]}
    for row in database.capability_mutations.find(sealed).sort("_id", 1):
        yield "receipts", row


def inventory(records, backup=None):
    counts = Counter()
    digest = hashlib.sha256()
    for action, row in records:
        counts[action] += 1
        data = BSON.encode({"action": action, "record": row})
        digest.update(data)
        if backup:
            backup(data)
    return {**counts, "digest": digest.hexdigest()}


def compact(database, archive, expected):
    digest = hashlib.sha256()
    for data in archive:
        digest.update(data)
    records = list(candidates(database))
    if digest.hexdigest() != expected or inventory(records)["digest"] != expected:
        raise ValueError("Backup or candidate set changed. Preview again.")
    counts = Counter()
    for action, row in records:
        match = {"_id": row["_id"], "$expr": {"$eq": ["$$ROOT", {"$literal": row}]}}
        if action == "superseded":
            changed = database.profile_versions.delete_one(match).deleted_count
        elif action == "resume":
            changed = database.profile_versions.update_one(match, {"$set": {"onboarding_draft": True}}).modified_count
        else:
            changed = database.capability_mutations.update_one(
                match, {"$unset": {"values": "", "declarations": ""}}).modified_count
        if changed != 1:
            raise ValueError("Concurrent change. Preview again.")
        counts[action] += 1
    return dict(counts)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--backup", action="store_true")
    mode.add_argument("--apply", metavar="PREVIEW_DIGEST")
    args = parser.parse_args()
    if os.environ.get("MONGODB_DATABASE") != "elo_profile":
        parser.error("Run inside the Profile service.")
    try:
        with MongoClient(os.environ["MONGODB_URI"], serverSelectionTimeoutMS=5000) as client:
            database = client.elo_profile
            if args.backup or args.apply:
                cipher = Fernet(sys.stdin.buffer.readline().strip())
                if args.backup:
                    inventory(candidates(database), lambda data: sys.stdout.buffer.write(cipher.encrypt(data) + b"\n"))
                    return
                from app.repositories.profile import ProfileRepository
                if not hasattr(ProfileRepository, "save_progress"):
                    parser.error("Deploy draft support first.")
                archive = (cipher.decrypt(line.strip()) for line in sys.stdin.buffer)
                result = compact(database, archive, args.apply)
            else:
                result = inventory(candidates(database))
                result["completed"] = database.profile_versions.count_documents({"profile.onboarding_complete": True})
                result["incomplete"] = database.profile_versions.count_documents({"profile.onboarding_complete": False})
                current = database.profile_versions.aggregate([
                    {"$sort": {"owner": 1, "version": -1}},
                    {"$group": {"_id": "$owner", "complete": {"$first": "$profile.onboarding_complete"}}},
                    {"$match": {"complete": False}},
                    {"$count": "total"},
                ])
                result["current_incomplete"] = next(current, {"total": 0})["total"]
            print(json.dumps(result))
    except (InvalidToken, ValueError, PyMongoError):
        parser.error("History or backup verification failed. Preview again before retrying.")


if __name__ == "__main__":
    main()
