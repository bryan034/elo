"""Durable handoff of confirmed session notes to Profile."""
from starlette.concurrency import run_in_threadpool as thread
from elo_shared.runtime import MemoryStore, Problem, Store, digest
from app.planning.state import planner_state

CAPABILITIES = '/api/v1/profile/capabilities'


def confirmation_store(store):
    if isinstance(store, MemoryStore):
        if not hasattr(store, 'evidence_confirmations'):
            store.evidence_confirmations = MemoryStore()
        return store.evidence_confirmations
    records = Store()
    if store.database is not None:
        records.rows = store.database.evidence_confirmations
    return records


def reservation(proposal, declarations, body):
    version = declarations['version']
    if version != body.expected_declarations_version:
        raise Problem('Your Skills Profile changed. Review the evidence again.', 409, 'inputs_changed')
    matches = [item for item in declarations.get('declarations', [])
               if item['name'].strip().casefold() == proposal['name'].strip().casefold()]
    if len(matches) > 1:
        raise Problem('Several declarations match this skill. Select one in your Skills Profile.', 409, 'matching_capability')
    command = {'expected_version': version, 'mutation_id': 'roadmap_' + digest([body.proposal_hash, version]),
               'mode': 'attach' if matches else 'new'}
    if matches:
        command['attach_to_id'] = matches[0]['id']
    return {'workspace_version': body.expected_version, 'command': command}


async def publish_evidence(app, account, proposal, body):
    owner, token, key = account['id'], account['token'], body.proposal_hash
    records = app.state.evidence_confirmations
    ledger = await thread(records.load, owner)
    entries = ledger.setdefault('entries', {})
    if key not in entries:
        declarations = await app.state.upstream.read('profile', CAPABILITIES, token)
        entries[key] = reservation(proposal, declarations, body)
        ledger = await thread(records.cas, owner, ledger['version'], ledger)
    entry = ledger['entries'][key]
    if 'profile_version' in entry:
        return
    latest = await thread(app.state.store.progress, owner)
    if latest['version'] != body.expected_version or latest.get('pending'):
        raise Problem('Your roadmap changed. Review the evidence again.', 409, 'inputs_changed')
    # The proposal hash binds the exact name and description without storing a second copy of the note.
    command = {**entry['command'], 'name': proposal['name'], 'description': proposal['description']}
    try:
        result = await app.state.upstream.write('profile', CAPABILITIES, token, command)
    except Problem as error:
        if error.status == 409:
            del ledger['entries'][key]
            await thread(records.cas, owner, ledger['version'], ledger)
        raise
    version = result.get('version')
    if type(version) is not int or version < command['expected_version']:
        raise Problem('Profile did not confirm this change. Retry the suggestion.', 503, 'upstream')
    entry['profile_version'] = version
    await thread(records.cas, owner, ledger['version'], ledger)


def acknowledge_evidence(store, owner, body):
    """Merge only the confirmed hash and receipt into the latest workspace after Profile commits."""
    payload = body.model_dump(mode='json')
    receipt = {'id': payload['mutation_id'], 'hash': digest({'operation': 'evidence.confirm', 'payload': payload})}
    for _ in range(4):
        row = store.load(owner)
        if any(prior['id'] == receipt['id'] for prior in row['receipts']):
            return
        if row.get('pending'):
            raise Problem('Wait for planning to finish, then retry the confirmation.', 409, 'operation_pending')
        if len(row['receipts']) >= 1000:
            raise Problem('This roadmap has reached its limit of saved changes.', 413, 'workspace_capacity')
        confirmed = planner_state(row).setdefault('confirmed_evidence', [])
        if body.proposal_hash not in confirmed:
            confirmed.append(body.proposal_hash)
        row['receipts'].append(receipt)
        try:
            store.cas(owner, row['version'], row)
            return
        except Problem as error:
            if error.status != 409:
                raise
    raise Problem('Your roadmap changed. Retry the confirmation to finish saving.', 409, 'inputs_changed')
