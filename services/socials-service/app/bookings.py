import logging
from collections import Counter
from copy import deepcopy
from datetime import UTC, datetime
from uuid import uuid4

from elo_shared.plans import PREMIUM_REQUIRED, account_type
from elo_shared.runtime import Problem, digest
from pymongo.errors import DuplicateKeyError

from app.applications import Applications
from app.community_events import CommunityEvents, hosting_enabled
from app.dev_roles import DevRoles
from app.erasures import Erasures
from app.external_events import discovery_enabled
from app.listings import Listings, expert_view, require_accepting
from app.matching import match_experts
from app.messages import Messages
from app.notifications import chat_accepted, chat_requested
from app.network import Network
from app.profiles import Profiles, is_member_id
from app.schedules import RETRIES, Schedules, busy, save_revision, view_slot
from app.schemas import Access, Booking, Report, ReportReceipt

logger = logging.getLogger(__name__)
UNPUBLISHED = ('submitting', 'slot_unavailable')


def missing_booking():
    return Problem('Chat request not found.', 404, 'booking_not_found')


def mutation_key(wallet, kind, command):
    key = str(command.mutation_id)
    payload = digest([kind, command.model_dump(mode='json')])
    existing = wallet['receipts'].get(key)
    if existing is not None and existing['payload'] != payload:
        raise Problem('Something went wrong saving this. Refresh the page and try again.', 409, 'mutation_reused')
    return key, payload, existing


def booking_view(booking, *, for_expert=False):
    fields = {key: booking[key] for key in Booking.model_fields}
    if for_expert:
        fields.update(prep_done=False, notes='')
    return Booking(**fields)


def new_wallet(account_id):
    return {'_id': account_id, 'enabled': True, 'bookings': [], 'receipts': {}}


def get_booking(wallet, booking_id):
    if wallet is not None:
        for booking in wallet['bookings']:
            if booking['id'] == booking_id:
                return booking
    raise missing_booking()


def advance_booking(wallet, booking_id, status):
    updated = deepcopy(wallet)
    booking = get_booking(updated, booking_id)
    booking.update(status=status, version=booking['version'] + 1)
    booking.pop('publish_by', None)
    if status in ('declined', 'expired'):
        booking['release_pending'] = True
    return updated, booking


def order_by_time(bookings):
    return sorted(bookings, key=lambda booking: booking['starts_at'])


