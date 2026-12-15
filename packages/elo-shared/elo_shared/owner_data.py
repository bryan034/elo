"""Delete one account's data from a service database.

Shared caches without an owner field and the collections a service names in `keep` are left alone."""

OWNER_FIELDS = ('user_id', 'owner', 'account_id')


def delete_owner_data(database, owner, keep=()):
    """Delete every document owned by `owner`; returns {collection: deleted_count} for non-empty deletions."""
    if database is None or not isinstance(owner, str) or not owner:
        return {}
    match = {'$or': [{field: owner} for field in OWNER_FIELDS] + [{'_id': owner}]}
    deleted = {}
    for name in database.list_collection_names():
        if name.startswith('system.') or name in keep:
            continue
        count = database[name].delete_many(match).deleted_count
        if count:
            deleted[name] = count
    return deleted
