from elo_shared.runtime import Problem, digest
from pymongo import ReturnDocument

from app.schemas import SKILLS, Expert, ExpertProfile, HostListing, custom_skill_view


def expert_view(expert, open_slots, photo=None):
    fields = {key: expert[key] for key in ExpertProfile.model_fields}
    skills = [SKILLS[key] for key in expert.get('skill_ids', []) if key in SKILLS]
    skills += [custom_skill_view(name) for name in expert.get('custom_skills', [])]
    return Expert(photo=photo, id=expert['_id'], open_slots=open_slots, skills=skills, verified=expert.get('verified', False),
                  years_experience=expert.get('years_experience'), bio=expert.get('bio', ''),
                  accepting=expert.get('accepting', True) and expert['active'], **fields)


def require_accepting(expert):
    if not expert.get('accepting', True):
        raise Problem('This expert is not taking new requests.', 409, 'requests_paused')


class Listings:
    def __init__(self, experts, schedules, profiles):
        self.experts = experts
        self.schedules = schedules
        self.profiles = profiles

    def directory(self, member_id, network):
        related = network.connections.distinct('expert_id', {
            'member_id': member_id, 'status': {'$in': ['connected', 'pending']},
        })
        visible = {
            'active': True, 'account_id': {'$ne': member_id},
            '$or': [{'accepting': {'$ne': False}}, {'_id': {'$in': related}}],
        }
        return list(self.experts.find(visible).sort([('field', 1), ('name', 1)]))

    def mine(self, account_id, command=None):
        expert = self.experts.find_one({'account_id': account_id}, sort=[('active', -1), ('verified', -1)])
        if not expert:
            raise Problem('An expert listing is required.', 403, 'expert_required')
        if command is not None:
            expert = self.update(expert, command)
        photo = self.profiles.photos([expert]).get(account_id)
        return HostListing(
            expert=expert_view(expert, len(self.schedules.open_slots([expert])), photo),
            active=expert['active'], version=expert.get('settings_version', 0),
            weekly=expert.get('weekly'), skills=list(SKILLS.values()),
        )

    def update(self, expert, command):
        if not expert['active']:
            raise Problem('The elo team has paused this listing.', 403, 'expert_inactive')
        receipt = {'id': str(command.mutation_id), 'payload': digest(command.model_dump(mode='json'))}
        previous = expert.get('settings_change')
        if previous == receipt:
            return expert
        if previous and previous['id'] == receipt['id']:
            raise Problem('This change has already been used.', 409, 'mutation_reused')
        version = command.expected_version
        match = {'_id': expert['_id'], 'account_id': expert['account_id'], 'active': True,
                 'settings_version': version if version else {'$exists': False}}
        changes = command.model_dump(exclude={'mutation_id', 'expected_version'})
        saved = self.experts.find_one_and_update(
            match, {'$set': {**changes, 'settings_change': receipt}, '$inc': {'settings_version': 1}},
            return_document=ReturnDocument.AFTER,
        )
        if saved:
            return saved
        raise Problem('Your listing has changed. Refresh it before continuing.', 409, 'listing_changed')
