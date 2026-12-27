import os
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
import pytest
from pymongo import MongoClient
from app.repositories.profile import ProfileRepository, VersionConflict
from app.schemas.profile import ProfilePatch

pytestmark = pytest.mark.skipif(not os.getenv("MONGODB_TEST_URI"), reason="Set MONGODB_TEST_URI for real MongoDB integration tests")


def test_real_mongodb_roundtrip_concurrency_and_restart():
    client = MongoClient(os.environ["MONGODB_TEST_URI"], serverSelectionTimeoutMS=5000)
    name = "elo_test_" + uuid4().hex
    try:
        repo = ProfileRepository(client[name])
        patch = ProfilePatch(expected_version=0, occupational_status="student", school_category="university")
        def save(_):
            try:
                return repo.update("alice", patch)["version"]
            except VersionConflict:
                return "conflict"
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(save, range(2)))
        assert sorted(map(str, results)) == ["1", "conflict"]
        restored = ProfileRepository(client[name])
        assert restored.current("alice")["school_category"] == "university"
        assert restored.current("bob") is None
        restored.update("alice", ProfilePatch(expected_version=1, occupational_status="employed", school_category=None))
        assert restored.version("alice", 1)["education_context"] == "current"
        assert restored.current("alice")["education_context"] == "last"
        assert restored.current("alice")["education_review_required"]
        restored.update("alice", ProfilePatch(expected_version=2, school_category="university", education={
            "institution": {"kind": "custom", "name": "International Test University"},
            "course": "Design & Computing",
        }))
        separate_client = MongoClient(os.environ["MONGODB_TEST_URI"], serverSelectionTimeoutMS=5000)
        try:
            reconnected = ProfileRepository(separate_client[name])
            latest = reconnected.current("alice")
            assert latest["education"]["institution"]["name"] == "International Test University"
            assert latest["education"]["course"] == "Design & Computing"
            assert latest["education"]["context"] == "last"
            assert reconnected.version("alice", 1)["education"]["institution"] is None
        finally:
            separate_client.close()
    finally:
        client.drop_database(name)
        client.close()


def test_real_planning_atomicity_replay_and_reconnect():
    from app.repositories.profile import MutationConflict
    from datetime import timedelta
    from app.domain.planning import today_in
    client=MongoClient(os.environ['MONGODB_TEST_URI'],serverSelectionTimeoutMS=5000)
    name='elo_test_'+uuid4().hex
    try:
        repo=ProfileRepository(client[name])
        repo.update('alice',ProfilePatch(expected_version=0,occupational_status='employed'))
        repo.update('alice',ProfilePatch(expected_version=1,weekly_hours=14),'base')
        day=(today_in('Asia/Singapore')+timedelta(days=2)).isoformat()
        changes={'start_date':day,'end_date':day,'weekly_hours':7}
        def add(index):
            try:
                return repo.change_period('alice','add',None,2,changes,'add-'+str(index))['version']
            except VersionConflict:
                return 'conflict'
        with ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(add,range(2)))
        assert sorted(map(str,results))==['3','conflict']
        latest=repo.current('alice');row=latest['availability_periods'][0]
        winner=results.index(3)
        assert repo.change_period('alice','add',None,2,changes,'add-'+str(winner))==latest
        with pytest.raises(MutationConflict):
            repo.change_period('alice','add',None,2,{**changes,'weekly_hours':0},'add-'+str(winner))
        unchanged=repo.update('alice',ProfilePatch(expected_version=3,weekly_hours=14),'noop')
        assert unchanged['version']==3
        assert client[name].profile_versions.count_documents({'owner':'alice'})==3
        newer=repo.update('alice',ProfilePatch(expected_version=3,weekly_hours=15),'newbase')
        assert repo.update('alice',ProfilePatch(expected_version=3,weekly_hours=14),'noop')==newer
        deleted=repo.change_period('alice','delete',row['id'],4,{},'delete')
        assert deleted['availability_periods']==[]
        assert repo.change_period('alice','delete',row['id'],4,{},'delete')==deleted
        assert repo.change_period('alice','delete',row['id'],5,{},'delete-again')['version']==5
        separate=MongoClient(os.environ['MONGODB_TEST_URI'])
        try:
            restored=ProfileRepository(separate[name])
            assert restored.current('alice')==deleted
            assert restored.version('alice',3)['availability_periods']==[row]
            assert restored.current('bob') is None
            assert restored.version('bob',3) is None
        finally:
            separate.close()
    finally:
        client.drop_database(name);client.close()


