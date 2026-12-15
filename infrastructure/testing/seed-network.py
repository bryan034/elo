"""Seed synthetic experts and members into the dev Network pages.

Run inside the socials container from the repo root:
  dc exec -T socials-service python - [--goal-role ROLE] [--goal-company COMPANY] < infrastructure/testing/seed-network.py
  dc exec -T socials-service python - --respond < infrastructure/testing/seed-network.py
  dc exec -T socials-service python - --remove < infrastructure/testing/seed-network.py

Default: upserts sample experts (bookable weekly) and published members with past employers. Members only appear
under Network when an experience matches your career goal's role or company, so pass --goal-role/--goal-company
to add extra members who match your current goal.
--respond: accepts pending requests sent to seeded people and has them reply, so you can exchange messages.
--remove: deletes every seeded record and its connections and messages.
"""
import argparse
import os
from datetime import UTC, datetime
from uuid import NAMESPACE_URL, uuid4, uuid5

from bson import ObjectId
from pymongo import MongoClient

from app.profiles import match_keys

TAG = 'elo-dev-seed'

EXPERTS = [
    ('Priya Nair', 'Software Engineer', 'Technology', 'GovTech Singapore', 7, ['language.python', 'framework.fastapi', 'tool.docker'],
     'Builds citizen-facing services. Happy to talk about moving from graduate roles into backend engineering.', (1, '19:00')),
    ('Marcus Tan', 'Data Analyst', 'Data', 'DBS Bank', 5, ['language.sql', 'tool.tableau', 'analytical.data_analysis'],
     'Analytics in retail banking. Can review your portfolio and talk through SQL interviews.', (3, '20:00')),
    ('Siti Rahmah', 'Product Manager', 'Technology', 'Grab', 9, ['practice.project_management', 'interpersonal.communication'],
     'Product lead across mobility and payments. Ask me about breaking into product.', (2, '19:30')),
    ('Daniel Lim', 'Machine Learning Engineer', 'Data', 'Shopee', 6, ['language.python', 'practice.machine_learning', 'cloud.aws'],
     'Ranking and recommendations. Can discuss ML portfolios and what teams look for.', (5, '10:00')),
    ('Wei Ling Chua', 'UX Designer', 'Design', 'Sea Group', 8, ['interpersonal.communication', 'interpersonal.teamwork'],
     'Design systems and research. Happy to critique portfolios.', (6, '14:00')),
    ('Arjun Menon', 'Business Analyst', 'Consulting', 'Accenture Singapore', 4, ['language.sql', 'tool.excel', 'analytical.problem_solving'],
     'Consulting to in-house transitions, and case interview prep.', (4, '19:00')),
]

MEMBERS = [
    ('Hannah Goh', 'Final-year student pivoting into software engineering.',
     [('Software Engineer', 'Grab', '2023 – 2025', 'Worked on driver-app backend services and on-call rotation.'),
      ('Software Engineering Intern', 'GovTech Singapore', '2022', 'Built internal tooling for case workflows.')]),
    ('Ravi Kumar', 'Analyst turned data scientist.',
     [('Data Analyst', 'DBS Bank', '2021 – 2024', 'Dashboards and SQL reporting for the wealth business.'),
      ('Data Analyst', 'Singtel', '2019 – 2021', 'Customer churn analysis.')]),
    ('Jia Hui Ong', 'Product person, previously in marketing.',
     [('Product Manager', 'Shopee', '2022 – 2025', 'Owned checkout experience for two markets.'),
      ('Marketing Executive', 'Lazada', '2020 – 2022', 'Campaign analytics and CRM.')]),
    ('Kelvin Teo', 'Backend engineer who has worked at three Singapore startups.',
     [('Software Engineer', 'Sea Group', '2021 – 2024', 'Payments reliability and migrations.'),
      ('Software Engineer', 'Grab', '2019 – 2021', 'Maps services.')]),
    ('Nurul Aini', 'Designer working across fintech and e-commerce.',
     [('UX Designer', 'Grab', '2022 – 2025', 'Onboarding flows and research.'),
      ('Product Designer', 'Shopee', '2020 – 2022', 'Seller tools.')]),
    ('Benjamin Yeo', 'Consultant exploring in-house strategy roles.',
     [('Business Analyst', 'Accenture Singapore', '2021 – 2024', 'Digital transformation for public sector clients.'),
      ('Business Analyst', 'DBS Bank', '2019 – 2021', 'Process improvement.')]),
    ('Mei Lin Sim', 'Machine learning engineer, ex-bank.',
     [('Machine Learning Engineer', 'Shopee', '2022 – 2025', 'Search relevance models.'),
      ('Data Scientist', 'DBS Bank', '2020 – 2022', 'Credit risk modelling.')]),
]


