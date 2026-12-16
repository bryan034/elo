from typing import Literal

from app.schemas import Contract

DevRole = Literal['member', 'expert', 'reviewer']


class RoleChange(Contract):
    role: DevRole


class DevRoles:
    """Development-only view-as roles: an expert role owns one sample verified listing; a reviewer role unlocks the review queue."""

    def __init__(self, database, experts):
        self.roles = database.dev_roles
        self.experts = experts

    @staticmethod
    def expert_id(account_id):
        return f'dev-{account_id}'

    def read(self, account_id):
        row = self.roles.find_one({'_id': account_id})
        return row['role'] if row else 'member'

    def is_reviewer(self, account_id):
        return self.read(account_id) == 'reviewer'

    def write(self, account, role):
        account_id = account['id']
        if role == 'expert':
            self.experts.update_one({'_id': self.expert_id(account_id)}, {'$setOnInsert': {
                'account_id': account_id, 'name': account['name'][:120], 'role': 'Senior Data Analyst', 'field': 'Analytics',
                'organisation': 'Sample Studio', 'linkedin_url': None, 'aliases': [], 'active': True, 'verified': True,
                'accepting': True, 'bio': 'Sample expert listing created by the development tools.',
                'years_experience': 8, 'skill_ids': [],
            }}, upsert=True)
        else:
            self.experts.delete_many({'_id': self.expert_id(account_id), 'account_id': account_id})
        self.roles.update_one({'_id': account_id}, {'$set': {'role': role}}, upsert=True)
        return role
