from collections import defaultdict
from copy import deepcopy
from datetime import UTC, datetime, timedelta
from uuid import NAMESPACE_URL, uuid5
from zoneinfo import ZoneInfo

from elo_shared.runtime import Problem
from pymongo.errors import DuplicateKeyError

from app.schemas import Slot, SlotCreate

SINGAPORE = ZoneInfo('Asia/Singapore')
RETRIES = 12
CHECK_BATCH = 128


def busy():
    return Problem('Another change is in progress. Retry this action.', 409, 'busy')


def save_revision(collection, previous, updated, *, condition=None, initial_version=1):
    updated['version'] = previous['version'] + 1 if previous else initial_version
    if previous is None:
        try:
            collection.insert_one(updated)
        except DuplicateKeyError:
            return False
        return True
    predicate = {'_id': previous['_id'], 'version': previous['version']}
    if condition is not None:
        predicate['$expr'] = condition
    try:
        return collection.replace_one(predicate, updated).matched_count == 1
    except DuplicateKeyError:
        return False


def view_slot(slot):
    return Slot(id=slot['id'], version=slot['version'], starts_at=slot['starts_at'], durations=slot['durations'])


def weekly_times(expert, now):
    rule = expert.get('weekly')
    if not rule or not expert.get('accepting', True):
        return {}
    local = now.astimezone(SINGAPORE)
    hour, minute = map(int, rule['time'].split(':'))
    first = local.replace(hour=hour, minute=minute, second=0, microsecond=0)
    first += timedelta(days=(rule['weekday'] - local.weekday()) % 7)
    if first <= local:
        first += timedelta(weeks=1)
    slots = {}
    for week in range(4):
        start = (first + timedelta(weeks=week)).astimezone(UTC)
        slot_id = str(uuid5(NAMESPACE_URL, f"elo:weekly:{expert['_id']}:{start.isoformat()}"))
        slots[slot_id] = {
            'id': slot_id, 'version': 1, 'starts_at': start, 'ends_at': start + timedelta(minutes=30),
            'durations': [30], 'weekly': True,
        }
    return slots