def test_real_planning_duplicate_submission_and_base_period_race():
    from datetime import timedelta
    from app.domain.planning import today_in, planning_inputs
    client=MongoClient(os.environ['MONGODB_TEST_URI'],serverSelectionTimeoutMS=5000)
    name='elo_test_'+uuid4().hex
    try:
        repo=ProfileRepository(client[name])
        repo.update('alice',ProfilePatch(expected_version=0,occupational_status='employed'))
        repo.update('alice',ProfilePatch(expected_version=1,weekly_hours=14),'base')
        day=(today_in('Asia/Singapore')+timedelta(days=1)).isoformat()
        changes={'start_date':day,'end_date':day,'weekly_hours':7}
        with ThreadPoolExecutor(max_workers=2) as pool:
            result=list(pool.map(lambda _:repo.change_period('alice','add',None,2,changes,'same-key'),range(2)))
        assert [r['version'] for r in result]==[3,3]
        assert len(repo.current('alice')['availability_periods'])==1
        def competing(kind):
            try:
                if kind=='base':return repo.update('alice',ProfilePatch(expected_version=3,weekly_hours=6),'lower')['version']
                return repo.change_period('alice','edit',result[0]['availability_periods'][0]['id'],3,{'weekly_hours':5},'edit')['version']
            except VersionConflict:return 'conflict'
        with ThreadPoolExecutor(max_workers=2) as pool:
            result=list(pool.map(competing,['base','period']))
        assert sorted(map(str,result))==['4','conflict']
        latest=repo.current('alice')
        issues=planning_inputs(latest,'Asia/Singapore')['issues']
        conflicts=[i for i in issues if i['field']=='availability_periods']
        assert bool(conflicts)==(latest['weekly_hours']==6)
    finally:
        client.drop_database(name);client.close()


def test_real_reused_key_cannot_race_a_noop_and_changed_save():
    from app.repositories.profile import MutationConflict
    client=MongoClient(os.environ['MONGODB_TEST_URI'],serverSelectionTimeoutMS=5000)
    name='elo_test_'+uuid4().hex
    try:
        repo=ProfileRepository(client[name])
        repo.update('alice',ProfilePatch(expected_version=0,occupational_status='employed'))
        repo.update('alice',ProfilePatch(expected_version=1,weekly_hours=14),'base')
        def competing(hours):
            try:
                repo.update('alice',ProfilePatch(expected_version=2,weekly_hours=hours),'reused-key')
                return 'success'
            except MutationConflict:return 'key conflict'
        with ThreadPoolExecutor(max_workers=2) as pool:
            result=list(pool.map(competing,[14,15]))
        assert sorted(result)==['key conflict','success']
        assert repo.current('alice')['version'] in (2,3)
    finally:
        client.drop_database(name);client.close()


@pytest.fixture
def profiles():
    with MongoClient(os.environ["MONGODB_TEST_URI"], serverSelectionTimeoutMS=5000) as client:
        database = client["elo_test_" + uuid4().hex]
        try:
            yield ProfileRepository(database)
        finally:
            client.drop_database(database.name)


def admin_history(profiles):
    from types import SimpleNamespace
    from app.repositories.admin_records import profile_records
    data = SimpleNamespace(accounts=profiles.collection.database.accounts)
    return profile_records(data, {"owner": "alice"}, SimpleNamespace(section="profile", offset=0))


