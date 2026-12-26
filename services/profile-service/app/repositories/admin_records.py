import re
from datetime import datetime, time, timezone
from itertools import batched
from zoneinfo import ZoneInfo

from bson import ObjectId
from elo_shared.admin_records import RecordPage, projected_page
from elo_shared.skills_profile import FIELDS

from app.clients.admin_records import matching_accounts
from app.domain.billing import effective_account_type
from app.repositories.billing import rule_access, premium_rules, with_premium_rules
from app.schemas.records import UserResults, UserSummary

VISIBLE = {'email_verified': True, 'deletion': {'$exists': False}}
SUMMARY = {'excluded_domain': 1, 'excluded_email': 1, 'email_verified': 1, 'id': 1, 'name': 1, 'email': 1, 'created_at': 1,
           'account_type': 1, 'premium_trial_through': 1, 'billing.subscription_state': 1, 'billing.livemode': 1}
ACCOUNT = ['provider', 'email_verified_at', 'premium_trial_through', 'admin_grant.at',
           'billing.subscription_state', 'week_tokens.balance', 'capability_declarations.name',
           'declarations_version', 'skills_profile.status', 'skills_profile.saved_at', 'updated_at',
           'analytics_enabled', 'marketing_emails']
PROFILE = ['version', 'updated_at', 'profile.onboarding_completed_at', 'profile.occupational_status', 'profile.school_category',
           'profile.education.institution.name', 'profile.education.course', 'profile.education.study_year',
           'profile.education.institution.country_code', 'profile.education.graduation_year',
           'profile.previously_employed', 'profile.no_previous_education',
           'profile.education_context', 'profile.education_review_required', 'profile.onboarding_complete',
           'profile.employment.employer', 'profile.employment.role', 'profile.employment.industry',
           'profile.application_date', 'profile.application_time_zone', 'profile.weekly_hours',
           'profile.availability_periods.start_date', 'profile.availability_periods.end_date',
           'profile.availability_periods.weekly_hours']


def summary(account, live, last_active=None, active_days=0):
    return UserSummary(account_id=account['id'], name=account.get('name') or '', email=account['email'],
                       created_at=account['created_at'].replace(tzinfo=timezone.utc),
                       plan=effective_account_type(account, live), last_active=last_active, active_days=active_days)


def search_users(data, query):
    match = dict(VISIBLE)
    if query.search:
        term = re.compile(re.escape(query.search), re.IGNORECASE)
        match['$or'] = [{'name': term}, {'email': term}, {'id': query.search}]
    sgt = ZoneInfo('Asia/Singapore')
    if query.created_from:
        match['created_at'] = {'$gte': datetime.combine(query.created_from, time.min, sgt)}
    if query.created_to:
        match.setdefault('created_at', {})['$lte'] = datetime.combine(query.created_to, time.max, sgt)
    if query.has_skills is not None:
        match['skills_profile.saved_at'] = {'$ne': None} if query.has_skills else None
    conditions = [('career', query.has_goal), ('cv', query.has_cv)]
    if any(value is not None for _, value in conditions):
        candidates = data.accounts.find(match, {'id': 1, '_id': 0})
        matches = []
        for batch in batched((row['id'] for row in candidates), 500):
            ids = set(batch)
            for section, required in conditions:
                if required is not None and ids:
                    present = set(map(str, matching_accounts(section, list(ids))))
                    ids = ids & present if required else ids - present
            matches.extend(ids)
        match['id'] = {'$in': matches}
    order = -1 if query.order == 'newest' else 1
    cursor = data.accounts.find(match, SUMMARY).sort([('created_at', order), ('id', 1)]).skip(query.offset).limit(20)
    rules = premium_rules(data.accounts)
    rows = [summary({**row, 'rule_premium': rule_access(row, rules)}, data.live) for row in cursor]
    return UserResults(rows=rows, total=data.accounts.count_documents(match))


def selected_user(data, query):
    account = data.accounts.find_one({**VISIBLE, 'id': str(query.account_id)}, {**SUMMARY, 'owner': 1})
    return with_premium_rules(data.accounts, account)


def profile_records(data, account, query):
    if query.section == 'account':
        return projected_page(data.accounts, {**VISIBLE, 'id': account['id']}, ACCOUNT, query.offset)
    if query.section == 'skills':
        return skills_entries(data.accounts, account['id'], query.offset)
    match = {'owner': account['owner'], 'profile.onboarding_complete': {'$ne': False},
             'onboarding_draft': {'$ne': True}}
    page = projected_page(data.accounts.database.profile_versions, match, PROFILE, query.offset, 'version')
    for row in page.rows:
        if ObjectId.is_valid(row['record_id']):
            row['created_at'] = ObjectId(row['record_id']).generation_time.isoformat()
    return page


def skills_entries(accounts, account_id, offset):
    fields = ['id', 'kind', 'title', 'skills.name']
    fields.extend('fields.' + key + '.value' for names in FIELDS.values() for key in names)
    document = accounts.find_one({**VISIBLE, 'id': account_id},
                                 {'skills_profile.entries.' + key: 1 for key in fields})
    entries = (document or {}).get('skills_profile', {}).get('entries', [])
    rows = []
    for entry in entries[offset:offset + 10]:
        row = dict(record_id=entry['id'], kind=entry['kind'], title=entry['title'],
                   skills=[skill['name'] for skill in entry.get('skills', [])])
        for key in FIELDS.get(entry['kind'], ()):
            value = entry.get('fields', {}).get(key, {}).get('value')
            if value:
                row[key] = value
        rows.append(row)
    return RecordPage(rows=rows, total=len(entries))
