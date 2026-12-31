import os
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from elo_shared.runtime import Problem, digest
from pymongo.errors import DuplicateKeyError

from app.notifications import event_access_notice, event_notice
from app.schedules import RETRIES, busy, save_revision
from app.schemas import SGT, CommunityEvent, EventFields, EventSave, RegistrationAction

RECEIPT_LIMIT = 256
DAILY_CREATIONS = 50
PAGE_SIZE = 100
ATTENDEE_CHANGES = ('title', 'description', 'starts_at', 'ends_at', 'format', 'venue', 'meeting_url')
VISIBLE = {'publish_by': {'$exists': False}}


def hosting_enabled():
    return os.getenv('APP_ENV') == 'development' and os.getenv('ELO_EVENT_HOSTING') == 'true'


def missing_event():
    return Problem('This event is unavailable.', 404, 'event_not_found')


def changed():
    return Problem('This event has changed. Refresh to see the latest details.', 409, 'event_changed')


def status(row, now):
    if row['status'] in ('draft', 'cancelled'):
        return row['status']
    if row['ends_at'] <= now:
        return 'completed'
    return 'closed' if row['registration_deadline'] <= now else row['status']


def confirmed(row):
    return [person for person in row['attendees'] if 'publish_by' not in person]


def role(row, actor):
    if actor == row['organiser_id']:
        return 'organiser'
    if any(item['account_id'] == actor for item in confirmed(row)):
        return 'attendee'
    return 'visitor'


def event_view(row, actor, *, summary_role=None):
    now = datetime.now(UTC)
    state = status(row, now)
    viewer = summary_role or role(row, actor)
    registered = row['registered'] if summary_role else len(row['attendees'])
    seats = row['capacity'] - registered if row['capacity'] else None
    fields = {key: row[key] for key in EventFields.model_fields}
    if viewer == 'visitor' or state in ('cancelled', 'completed'):
        fields['meeting_url'] = None
    return CommunityEvent(
        **fields, id=row['_id'], version=row['version'], organiser_name=row['organiser_name'],
        viewer=viewer, status=state, remaining_seats=seats, registration_open=state == 'published' and seats > 0,
        started=bool(row['starts_at'] and row['starts_at'] <= now),
    )


def require_publishable(row, now, previous=None):
    if not all(row[key] for key in ('description', 'category', 'starts_at', 'ends_at', 'registration_deadline', 'capacity')):
        raise Problem('Add a description, category, start and end times, registration deadline and capacity.', 422, 'event_incomplete')
    if not (row['meeting_url'] if row['format'] == 'online' else row['venue']):
        raise Problem('Add a private meeting link or an in-person venue.', 422, 'event_location')
    if row['starts_at'] <= now:
        raise Problem('Choose a start time in the future.', 422, 'event_start')
    if row['registration_deadline'] <= now and (
            not previous or previous['status'] == 'draft' or previous['registration_deadline'] != row['registration_deadline']):
        raise Problem('Choose a future registration deadline.', 422, 'event_deadline')
    if row['capacity'] < len(row['attendees']):
        raise Problem('Capacity cannot be lower than the number of confirmed attendees.', 409, 'event_capacity')


def receipt(actor, command):
    return {'account_id': actor, 'id': str(command.mutation_id), 'payload': digest(command.model_dump(mode='json'))}


def replayed(row, change):
    if row['organiser_id'] == change['account_id'] and row['create_id'] == change['id']:
        raise Problem('This request ID has already been used.', 409, 'mutation_reused')
    for entry in row['receipts']:
        if entry['id'] == change['id'] and entry['account_id'] == change['account_id']:
            if entry['payload'] != change['payload']:
                raise Problem('This request ID has already been used.', 409, 'mutation_reused')
            return True
    return False


def compatible_version(row, actor, expected):
    distance = row['version'] - expected
    if distance == 0:
        return True
    if not 0 < distance <= len(row['receipts']):
        return False
    return all(
        item.get('version') == version and item['account_id'] not in (actor, row['organiser_id'])
        for version, item in enumerate(row['receipts'][-distance:], start=expected + 1)
    )