def test_setup_resumes_one_draft_and_publishes_one_profile_before_later_edits(profiles):
    from fastapi.testclient import TestClient
    from app.core.auth import current_owner
    from app.main import create_app

    app = create_app(profiles)
    app.dependency_overrides[current_owner] = lambda: "alice"
    base = "/api/v1/profile"
    progress = base + "?onboarding_draft=true"
    finish = base + "/onboarding/complete"
    key = {"Idempotency-Key": "finish"}
    with TestClient(app) as client:
        assert client.patch(progress, json={"expected_version": 0, "occupational_status": "student",
                                            "school_category": "university"}).status_code == 200
        draft = profiles.latest("alice")
        assert client.patch(progress, json={"expected_version": 1, "education": {
            "institution": {"kind": "custom", "name": "Synthetic University"}}}).status_code == 200
        app.state.repository = ProfileRepository(profiles.collection.database)
        resumed = client.get(base).json()
        assert resumed["version"] == 2 and resumed["education"]["institution"]["name"] == "Synthetic University"
        assert client.get(base + "/versions/2").status_code == 404
        assert client.post(finish, headers=key, json={"expected_version": 2, "education": {"course": "Math"}}).status_code == 422
        assert client.patch(progress, json={"expected_version": 2, "weekly_hours": 5}).status_code == 422
        assert admin_history(profiles).total == 0 and profiles.collection.count_documents({}) == 1

        body = {"expected_version": 2, "education": {"study_year": 1, "course": "Math"}}
        saved = client.post(finish, headers=key, json=body).json()
        assert saved["version"] == 3 and saved["onboarding_complete"]
        assert profiles.latest("alice")["_id"] == draft["_id"]
        assert profiles.collection.count_documents({}) == 1
        page = admin_history(profiles)
        assert page.total == 1 and page.rows[0]["version"] == 1
        assert page.rows[0]["updated_at"] == saved["onboarding_completed_at"]
        assert client.patch(progress, json={"expected_version": 3, "education": {"study_year": 2}}).status_code == 409
        change = {"expected_version": 3, "education": {"study_year": 2, "course": "Physics"}}
        edited = client.patch(base, json=change).json()
        assert edited["version"] == 4 and edited["current_study_year"] == 2
        assert client.patch(base, json={**change, "expected_version": 4}).json() == edited
        assert client.post(finish, headers=key, json=body).json() == edited
        assert client.get(base + "/versions/3").json() == saved
        assert client.get(base + "/versions/4").json() == edited
        assert profiles.collection.count_documents({}) == 2
        assert [(row["version"], row["profile.education.course"]) for row in admin_history(profiles).rows] == [(2, "Physics"), (1, "Math")]


def test_concurrent_setup_edits_and_completion_cannot_replace_a_newer_answer(profiles, monkeypatch):
    from threading import Barrier
    profiles.save_progress("alice", ProfilePatch(expected_version=0, occupational_status="national_service"))
    original = profiles.collection.replace_one
    barrier = Barrier(2, timeout=5)
    def together(*args, **kwargs):
        barrier.wait()
        return original(*args, **kwargs)
    monkeypatch.setattr(profiles.collection, "replace_one", together)
    def save(finish):
        try:
            if finish:
                return profiles.finish_onboarding("alice", ProfilePatch(expected_version=1, no_previous_education=True), "finish")
            return profiles.save_progress("alice", ProfilePatch(expected_version=1, school_category="university"))
        except VersionConflict:
            return None
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(save, [True, False]))
    assert results.count(None) == 1
    assert profiles.current("alice") == next(result for result in results if result)
    assert profiles.current("alice")["version"] == 2
    assert profiles.collection.count_documents({}) == 1


def test_earlier_setup_answers_remain_readable_but_do_not_fill_admin_history(profiles):
    profiles.update("alice", ProfilePatch(expected_version=0, occupational_status="national_service"))
    profiles.update("alice", ProfilePatch(expected_version=1, no_previous_education=True))
    patch = ProfilePatch(expected_version=2, no_previous_education=True)
    completed = profiles.finish_onboarding("alice", patch, "original")
    profiles.update("alice", ProfilePatch(expected_version=3, weekly_hours=10), "hours")
    profiles.finish_onboarding("bob", ProfilePatch(expected_version=0, occupational_status="national_service",
                                                 no_previous_education=True), "original")
    page = admin_history(profiles)
    assert page.total == 2 and [row["version"] for row in page.rows] == [4, 3]
    assert profiles.version("alice", 1)["onboarding_complete"] is False
    assert profiles.version("alice", 3) == completed
    assert profiles.collection.count_documents({"owner": "alice"}) == 4