def sid(kind, name):
    return uuid5(NAMESPACE_URL, f'{TAG}:{kind}:{name}')


def seeded_accounts(db):
    return [row['account_id'] for row in db.experts.find({'seed': TAG}, {'account_id': 1})] + \
           [row['account_id'] for row in db.member_profiles.find({'seed': TAG}, {'account_id': 1})]


def seed(db, goal_role, goal_company):
    for name, role, field, organisation, years, skills, bio, weekly in EXPERTS:
        key = sid('expert', name)
        db.experts.update_one({'_id': 'seed-' + key.hex[:12]}, {'$set': {
            'account_id': f'seed-account-{key}', 'name': name, 'role': role, 'field': field,
            'organisation': organisation, 'linkedin_url': None, 'aliases': [], 'active': True, 'accepting': True,
            'verified': True, 'years_experience': years, 'skill_ids': skills, 'bio': bio,
            'weekly': {'weekday': weekly[0], 'time': weekly[1]}, 'seed': TAG}}, upsert=True)
    members = list(MEMBERS)
    if goal_role or goal_company:
        members.append(('Alex Seed', 'Sample member matching your goal.', [
            (goal_role or 'Team Member', goal_company or 'Previous Employer', '2021 – 2024', 'Sample experience matching your current goal.')]))
    for name, headline, experiences in members:
        key = sid('member', name)
        items = [dict(zip(('role', 'company', 'dates', 'description'), item, strict=True)) for item in experiences]
        keys = sorted({k for item in items for k in match_keys(item['role'], item['company'])})
        db.member_profiles.update_one({'_id': 'member_' + key.hex}, {'$set': {
            'account_id': f'seed-account-{key}', 'name': name, 'headline': headline, 'experiences': items,
            'photo': None, 'discoverable': True, 'match_keys': keys, 'seed': TAG},
            '$setOnInsert': {'version': 1}}, upsert=True)
    print(f'Seeded {len(EXPERTS)} experts and {len(members)} members.')


REPLIES = ['Thanks for reaching out, happy to connect! What would you like to know?',
           'Good to hear from you. Feel free to ask anything about my time there.']


def respond(db):
    accounts = seeded_accounts(db)
    count = 0
    for row in list(db.connections.find({'expert_account_id': {'$in': accounts}, 'status': 'pending'})):
        updated = db.connections.update_one({'_id': row['_id'], 'version': row['version']},
                                            {'$set': {'status': 'connected'}, '$inc': {'version': 1}})
        if updated.matched_count:
            db.direct_messages.insert_one({
                'channel': row.get('channel', row['_id']), 'sender': 'expert', 'mutation_id': str(uuid4()),
                'text': REPLIES[count % len(REPLIES)], 'sent_at': datetime.now(UTC).replace(microsecond=0),
                'introduction': False, 'read': False, '_id': ObjectId()})
            count += 1
    print(f'Accepted and replied to {count} requests.')


def remove(db):
    accounts = seeded_accounts(db)
    ids = [row['_id'] for row in db.experts.find({'seed': TAG}, {'_id': 1})] + \
          [row['_id'] for row in db.member_profiles.find({'seed': TAG}, {'_id': 1})]
    rows = list(db.connections.find({'$or': [{'expert_account_id': {'$in': accounts}}, {'expert_id': {'$in': ids}}]}))
    channels = [c for row in rows for c in (row.get('channel', row['_id']), *row.get('past_channels', ()))]
    db.direct_messages.delete_many({'channel': {'$in': channels}})
    db.connections.delete_many({'_id': {'$in': [row['_id'] for row in rows]}})
    db.saved_experts.delete_many({'expert_id': {'$in': ids}})
    db.experts.delete_many({'seed': TAG})
    db.member_profiles.delete_many({'seed': TAG})
    print(f'Removed {len(ids)} seeded records.')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--goal-role')
    parser.add_argument('--goal-company')
    parser.add_argument('--respond', action='store_true')
    parser.add_argument('--remove', action='store_true')
    args = parser.parse_args()
    if os.environ.get('MONGODB_DATABASE') != 'elo_socials':
        raise ValueError('Run this inside the socials-service container.')
    client = MongoClient(os.environ['MONGODB_URI'], tz_aware=True, serverSelectionTimeoutMS=5000)
    try:
        db = client['elo_socials']
        if args.remove:
            remove(db)
        elif args.respond:
            respond(db)
        else:
            seed(db, args.goal_role, args.goal_company)
    finally:
        client.close()


if __name__ == '__main__':
    main()