class Schedules:
    def __init__(self, collection, experts):
        self.collection = collection
        self.experts = experts
        self.checked_through = None

    def ensure_indexes(self):
        self.collection.create_index('slots.id', unique=True)
        self.collection.create_index('check_holds', sparse=True)
        self.collection.create_index([('expert_id', 1), ('date', 1)])

    def find(self, slot_id):
        schedule = self.collection.find_one({'slots.id': slot_id})
        if schedule is None:
            return None, None
        return schedule, self.slot(schedule, slot_id)

    @staticmethod
    def slot(schedule, slot_id):
        return next(slot for slot in schedule['slots'] if slot['id'] == slot_id)

    def open_slots(self, experts):
        now = datetime.now(UTC)
        by_id = {item['_id']: item for item in experts if item['active'] and item.get('accepting', True)}
        if not by_id:
            return []
        schedules = self.collection.find({
            'expert_id': {'$in': list(by_id)},
            'date': {'$gte': now.astimezone(SINGAPORE).date().isoformat()},
        })
        stored = defaultdict(list)
        for schedule in schedules:
            stored[schedule['expert_id']].extend(schedule['slots'])
        offers = []
        for expert_id, expert in by_id.items():
            weekly = weekly_times(expert, now)
            for slot in stored[expert_id]:
                if slot.get('weekly') and slot['id'] not in weekly:
                    continue
                if slot['starts_at'] > now and not slot['closed'] and slot['held_by'] is None:
                    offers.append((expert_id, slot))
            for candidate in weekly.values():
                if not any(slot['starts_at'] < candidate['ends_at'] and candidate['starts_at'] < slot['ends_at']
                           for slot in stored[expert_id]):
                    offers.append((expert_id, candidate))
        return offers

    def resolve(self, expert, slot_id):
        slot_id = str(slot_id)
        weekly = weekly_times(expert, datetime.now(UTC))
        schedule, slot = self.find(slot_id)
        if slot and slot.get('weekly') and slot_id not in weekly:
            raise Problem('This time is unavailable. Choose another time.', 409, 'slot_unavailable')
        if not slot and slot_id in weekly:
            command = SlotCreate(mutation_id=slot_id, starts_at=weekly[slot_id]['starts_at'], durations=(30,))
            self.publish(expert['_id'], command, weekly=True)
            return self.find(slot_id)
        return schedule, slot

    def publish(self, expert_id: str, command: SlotCreate, *, weekly=False) -> Slot:
        starts_at = command.starts_at.astimezone(UTC)
        ends_at = starts_at + timedelta(minutes=max(command.durations))
        date = starts_at.astimezone(SINGAPORE).date()
        if (ends_at - timedelta(milliseconds=1)).astimezone(SINGAPORE).date() != date:
            raise Problem('Choose a window within one Singapore day.', 422, 'slot_date')
        slot_id = str(command.mutation_id)
        schedule_id = f'{expert_id}:{date.isoformat()}'
        for _ in range(RETRIES):
            existing_schedule, existing = self.find(slot_id)
            if existing is not None:
                if (existing_schedule['_id'], existing['starts_at'], existing['durations']) == (
                    schedule_id, starts_at, list(command.durations),
                ):
                    return view_slot(existing)
                raise Problem('Something went wrong saving this. Refresh the page and try again.', 409, 'mutation_reused')
            if starts_at <= datetime.now(UTC):
                raise Problem('Choose a future start time.', 422, 'slot_time')
            previous = self.collection.find_one({'_id': schedule_id})
            updated = deepcopy(previous) if previous else {
                '_id': schedule_id, 'expert_id': expert_id, 'date': date.isoformat(), 'slots': [],
            }
            if any(slot['id'] == slot_id for slot in updated['slots']):
                continue
            overlaps = [slot for slot in updated['slots'] if slot['starts_at'] < ends_at and starts_at < slot['ends_at']]
            if overlaps:
                expert = self.experts.find_one({'_id': expert_id})
                current = weekly_times(expert, datetime.now(UTC)) if expert else {}
                if any(not slot.get('weekly') or slot['held_by'] or slot['id'] in current for slot in overlaps):
                    raise Problem('This window overlaps an existing appointment.', 409, 'slot_overlap')
                updated['slots'] = [slot for slot in updated['slots'] if slot not in overlaps]
            new_slot = {
                'id': slot_id, 'version': 1, 'starts_at': starts_at, 'ends_at': ends_at,
                'durations': list(command.durations), 'weekly': weekly, 'closed': False, 'held_by': None,
            }
            updated['slots'].append(new_slot)
            if save_revision(self.collection, previous, updated):
                return view_slot(new_slot)
        raise busy()

    def claim(self, booking):
        for _ in range(RETRIES):
            schedule, slot = self.find(booking['slot_id'])
            if slot is None:
                return False
            if slot['held_by'] == booking['id']:
                return True
            if slot['version'] != booking['slot_version'] or slot['closed'] or slot['held_by'] is not None:
                return False
            starts_at = slot['starts_at']
            updated = deepcopy(schedule)
            next_slot = self.slot(updated, slot['id'])
            next_slot['version'] += 1
            expert = self.experts.find_one({
                '_id': booking['expert_id'], 'account_id': booking['expert_account_id'],
                'active': True, 'accepting': {'$ne': False},
            })
            if not expert or (slot.get('weekly') and slot['id'] not in weekly_times(expert, datetime.now(UTC))):
                if save_revision(self.collection, schedule, updated):
                    return False
                continue
            next_slot['held_by'] = booking['id']
            updated['check_holds'] = True
            if save_revision(self.collection, schedule, updated, condition={'$gt': [starts_at, '$$NOW']}):
                return True
            next_slot['held_by'] = None
            next_slot['closed'] = True
            if save_revision(self.collection, schedule, updated, condition={'$lte': [starts_at, '$$NOW']}):
                return False
        raise busy()

    def release_orphans(self, wallets):
        """Check fresh claims first and sweep one page of older holds even when the flag is absent."""
        fields = {'version': 1, 'check_holds': 1, 'slots.id': 1, 'slots.held_by': 1}
        pending = self.collection.find({'check_holds': True}, fields).limit(CHECK_BATCH)
        remaining = {'_id': {'$gt': self.checked_through}} if self.checked_through else {}
        page = list(self.collection.find(remaining, fields).sort('_id', 1).limit(CHECK_BATCH))
        schedules = {row['_id']: row for row in (*page, *pending)}
        holds = {slot['held_by'] for row in schedules.values() for slot in row['slots'] if slot['held_by']}
        if holds:
            owners = wallets.find({'bookings.id': {'$in': list(holds)}}, {'bookings.id': 1, 'bookings.status': 1})
            statuses = {b['id']: b['status'] for owner in owners for b in owner['bookings'] if b['id'] in holds}
        else:
            statuses = {}
        for row in schedules.values():
            submitting = False
            for slot in row['slots']:
                booking_id = slot['held_by']
                if booking_id and booking_id not in statuses:
                    self.release({'id': booking_id, 'slot_id': slot['id']})
                elif statuses.get(booking_id) == 'submitting':
                    submitting = True
            if row.get('check_holds') and not submitting:
                self.collection.update_one({'_id': row['_id'], 'version': row['version']},
                                           {'$unset': {'check_holds': ''}})
        self.checked_through = page[-1]['_id'] if len(page) == CHECK_BATCH else None

    def release(self, booking):
        for _ in range(RETRIES):
            schedule, slot = self.find(booking['slot_id'])
            if slot is None or slot['held_by'] != booking['id']:
                return
            updated = deepcopy(schedule)
            next_slot = self.slot(updated, slot['id'])
            next_slot['version'] += 1
            next_slot['held_by'] = None
            if save_revision(self.collection, schedule, updated):
                return
        raise busy()