def test_admin_directory_filters_before_pagination(monkeypatch):
    from datetime import datetime, timedelta, timezone
    from types import SimpleNamespace
    from app.repositories.admin_records import search_users
    from app.schemas.records import UserSearch

    client = MongoClient(os.environ['MONGODB_TEST_URI'])
    name = 'elo_test_' + uuid4().hex
    try:
        data = SimpleNamespace(accounts=client[name].accounts, live=False)
        ids = [str(uuid4()) for _ in range(24)]
        start = datetime(2026, 12, 1, 16, tzinfo=timezone.utc)
        data.accounts.insert_many([
            dict(id=key, name='Alex', email=f'user{i}@example.test', email_verified=i != 22,
                 created_at=start + timedelta(days=i), account_type='free',
                 **({'deletion': {}} if i == 23 else {}),
                 **({'skills_profile': {'saved_at': start}} if i == 0 else {}))
            for i, key in enumerate(ids)])
        result = search_users(data, UserSearch())
        assert result.total == 22 and len(result.rows) == 20
        assert str(result.rows[0].account_id) == ids[21]
        assert search_users(data, UserSearch(order='oldest', offset=20)).total == 22
        assert search_users(data, UserSearch(has_skills=False)).total == 21
        assert search_users(data, UserSearch(created_to='2026-12-01')).total == 0

        def presence(section, candidates):
            return set(candidates).intersection(ids[:2] if section == 'career' else ids[1:])

        monkeypatch.setattr('app.repositories.admin_records.matching_accounts', presence)
        result = search_users(data, UserSearch(search='aLEX', has_goal=True, has_cv=False))
        assert [str(row.account_id) for row in result.rows] == ids[:1]
        assert search_users(data, UserSearch(search='user0@', has_skills=True,
                                             created_from='2026-12-02', created_to='2026-12-02')).total == 1
        assert search_users(data, UserSearch(search='.*')).total == 0
    finally:
        client.drop_database(name)
        client.close()


def test_cleanup_verifies_backup_preserves_saves_and_keeps_latest_unfinished_answer(profiles):
    from app.compact_history import candidates, compact, inventory
    from cryptography.fernet import Fernet

    database = profiles.collection.database
    for owner in ("finished", "partial"):
        profiles.update(owner, ProfilePatch(expected_version=0, occupational_status="national_service"))
        profiles.update(owner, ProfilePatch(expected_version=1, no_previous_education=True))
    finished = profiles.finish_onboarding("finished", ProfilePatch(expected_version=2, no_previous_education=True), "finish")
    edited = profiles.update("finished", ProfilePatch(expected_version=3, weekly_hours=10), "hours")
    profiles.save_progress("new", ProfilePatch(expected_version=0, occupational_status="employed"))
    profiles.update("planning", ProfilePatch(expected_version=0, occupational_status="employed", weekly_hours=12), "plan")
    profiles.collection.insert_one({"owner": "legacy", "version": 1, "profile": {"version": 1}})
    receipts = database.capability_mutations
    for key, completed in [("skills", True), ("pending", False)]:
        receipts.insert_one({"mutation_id": key, "completed": completed, "values": {"skills_profile": {"version": 2}}})
    receipts.insert_one({"mutation_id": "manual", "completed": True, "declarations": [{"name": "SQL"}]})
    before = {owner: profiles.current(owner) for owner in ("finished", "partial", "new", "planning", "legacy")}
    cipher = Fernet(Fernet.generate_key())
    backup = []
    preview = inventory(candidates(database), lambda data: backup.append(cipher.encrypt(data)))
    expected = preview.pop("digest")
    assert preview == {"superseded": 3, "resume": 1, "receipts": 2}
    with pytest.raises(ValueError):
        compact(database, map(cipher.decrypt, backup[:-1]), expected)
    assert inventory(candidates(database))["digest"] == expected
    assert compact(database, map(cipher.decrypt, backup), expected) == preview
    assert list(candidates(database)) == []
    assert {owner: profiles.current(owner) for owner in before} == before
    assert profiles.version("finished", 3) == finished
    assert profiles.update("finished", ProfilePatch(expected_version=3, weekly_hours=10), "hours") == edited
    assert profiles.collection.count_documents({"owner": "finished"}) == 2
    assert "values" in receipts.find_one({"mutation_id": "pending"})
    assert "values" not in receipts.find_one({"mutation_id": "skills"})
    assert "declarations" not in receipts.find_one({"mutation_id": "manual"})
    profiles.finish_onboarding("partial", ProfilePatch(expected_version=2, no_previous_education=True), "submit")
    assert profiles.collection.count_documents({"owner": "partial"}) == 1


def test_cleanup_aborts_if_setup_progress_changed_after_preview(profiles):
    from app.compact_history import candidates, compact, inventory

    profiles.update("alice", ProfilePatch(expected_version=0, occupational_status="national_service"))
    archive = []
    preview = inventory(candidates(profiles.collection.database), archive.append)
    profiles.update("alice", ProfilePatch(expected_version=1, no_previous_education=True))
    with pytest.raises(ValueError):
        compact(profiles.collection.database, archive, preview["digest"])
    assert profiles.collection.count_documents({}) == 2