class CommunityEvents:
    def __init__(self, database, erasures):
        self.records = database.community_events
        self.wallets = database.wallets
        self.erasures = erasures

    def ensure_indexes(self):
        self.records.create_index([('organiser_id', 1), ('create_id', 1)], unique=True)
        self.records.create_index([('organiser_id', 1), ('creation_day', 1), ('creation_slot', 1)], unique=True,
                                  partialFilterExpression={'creation_slot': {'$exists': True}})
        self.records.create_index([('status', 1), ('starts_at', 1)])
        self.records.create_index('attendees.account_id')
        self.records.create_index('receipts.account_id')
        self.records.create_index('attendees.publish_by', sparse=True)
        self.records.create_index('publish_by', sparse=True)
        self.records.create_index('discarded_until', expireAfterSeconds=0)

    def access_notices(self, actor, action, mutation_id, notify):
        if notify is None:
            return
        criteria = {'organiser_id': actor, 'status': {'$in': ['published', 'closed']},
                    'ends_at': {'$gt': datetime.now(UTC)}, 'attendees.0': {'$exists': True}, **VISIBLE}
        for row in self.records.find(criteria, {'starts_at': 1, 'attendees.account_id': 1, 'attendees.publish_by': 1}):
            for person in confirmed(row):
                notify(event_access_notice(person['account_id'], row, action, mutation_id))

    def delete_account(self, actor, notify=None):
        self.access_notices(actor, 'deleted', 'deletion', notify)
        self.records.delete_many({'organiser_id': actor})
        self.records.update_many(
            {'$or': [{'attendees.account_id': actor}, {'receipts.account_id': actor}]},
            {'$pull': {'attendees': {'account_id': actor}, 'receipts': {'account_id': actor}}, '$inc': {'version': 1}},
        )

    def restricted(self, actor):
        return self.wallets.find_one({'_id': actor, 'enabled': False}, {'_id': 1}) is not None or self.erasures.active(actor)

    def require_access(self, account):
        if account.get('email_verified') is not True or account.get('profile', {}).get('onboarding_complete') is not True:
            raise Problem('Verify your email and complete your profile first.', 403, 'event_profile')
        if self.restricted(account['id']):
            raise Problem('Your networking access is paused. Contact the elo team.', 403, 'access_required')

    def visible_events(self, criteria, projection, after):
        query = {**VISIBLE, 'discarded_until': {'$exists': False}, **criteria}
        if after:
            query['_id'] = {'$gt': str(after)}
        rows = list(self.records.find(query, projection).sort('_id', 1).limit(PAGE_SIZE + 1))
        if not rows:
            return [], None
        cursor = rows[PAGE_SIZE - 1]['_id'] if len(rows) > PAGE_SIZE else None
        rows = rows[:PAGE_SIZE]
        actors = {row['organiser_id'] for row in rows}
        held = self.wallets.distinct('_id', {'_id': {'$in': list(actors)}, 'enabled': False})
        hidden = self.erasures.active_accounts(actors).union(held)
        return [row for row in rows if row['organiser_id'] not in hidden], cursor

    def discover(self, after=None):
        rows, cursor = self.visible_events(
            {'status': 'published', 'registration_deadline': {'$gt': datetime.now(UTC)}},
            {'title': 1, 'description': 1, 'category': 1, 'industries': 1, 'skills': 1,
             'starts_at': 1, 'ends_at': 1, 'organiser_id': 1, 'organiser_name': 1,
             'venue': 1, 'format': 1, 'capacity': 1, 'registered': {'$size': '$attendees'}},
            after,
        )
        items = []
        for row in rows:
            items.append({
                'id': row['_id'], 'title': row['title'], 'description': row['description'],
                'category': row['category'], 'industries': row['industries'], 'skills': row['skills'],
                'starts_at': row['starts_at'], 'ends_at': row['ends_at'], 'organiser_name': row['organiser_name'],
                'location_label': row['venue'] or 'Online', 'format': row['format'],
                'capacity': row['capacity'], 'remaining_seats': row['capacity'] - row['registered'],
            })
        return {'items': items, 'next_after': cursor}

    def mine(self, actor, scope, after=None):
        hosting = {'organiser_id': actor}
        going = {'attendees': {'$elemMatch': {'account_id': actor, **VISIBLE}}}
        criteria = {
            'hosting': hosting, 'going': going,
            'calendar': {'$or': [hosting, going], 'status': {'$in': ['published', 'closed']}},
        }[scope]
        items = []
        projection = {'organiser_id': 1, 'title': 1, 'starts_at': 1, 'ends_at': 1}
        if scope != 'calendar':
            projection.update({key: 1 for key in EventFields.model_fields if key != 'meeting_url'})
            projection.update(version=1, status=1, organiser_name=1, registered={'$size': '$attendees'})
        rows, cursor = self.visible_events(criteria, projection, after)
        for row in rows:
            viewer = 'organiser' if row['organiser_id'] == actor else 'attendee'
            if scope == 'calendar':
                items.append({'id': row['_id'], 'title': row['title'], 'starts_at': row['starts_at'],
                              'ends_at': row['ends_at'], 'role': viewer})
            else:
                items.append(event_view({**row, 'meeting_url': None}, actor, summary_role=viewer))
        return {'items': items, 'next_after': cursor}

    def read(self, actor, event_id, *, owner=False):
        row = self.records.find_one({'_id': str(event_id), **VISIBLE})
        if row is None or 'discarded_until' in row:
            raise missing_event()
        if actor != row['organiser_id'] and (owner or row['status'] == 'draft' or self.restricted(row['organiser_id'])):
            raise missing_event()
        return row

    def attendees(self, actor, event_id):
        row = self.read(actor, event_id, owner=True)
        return {'items': [{'name': item['name'], 'registered_at': item['registered_at']} for item in confirmed(row)]}

    def create(self, account, command, publish_by):
        actor = account['id']
        identity = {'organiser_id': actor, 'create_id': str(command.mutation_id)}
        if command.expected_version != 0 or publish_by <= datetime.now(UTC):
            raise changed()
        payload = digest(command.model_dump(mode='json'))
        row = self.records.find_one(identity)
        if row is None:
            row = {
                **identity, **command.details.model_dump(), '_id': str(uuid4()), 'organiser_name': account['name'][:120],
                'create_payload': payload, 'version': 1, 'publish_by': publish_by,
                'status': 'published' if command.publish else 'draft', 'attendees': [], 'receipts': [],
            }
            if command.publish:
                require_publishable(row, datetime.now(UTC))
            row = self.insert_event(row, identity)
        if row is None or row.get('create_payload') != payload:
            raise Problem('This request ID has already been used.', 409, 'mutation_reused')
        if not self.erasures.publish(self.records, row, actor):
            raise changed()
        return event_view(row, actor)

    def discard(self, actor, event_id, expected_version):
        identity = {'_id': str(event_id), 'organiser_id': actor, **VISIBLE}
        row = self.records.find_one(identity, {'version': 1, 'create_id': 1, 'creation_day': 1, 'creation_slot': 1,
                                               'organiser_id': 1, 'status': 1, 'discarded_until': 1})
        if row is None:
            raise missing_event()
        if 'discarded_until' in row:
            if row['version'] == expected_version + 1:
                return
            raise changed()
        if row['version'] != expected_version:
            raise changed()
        if row.pop('status') != 'draft':
            raise Problem('Only a private draft can be discarded.', 409, 'event_action')
        row['version'] += 1
        row['discarded_until'] = datetime.now(UTC) + timedelta(days=1)
        if not self.records.replace_one({**identity, 'status': 'draft', 'version': expected_version}, row).matched_count:
            if not self.records.find_one({**identity, 'discarded_until': {'$exists': True}, 'version': expected_version + 1}):
                raise changed()

    def insert_event(self, row, identity):
        day = datetime.now(SGT).date().isoformat()
        occupied = set(self.records.distinct('creation_slot', {'organiser_id': row['organiser_id'], 'creation_day': day}))
        for slot in range(DAILY_CREATIONS):
            if slot in occupied:
                continue
            try:
                row.update(creation_day=day, creation_slot=slot)
                self.records.insert_one(row)
                return row
            except DuplicateKeyError:
                existing = self.records.find_one(identity)
                if existing is not None:
                    return existing
        existing = self.records.find_one(identity)
        if existing is not None:
            return existing
        raise Problem('You have reached the daily event limit. Try again tomorrow in Singapore time.', 429, 'event_limit')

    def settle(self, row):
        for person in row['attendees']:
            if 'publish_by' not in person:
                continue
            actor = person['account_id']
            match = {'_id': row['_id'], 'attendees': {'$elemMatch': {
                'account_id': actor, 'publish_by': person['publish_by'], 'mutation_id': person['mutation_id'],
            }}}
            if self.restricted(actor) or person['publish_by'] <= datetime.now(UTC):
                self.records.update_one(match, {
                    '$pull': {'attendees': {'account_id': actor}, 'receipts': {'account_id': actor}},
                    '$inc': {'version': 1},
                })
            else:
                self.records.update_one(match, {'$unset': {'attendees.$.publish_by': ''}})

    def recover(self):
        self.erasures.recover(self.records, 'organiser_id')
        for row in self.records.find({'attendees.publish_by': {'$exists': True}}):
            self.settle(row)

    def settled(self, actor, event_id, *, owner=False):
        for _ in range(RETRIES):
            row = self.read(actor, event_id, owner=owner)
            if not any('publish_by' in item for item in row['attendees']):
                return row
            self.settle(row)
        raise busy()

    def change(self, account, event_id, command, publish_by, notify):
        actor = account['id']
        registration = isinstance(command, RegistrationAction)
        change = receipt(actor, command)
        previous = self.settled(actor, event_id, owner=not registration)
        for _ in range(RETRIES):
            if replayed(previous, change):
                return event_view(previous, actor)
            if not compatible_version(previous, actor, command.expected_version) or publish_by <= datetime.now(UTC):
                raise changed()
            change['version'] = previous['version'] + 1
            row = {**previous, 'receipts': [*previous['receipts'], change][-RECEIPT_LIMIT:]}
            now = datetime.now(UTC)
            if registration:
                action = command.action
                cutoff = self.registration(row, account, command, publish_by, now)
            else:
                action = 'edit' if isinstance(command, EventSave) else command.action
                cutoff = self.manage(row, previous, command, now)
            if save_revision(self.records, previous, row, condition={'$gt': [min(cutoff, publish_by), '$$NOW']}):
                break
            latest = self.settled(actor, event_id, owner=not registration)
            if latest['version'] == previous['version']:
                raise changed()
            previous = latest
        else:
            raise busy()
        if action == 'register':
            self.settle(row)
            row = self.read(actor, event_id)
            if role(row, actor) != 'attendee':
                raise changed()
        if action in ('register', 'withdraw'):
            notify(event_notice(actor, row, action, change['id']))
            notify(event_notice(row['organiser_id'], row, action, change['id'], host=True))
        elif action == 'cancel' or (action == 'edit' and any(previous[key] != row[key] for key in ATTENDEE_CHANGES)):
            for person in confirmed(row):
                notify(event_notice(person['account_id'], row, action, change['id']))
        return event_view(row, actor)

    @staticmethod
    def registration(row, account, command, publish_by, now):
        actor = account['id']
        viewer = role(row, actor)
        if viewer == 'organiser':
            raise Problem('You already host this event.', 403, 'event_host')
        if command.action == 'register':
            if viewer == 'attendee':
                raise Problem('You are already registered.', 409, 'already_registered')
            if status(row, now) != 'published':
                raise Problem('Registration has closed.', 409, 'registration_closed')
            if len(row['attendees']) >= row['capacity']:
                raise Problem('All seats have been taken.', 409, 'event_full')
            person = {'account_id': actor, 'name': account['name'][:120], 'registered_at': now,
                      'publish_by': publish_by, 'mutation_id': str(command.mutation_id)}
            row['attendees'] = [*row['attendees'], person]
            return row['registration_deadline']
        if viewer != 'attendee' or row['status'] == 'cancelled' or row['starts_at'] <= now:
            raise Problem('This registration can no longer be withdrawn.', 409, 'withdrawal_closed')
        row['attendees'] = [item for item in row['attendees'] if item['account_id'] != actor]
        return row['starts_at']

    @staticmethod
    def manage(row, previous, command, now):
        state = status(previous, now)
        if state in ('cancelled', 'completed'):
            raise Problem('This event can no longer be changed.', 409, 'event_ended')
        if isinstance(command, EventSave):
            row.update(command.details.model_dump())
            if state == 'draft' and not command.publish:
                return datetime.max.replace(tzinfo=UTC)
            if state == 'draft':
                row['status'] = 'published'
            if state == 'closed':
                row['status'] = 'closed'
            require_publishable(row, now, previous)
            if state == 'draft':
                return row['registration_deadline']
            if previous['starts_at'] <= now:
                raise Problem('This event has already started.', 409, 'event_started')
            if state == 'published':
                return min(previous['registration_deadline'], row['registration_deadline'])
            return min(previous['starts_at'], row['starts_at'])
        if command.action == 'publish' and state == 'draft':
            require_publishable(row, now)
            row['status'] = 'published'
            return row['registration_deadline']
        if command.action == 'close' and state == 'published':
            row['status'] = 'closed'
            return row['registration_deadline']
        if command.action == 'cancel' and state != 'draft':
            row.update(status='cancelled', meeting_url=None)
            return row['ends_at']
        raise Problem('This action is unavailable for this event.', 409, 'event_action')
