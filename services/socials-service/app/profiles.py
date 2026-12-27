import base64
import re
from io import BytesIO
from uuid import uuid4

from elo_shared.runtime import Problem
from PIL import Image
from pymongo.errors import DuplicateKeyError

from app.matching import base_role, normalize
from app.schedules import save_revision
from app.schemas import Member, MemberProfile


def is_member_id(value):
    return re.fullmatch(r'member_[0-9a-f]{32}', value) is not None


def clean_photo(data):
    try:
        raw = base64.b64decode(data.split(',', 1)[1], validate=True)
        with Image.open(BytesIO(raw), formats=['JPEG']) as image:
            if image.size != (400, 400) or image.format != 'JPEG':
                raise ValueError
            pixels = image.convert('RGB')
            pixels.info.clear()
            result = BytesIO()
            pixels.save(result, format='JPEG', quality=85)
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        raise Problem('Choose a valid 400 × 400 JPEG photo.', 422, 'invalid_photo') from None
    return 'data:image/jpeg;base64,' + base64.b64encode(result.getvalue()).decode('ascii')


def match_keys(role, company):
    keys = set()
    if role := base_role(role):
        keys.add('role:' + role)
    if company := normalize(company):
        keys.add('company:' + company)
    return keys


def card(row, targets=None):
    if not row['discoverable']:
        return Member(id=row['_id'], name=row['name'], headline='', experiences=[], photo=None)
    experiences = row['experiences']
    if targets:
        experiences = sorted(experiences, key=lambda item: targets.isdisjoint(match_keys(item['role'], item['company'])))
    return Member(id=row['_id'], name=row['name'], headline=row['headline'], experiences=experiences, photo=row['photo'])


class Profiles:
    def __init__(self, database, erasures):
        self.records = database.member_profiles
        self.experts = database.experts
        self.erasures = erasures

    def ensure_indexes(self):
        self.records.create_index('account_id', unique=True)
        self.records.create_index('publish_by', sparse=True)
        self.records.create_index([('discoverable', 1), ('match_keys', 1)])

    def own(self, account, publish_by, command=None):
        owner = {'account_id': account['id']}
        row = self.records.find_one(owner)
        if row is None:
            row = {**owner, '_id': 'member_' + uuid4().hex, 'version': 0, 'discoverable': False, 'publish_by': publish_by,
                   'headline': '', 'experiences': [], 'photo': None, 'name': account['name']}
            try:
                self.records.insert_one(row)
            except DuplicateKeyError:
                row = self.records.find_one(owner)
        if row is None or not self.erasures.publish(self.records, row, account['id']):
            raise Problem('Your profile has changed. Refresh it before saving.', 409, 'profile_changed')
        if command is None and row['name'] != account['name']:
            self.records.update_one({'_id': row['_id']}, {'$set': {'name': account['name']}})
            row = {**row, 'name': account['name']}
        if command is not None:
            updated = {**row, **command.model_dump(exclude={'expected_version'}), 'name': account['name']}
            if command.photo and command.photo != row['photo']:
                updated['photo'] = clean_photo(command.photo)
            updated['match_keys'] = sorted({key for item in command.experiences
                                            for key in match_keys(item.role, item.company)})
            if command.expected_version != row['version'] or not save_revision(self.records, row, updated):
                raise Problem('Your profile has changed. Refresh it before saving.', 409, 'profile_changed')
            row = updated
        return MemberProfile(id=row['_id'], name=account['name'], headline=row['headline'], photo=row['photo'],
                             experiences=row['experiences'], discoverable=row['discoverable'], version=row['version'])

    def target(self, profile_id, *, removing):
        criteria = {'_id': profile_id}
        if not removing:
            criteria['discoverable'] = True
        row = self.records.find_one(criteria, {'account_id': 1})
        if row and (removing or not self.experts.find_one({'account_id': row['account_id'], 'active': True})):
            return row
        raise Problem('Member not found.', 404, 'member_not_found')

    def photos(self, experts):
        accounts = [expert['account_id'] for expert in experts]
        return {row['account_id']: row['photo'] for row in self.records.find(
            {'account_id': {'$in': accounts}, 'discoverable': True, 'photo': {'$ne': None}},
            {'account_id': 1, 'photo': 1},
        )} if accounts else {}

    def directory(self, account_id, suggestions, saved, connected):
        targets = match_keys(suggestions.goal_role, suggestions.goal_company)
        listed = self.experts.distinct('account_id', {'active': True}) if targets or saved else []
        visible = {'discoverable': True, 'account_id': {'$nin': [account_id, *listed]}}
        matches = []
        if targets:
            matches = self.records.find({**visible, 'match_keys': {'$in': sorted(targets)}}).sort(
                [('name', 1), ('_id', 1)],
            ).limit(40)
        return {
            'members': [card(row, targets) for row in matches],
            'saved_members': [card(row) for row in self.records.find({**visible, '_id': {'$in': saved}})] if saved else [],
            'connected_members': [card(row) for row in self.records.find({'_id': {'$in': connected}})] if connected else [],
        }