class Socials:
    def __init__(self, database):
        self.erasures = Erasures(database)
        self.community_events = CommunityEvents(database, self.erasures)
        self.profiles = Profiles(database, self.erasures)
        self.network = Network(database, self.profiles, self.erasures)
        self.messages = Messages(database)
        self.wallets = database.wallets
        self.experts = database.experts
        self.applications = Applications(database, self.erasures)
        self.schedules = Schedules(database.schedules, self.experts)
        self.listings = Listings(self.experts, self.schedules, self.profiles)
        self.reports = database.reports
        self.dev_roles = DevRoles(database, self.experts)
        self.event_feeds = database.external_event_feeds
        self.event_bookmarks = database.saved_external_events

    def ensure_indexes(self):
        self.erasures.ensure_indexes()
        if hosting_enabled():
            self.community_events.ensure_indexes()
        self.profiles.ensure_indexes()
        self.network.ensure_indexes()
        self.messages.ensure_indexes()
        self.wallets.create_index('bookings.id')
        self.wallets.create_index('bookings.expert_account_id')
        self.wallets.create_index('bookings.status')
        self.wallets.create_index('bookings.release_pending')
        self.experts.create_index('account_id')
        self.applications.ensure_indexes()
        self.schedules.ensure_indexes()
        self.reports.create_index([('reporter_id', 1), ('mutation_id', 1)], unique=True)
        self.reports.create_index('created_at')
        self.reports.create_index('publish_by', sparse=True)

    def put_expert(self, expert_id, command):
        if is_member_id(expert_id):
            raise Problem('Choose another listing ID.', 422, 'reserved_id')
        expert = self.applications.put_expert(expert_id, command)
        return expert_view(expert, len(self.schedules.open_slots([expert])))

    def expert(self, expert_id, *, active=True, member_id=None):
        criteria = {'_id': expert_id}
        if active:
            criteria['active'] = True
        expert = self.experts.find_one(criteria)
        if expert is None:
            raise Problem('Expert not found.', 404, 'expert_not_found')
        if expert['account_id'] == member_id:
            raise Problem('You can’t book a chat with yourself.', 403, 'self_booking')
        return expert

    def publish_slot(self, expert_id, command):
        self.expert(expert_id, active=False)
        return self.schedules.publish(expert_id, command)

    def access(self, account_id):
        wallet = self.wallets.find_one({'_id': account_id}) or new_wallet(account_id)
        return Access(access='enabled' if wallet['enabled'] else 'locked')

    def delete_account(self, account_id, notify=None):
        """Erase the member's own records and listing, and remove them from other people's chats."""
        self.erasures.start(account_id)
        self.event_bookmarks.delete_many({'member_id': account_id})
        self.community_events.delete_account(account_id, notify)
        self.applications.records.delete_one({'_id': account_id})
        self.experts.update_many({'account_id': account_id}, {'$set': {'active': False}})
        self.erase_wallet(account_id)
        listings = [expert['_id'] for expert in self.experts.find({'account_id': account_id}, {'_id': 1})]
        profile = self.profiles.records.find_one({'account_id': account_id}, {'_id': 1})
        self.network.delete_account(account_id, listings + ([profile['_id']] if profile else []))
        self.profiles.records.delete_one({'account_id': account_id})
        self.schedules.collection.delete_many({'expert_id': {'$in': listings}})
        self.experts.delete_many({'account_id': account_id})
        for row in list(self.wallets.find({'bookings.expert_account_id': account_id}, {'_id': 1})):
            self.forget_expert(row['_id'], account_id)
        self.reports.delete_many({'reporter_id': account_id})
        self.dev_roles.roles.delete_one({'_id': account_id})

    def erase_wallet(self, account_id):
        for _ in range(RETRIES):
            wallet = self.wallets.find_one({'_id': account_id})
            if wallet is None:
                break
            for booking in wallet['bookings']:
                self.schedules.release(booking)
            if self.wallets.delete_one({'_id': account_id, 'version': wallet.get('version')}).deleted_count:
                break
        else:
            raise busy()

    def writable_wallet(self, query, *, check_owner=False):
        """Discard an unverified first insert before another edit can turn it into permanent history."""
        for _ in range(RETRIES):
            wallet = self.wallets.find_one(query)
            if wallet and check_owner and self.erasures.active(wallet['_id']):
                self.erase_wallet(wallet['_id'])
                return None
            if not wallet or not wallet['bookings']:
                return wallet
            first = wallet['bookings'][0]
            if not first.get('publish_by') or first['publish_by'] > datetime.now(UTC):
                return wallet
            if wallet['version'] == 1:
                removed = self.wallets.delete_one({
                    '_id': wallet['_id'], 'version': 1, 'bookings.id': first['id'],
                }).deleted_count
            else:
                updated = deepcopy(wallet)
                updated['bookings'].pop(0)
                updated['receipts'] = {key: entry for key, entry in updated['receipts'].items()
                                       if entry.get('booking_id') != first['id']}
                removed = save_revision(self.wallets, wallet, updated)
            if removed:
                self.schedules.release(first)
        raise busy()

    def forget_expert(self, member_id, expert_account_id):
        """Cancel a member's upcoming chats with a departed expert, and drop the expert's details."""
        for _ in range(RETRIES):
            previous = self.writable_wallet({'_id': member_id}, check_owner=True)
            if previous is None:
                return
            updated = deepcopy(previous)
            for booking in updated['bookings']:
                if booking['expert_account_id'] != expert_account_id:
                    continue
                if booking['status'] == 'submitting' or (
                        booking['status'] in ('requested', 'accepted') and booking['starts_at'] > datetime.now(UTC)):
                    booking.update(status='declined', release_pending=False, version=booking['version'] + 1)
                    booking.pop('publish_by', None)
                booking.update(expert_name='Deleted account', meeting_url=None)
            if updated == previous or save_revision(self.wallets, previous, updated):
                return
        raise busy()

    def set_access(self, account_id, command, notify=None):
        for _ in range(RETRIES):
            previous = self.writable_wallet({'_id': account_id})
            wallet = deepcopy(previous) if previous else new_wallet(account_id)
            key, payload, existing = mutation_key(wallet, 'access', command)
            if existing is not None:
                return self.access(account_id)
            changed = wallet['enabled'] != command.enabled
            wallet['enabled'] = command.enabled
            wallet['receipts'][key] = {'payload': payload}
            if save_revision(self.wallets, previous, wallet):
                if changed and notify is not None:
                    action = 'restored' if command.enabled else 'paused'
                    self.community_events.access_notices(account_id, action, str(command.mutation_id), notify)
                return Access(access='enabled' if wallet['enabled'] else 'locked')
        raise busy()

    def peer_access(self, account):
        return not self.wallets.find_one({'_id': account['id'], 'enabled': False}, {'_id': 1})

    def network_enabled(self, account):
        return account_type(account) == 'premium' and self.peer_access(account)

    def conversations(self, account):
        allowed = self.peer_access(account)
        return self.messages.conversations(account['id'], allowed and account_type(account) == 'premium', allowed)

    def require_network(self, account):
        if account_type(account) != 'premium':
            raise Problem('Starting a conversation or booking a chat requires Premium.', 402, PREMIUM_REQUIRED)
        if not self.peer_access(account):
            raise Problem('Your networking access is paused. Contact the elo team.', 403, 'access_required')

    def workspace(self, account, goal: dict | None):
        account_id = account['id']
        wallet = self.wallets.find_one({'_id': account_id}) or new_wallet(account_id)
        enabled = account_type(account) == 'premium' and wallet['enabled']
        experts = self.listings.directory(account_id, self.network) if enabled else []
        counts = Counter(expert_id for expert_id, _ in self.schedules.open_slots(experts))
        eligible = [expert for expert in experts if expert.get('accepting', True)]
        suggestions = match_experts(eligible, counts, goal if enabled else None)
        status = self.applications.read(account_id, summary=True)
        host = status in ('approved', 'listed', 'inactive')
        photos = self.profiles.photos(experts)
        network = self.network.summary(account_id, experts, suggestions, enabled=enabled, peer_access=wallet['enabled'])
        return {
            **network,
            'access': 'enabled' if enabled else 'locked',
            'experts': [expert_view(expert, counts[expert['_id']], photos.get(expert['account_id']))
                        for expert in experts],
            **suggestions.model_dump(),
            'bookings': [booking_view(booking) for booking in reversed(wallet['bookings'])],
            'expert_inbox': host,
            'expert_application_status': status,
        }

    def participant(self, account, connection_id):
        participant = self.messages.participant(account['id'], connection_id)
        if participant[1] == 'member':
            self.require_network(account)
        elif participant[0].get('peer') and not self.peer_access(account):
            raise Problem('Your networking access is paused.', 403, 'access_required')
        return participant

    def network_target(self, account, expert_id, *, removing=False):
        self.require_network(account)
        if is_member_id(expert_id):
            target = self.profiles.target(expert_id, removing=removing)
        else:
            target = self.expert(expert_id)
        if target['account_id'] == account['id']:
            raise Problem('Choose another person.', 403, 'self_connection')
        return target

    def slots(self, account, expert_id):
        self.require_network(account)
        expert = self.expert(expert_id, member_id=account['id'])
        return [view_slot(slot) for slot in order_by_time(slot for _, slot in self.schedules.open_slots([expert]))]

    def request_chat(self, account, command, publish_by, notify=None):
        self.require_network(account)
        account_id = account['id']
        if self.erasures.active(account_id) or publish_by <= datetime.now(UTC):
            raise missing_booking()
        for attempt in range(RETRIES):
            previous = self.writable_wallet({'_id': account_id})
            if attempt and previous is None:
                raise missing_booking()
            updated = deepcopy(previous) if previous else new_wallet(account_id)
            key, payload, existing = mutation_key(updated, 'request', command)
            if existing is not None:
                return booking_view(self.finish_submission(account_id, existing['booking_id']))
            if not updated['enabled']:
                raise Problem('Your networking access is paused. Contact the elo team.', 403, 'access_required')
            expert = self.expert(command.expert_id, member_id=account_id)
            require_accepting(expert)
            schedule, slot = self.schedules.resolve(expert, command.slot_id)
            if schedule is None or schedule['expert_id'] != expert['_id'] or command.duration_minutes not in slot['durations']:
                raise Problem('Choose a time and duration offered by this expert.', 422, 'invalid_slot')
            if slot['version'] != command.slot_version or slot['closed'] or slot['held_by'] is not None:
                raise Problem('This time is unavailable. Choose another time.', 409, 'slot_unavailable')
            booking_id = str(uuid4())
            booking = {
                'id': booking_id, 'version': 1, 'expert_id': expert['_id'], 'expert_name': expert['name'],
                'expert_account_id': expert['account_id'], 'starts_at': slot['starts_at'],
                'duration_minutes': command.duration_minutes, 'status': 'submitting',
                'question': command.question, 'meeting_url': None, 'prep_done': False,
                'notes': '', 'member_name': account['name'][:120], 'slot_id': slot['id'],
                'slot_version': command.slot_version, 'release_pending': False,
            }
            if previous is None:
                booking['publish_by'] = publish_by
            updated['bookings'].append(booking)
            updated['receipts'][key] = {'payload': payload, 'booking_id': booking_id}
            if save_revision(self.wallets, previous, updated):
                published = self.finish_submission(account_id, booking_id)
                if notify and published['status'] == 'requested':
                    notify(chat_requested(published))
                return booking_view(published)
        raise busy()

    def finish_submission(self, owner_id, booking_id):
        claimed = None
        for _ in range(RETRIES):
            wallet = self.writable_wallet({'_id': owner_id, 'bookings.id': booking_id}, check_owner=True)
            if wallet is None and claimed is not None:
                self.schedules.release(claimed)
            booking = get_booking(wallet, booking_id)
            if booking['status'] != 'submitting':
                return booking
            if self.erasures.active(booking['expert_account_id']) or self.experts.find_one(
                {'account_id': booking['expert_account_id']}, {'_id': 1},
            ) is None:
                self.forget_expert(owner_id, booking['expert_account_id'])
                return get_booking(self.wallets.find_one({'_id': owner_id}), booking_id)
            claimed = booking if self.schedules.claim(booking) else None
            status = 'requested' if claimed else 'slot_unavailable'
            updated, published = advance_booking(wallet, booking_id, status)
            if save_revision(self.wallets, wallet, updated):
                return published
        raise busy()

    def assigned(self, account_id):
        if self.experts.find_one({'account_id': account_id}, {'_id': 1}) is None:
            raise Problem('An expert account is required.', 403, 'expert_required')
        return [
            booking_view(booking, for_expert=True)
            for booking in order_by_time(
                booking
                for wallet in self.wallets.find({'bookings.expert_account_id': account_id})
                for booking in wallet['bookings']
                if booking['expert_account_id'] == account_id and booking['status'] in ('requested', 'accepted')
            )
        ]

    def agenda(self, account_id):
        wallet = self.wallets.find_one({'_id': account_id}) or new_wallet(account_id)
        return [booking_view(booking) for booking in order_by_time(
            item for item in wallet['bookings'] if item['status'] == 'accepted'
        )]

    def decision(self, account_id, booking_id, command, notify=None):
        for _ in range(RETRIES):
            wallet = self.writable_wallet({'bookings.id': booking_id})
            if wallet is None:
                raise missing_booking()
            booking = get_booking(wallet, booking_id)
            if booking['expert_account_id'] != account_id or booking['status'] in UNPUBLISHED:
                raise missing_booking()
            key, payload, existing = mutation_key(wallet, f'decision:{booking_id}', command)
            if existing is not None:
                return booking_view(booking, for_expert=True)
            if booking['version'] != command.expected_version or booking['status'] != 'requested':
                raise Problem('This request has changed. Refresh to see its latest status.', 409, 'booking_changed')
            status = 'accepted' if command.decision == 'accept' else 'declined'
            updated, decided = advance_booking(wallet, booking_id, status)
            decided['meeting_url'] = command.meeting_url
            updated['receipts'][key] = {'payload': payload}
            condition = {'$gt': [booking['starts_at'], '$$NOW']}
            if save_revision(self.wallets, wallet, updated, condition=condition):
                if decided['release_pending']:
                    self.finish_release(wallet['_id'], booking_id)
                if notify and status == 'accepted':
                    notify(chat_accepted(wallet['_id'], decided))
                return booking_view(decided, for_expert=True)
            self.expire(wallet, booking)
        raise busy()

    def expire(self, wallet, booking):
        updated, _ = advance_booking(wallet, booking['id'], 'expired')
        condition = {'$lte': [booking['starts_at'], '$$NOW']}
        if save_revision(self.wallets, wallet, updated, condition=condition):
            self.finish_release(wallet['_id'], booking['id'])

    def finish_release(self, owner_id, booking_id):
        for _ in range(RETRIES):
            wallet = self.writable_wallet({'_id': owner_id})
            updated = deepcopy(wallet)
            booking = get_booking(updated, booking_id)
            if not booking['release_pending']:
                return
            self.schedules.release(booking)
            booking['release_pending'] = False
            if save_revision(self.wallets, wallet, updated):
                return
        raise busy()

    def follow_up(self, account_id, booking_id, command):
        for _ in range(RETRIES):
            wallet = self.writable_wallet({'_id': account_id, 'bookings.id': booking_id})
            if wallet is None:
                raise missing_booking()
            updated = deepcopy(wallet)
            booking = get_booking(updated, booking_id)
            key, payload, existing = mutation_key(updated, f'follow_up:{booking_id}', command)
            if existing is not None:
                return booking_view(booking)
            if booking['version'] != command.expected_version or booking['status'] != 'accepted':
                raise Problem('This chat has changed. Refresh before saving.', 409, 'booking_changed')
            booking.update(prep_done=command.prep_done, notes=command.notes, version=booking['version'] + 1)
            updated['receipts'][key] = {'payload': payload}
            if save_revision(self.wallets, wallet, updated):
                return booking_view(booking)
        raise busy()

    def report(self, account_id, booking_id, command, publish_by):
        wallet = self.wallets.find_one({'bookings.id': booking_id})
        if wallet is None:
            raise missing_booking()
        booking = get_booking(wallet, booking_id)
        if account_id not in (wallet['_id'], booking['expert_account_id']) or booking['status'] in UNPUBLISHED:
            raise missing_booking()
        identity = {'reporter_id': account_id, 'mutation_id': str(command.mutation_id)}
        row = {
            **identity, '_id': str(uuid4()), 'booking_id': booking_id,
            'reason': command.reason, 'created_at': datetime.now(UTC), 'publish_by': publish_by,
        }
        try:
            self.reports.insert_one(row)
        except DuplicateKeyError:
            row = self.reports.find_one(identity)
            if row is None:
                raise missing_booking() from None
            if (row['booking_id'], row['reason']) != (booking_id, command.reason):
                raise Problem('Something went wrong saving this. Refresh the page and try again.', 409, 'mutation_reused')
        if not self.erasures.publish(self.reports, row, account_id):
            raise missing_booking()
        return ReportReceipt(id=row['_id'])

    def report_queue(self):
        return [
            Report(id=row['_id'], **{key: row[key] for key in ('booking_id', 'reporter_id', 'reason', 'created_at')})
            for row in self.reports.find({'publish_by': {'$exists': False}}).sort('created_at', -1).limit(100)
        ]

    def recover(self):
        if discovery_enabled():
            self.erasures.recover(self.event_bookmarks, 'member_id')
        if hosting_enabled():
            self.community_events.recover()
        self.applications.recover()
        self.network.recover()
        self.messages.recover()
        self.erasures.recover(self.profiles.records, 'account_id')
        self.erasures.recover(self.reports, 'reporter_id')
        self.schedules.release_orphans(self.wallets)
        now = datetime.now(UTC)
        for wallet in self.wallets.find({'$or': [
            {'bookings.status': 'submitting'},
            {'bookings.release_pending': True},
            {'bookings': {'$elemMatch': {'status': 'requested', 'starts_at': {'$lte': now}}}},
        ]}):
            for booking in wallet['bookings']:
                try:
                    if booking['status'] == 'submitting':
                        self.finish_submission(wallet['_id'], booking['id'])
                    elif booking['release_pending']:
                        self.finish_release(wallet['_id'], booking['id'])
                    elif booking['status'] == 'requested' and booking['starts_at'] <= now:
                        self.expire(wallet, booking)
                except Problem as error:
                    if error.code == 'booking_not_found':
                        self.schedules.release(booking)
                    else:
                        logger.warning('A chat request is still awaiting recovery.')
