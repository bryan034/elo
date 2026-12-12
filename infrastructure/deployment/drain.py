"""Check durable worker queues from inside each owning service after closing ingress."""
from datetime import datetime, timezone
import os
from pathlib import Path
import sys
import time


OWNERS = ('cv', 'career', 'assessment', 'roadmap', 'socials')


def queues(owner, now):
    epoch = now.timestamp()
    if owner == 'cv':
        from app.conversation.actions import LEASE_SECONDS
        from app.repositories.cv import ACTIVE_STATUSES

        return {
            'cvs': {'$or': [
                {'deletion.state': 'pending'},
                {'deletion': {'$exists': False}, '$or': [
                    {'operation.status': {'$in': list(ACTIVE_STATUSES)}},
                    {'auto_selection_revision': {'$exists': True}},
                    {'clarifications.interpretation_lease_until': {'$gt': epoch}},
                    {'original_available': True, 'original_expires_at': {'$lte': epoch}},
                ]},
            ]},
            'cv_upload_capacity': {'$expr': {'$anyElementTrue': [{'$map': {
                'input': {'$objectToArray': '$entries'}, 'as': 'entry',
                'in': {'$in': ['$$entry.v.state', ['pending', 'deleting']]},
            }}]}},
            'cv_conversations': {'messages.actions': {'$elemMatch': {
                'status': 'pending', '$or': [{'_lease_until': {'$gt': epoch}},
                                             {'_queued_at': {'$gt': epoch - LEASE_SECONDS}}],
            }}},
        }
    if owner == 'career':
        from app.repositories.operations import ACTIVE

        return {
            'career_operations': {'status': {'$in': list(ACTIVE)}, 'expires_at': {'$gt': now}},
            'career_state': {'workspace.worker_until': {'$gt': now}},
            'sub_skill_fills': {'lease_until': {'$gt': now}},
            'research_contexts': {'$or': [
                {'kind': 'career_discovery', 'status': {'$in': ['researching', 'waiting']}},
                {'kind': 'opportunity_job', 'finished': False},
                {'lease.expires_at': {'$gt': now}},
            ]},
        }
    pending = {'pending': {'$ne': None}}
    if owner == 'assessment':
        return {
            'workspaces': {'$or': [pending, {'skill_refresh.until': {'$gt': epoch}}]},
            'roadmap_assessment_workspaces': pending,
        }
    if owner == 'roadmap':
        return {
            'workspaces': {'$or': [pending, {'planner.first_week.status': {'$in': ['queued', 'running']}}]},
            'calendar_connections': {'until': {'$gt': now}},
        }
    if owner == 'socials':
        return {
            'expert_applications': {'status': 'approving'},
            'wallets': {'$or': [
                {'bookings.status': 'submitting'}, {'bookings.release_pending': True},
                {'bookings': {'$elemMatch': {'status': 'requested', 'starts_at': {'$lte': now}}}},
            ]},
        }
    raise ValueError('Unknown worker service.')


def probe(owner):
    from pymongo import MongoClient

    database = 'elo_ingestion' if owner == 'cv' else 'elo_' + owner
    if os.environ['MONGODB_DATABASE'] != database:
        raise RuntimeError('Unexpected worker database.')
    with MongoClient(os.environ['MONGODB_URI'], serverSelectionTimeoutMS=4000, timeoutMS=5000) as client:
        filters = queues(owner, datetime.now(timezone.utc))
        busy = any(client[database][name].find_one(query, {'_id': 1}) is not None
                   for name, query in filters.items())
        print('busy' if busy else 'idle')


def wait_for_idle(project, timeout=120):
    deadline = time.monotonic() + timeout
    source = Path(__file__).read_text(encoding='utf-8')
    quiet = 0
    while quiet < 2:
        for owner in OWNERS:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise RuntimeError('Workers did not drain before the backup deadline.')
            result = project.compose('exec', '-T', owner + '-service', 'python', '-B', '-c', source, owner,
                                     timeout=min(20, remaining))
            if result == 'busy':
                quiet = 0
                break
            if result != 'idle':
                raise RuntimeError('Worker state could not be verified.')
        else:
            quiet += 1
        if quiet < 2:
            time.sleep(1)


if __name__ == '__main__':
    probe(sys.argv[1])
