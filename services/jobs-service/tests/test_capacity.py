from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from elo_shared.runtime import Problem

from app.schemas import SaveJobLink
from app.store import JobsStore, MAX_APPLICATIONS_PER_OWNER
from jobs_fixtures import NOW


def test_last_slot_is_shared_by_listings_and_links(database, monkeypatch):
    store = JobsStore(database)
    owner = 'synthetic'
    collection = store.applications
    link = SaveJobLink(url='https://example.test/jobs/one', title='Developer', company='Example')
    first = store.save_link(owner, link, NOW)
    legacy = collection.find_one({'_id': first['id']})
    legacy.pop('capacity_slot', None)
    collection.insert_many([{**legacy, '_id': f'legacy-{i}', 'posting_id': f'job-{i}'}
                            for i in range(MAX_APPLICATIONS_PER_OWNER - 2)])
    store.postings.insert_one({**legacy['snapshot'], '_id': 'listing', 'status': 'open'})
    other = link.model_copy(update={'url': 'https://example.test/jobs/two'})
    save = [lambda: store.save_link(owner, other, NOW), lambda: store.create_application(owner, 'listing', NOW)]
    insert = collection.insert_one
    ready = Barrier(2, timeout=10)

    def synchronized(row):
        ready.wait()
        return insert(row)

    def try_save(operation):
        try:
            assert 'capacity_slot' not in operation()
            return 200
        except Problem as error:
            assert error.code == 'application_capacity'
            return error.status

    with monkeypatch.context() as guard, ThreadPoolExecutor(2) as pool:
        guard.setattr(collection, 'insert_one', synchronized)
        results = list(pool.map(try_save, save))
    assert sorted(results) == [200, 413]
    assert collection.count_documents({'user_id': owner}) == MAX_APPLICATIONS_PER_OWNER
    assert len(store.list_applications(owner)['items']) == MAX_APPLICATIONS_PER_OWNER
    assert store.save_link(owner, link, NOW)['id'] == first['id']
    assert try_save(save[results.index(200)]) == 200
    store.delete_application(owner, first['id'], 1)
    assert try_save(save[results.index(413)]) == 200
    assert store.save_link('another-owner', link, NOW)['id'] != first['id']
