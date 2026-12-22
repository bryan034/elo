import re
from datetime import timedelta
from uuid import uuid4

from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError

from app.core.security import digest, now
from app.domain.billing import singapore_date, trial_active
from app.repositories.admin_records import SUMMARY, VISIBLE
from app.repositories.billing import OPEN_ENDED, domain_access, domain_rules
from app.schemas.premium_access import Directory, DirectoryEntry, DomainRule

FIELDS = {**SUMMARY, 'premium_revision': 1, 'premium_welcome': 1}
STALE = 'Access has changed. Refresh the list and check the account before retrying.'


def premium_filter(paid, today, rules):
    conditions = [paid, {'account_type': 'premium'}, {'premium_trial_through': {'$gte': today.isoformat()}}]
    for domain, revision in rules.items():
        conditions.append({'email': re.compile('@' + re.escape(domain) + '$'), 'excluded_domain': {'$ne': revision}})
    return conditions


def entry(account, rules, at):
    billing = account.get('billing', {})
    through = account.get('premium_trial_through')
    domain = rules.get(account['email'].rsplit('@', 1)[-1])
    if billing.get('subscription_state') == 'active':
        source = 'subscription'
    elif account.get('account_type') == 'premium':
        source = 'manual'
    elif trial_active(account, at):
        source = 'trial'
        if through == OPEN_ENDED:
            source = 'invitation' if 'premium_welcome' in account else 'perpetual'
    elif domain_access(account, rules):
        source = 'domain'
    else:
        source = 'free'
    revision = digest(str((account['id'], account['email'], source, through, account.get('premium_revision'),
                           account.get('excluded_domain'), domain, billing.get('subscription_state'))))
    return DirectoryEntry(account_id=account['id'], name=account.get('name') or '', email=account['email'],
                          source=source, through=through if source == 'trial' else None, revision=revision)


def directory(data, query):
    at = now()
    rules = domain_rules(data.accounts)
    paid = {'billing.subscription_state': 'active'}
    if data.live is not None:
        paid['billing.livemode'] = data.live
    match = VISIBLE.copy()
    if query.plan != 'all':
        match['$or' if query.plan == 'premium' else '$nor'] = premium_filter(paid, singapore_date(at), rules)
    if query.search:
        term = re.compile(re.escape(query.search), re.IGNORECASE)
        match['$and'] = [{'$or': [{'name': term}, {'email': term}, {'id': query.search}]}]
    rows = data.accounts.find(match, FIELDS).sort([('email', 1), ('id', 1)]).skip(query.offset).limit(20)
    return Directory(rows=[entry(row, rules, at) for row in rows], total=data.accounts.count_documents(match),
                     domains=[DomainRule(domain=key, revision=value) for key, value in rules.items()])


def change_access(accounts, change):
    domains = accounts.database.premium_domains
    if change.action == 'add':
        try:
            domains.insert_one({'_id': change.domain, 'revision': uuid4().hex})
        except DuplicateKeyError as exc:
            raise HTTPException(409, 'This domain already has Premium access.') from exc
        return
    if change.action == 'remove':
        if not domains.delete_one({'_id': change.domain, 'revision': change.revision.hex}).deleted_count:
            raise HTTPException(409, 'The domain list changed. Refresh and check the domain.')
        return
    at = now()
    match = {**VISIBLE, 'id': str(change.account_id)}
    account = accounts.find_one(match, FIELDS)
    rules = domain_rules(accounts)
    current = entry(account, rules, at) if account else None
    if not current or current.revision != change.revision:
        raise HTTPException(409, STALE)
    if current.source == 'subscription':
        raise HTTPException(409, 'Active subscriptions are managed in Stripe.')
    guard = {**match, **{key: account.get(key) for key in (
        'email', 'account_type', 'premium_trial_through', 'premium_revision', 'excluded_domain', 'premium_welcome')},
        'billing.subscription_state': account.get('billing', {}).get('subscription_state')}
    changes = {'premium_revision': uuid4().hex}
    update = {'$set': changes}
    if change.action == 'grant':
        today = singapore_date(at)
        if change.through is not None and not today <= change.through < today + timedelta(days=365):
            raise HTTPException(422, 'Choose a date within the next 365 days.')
        if current.source not in {'free', 'trial', 'perpetual'}:
            raise HTTPException(409, STALE)
        changes['premium_trial_through'] = change.through.isoformat() if change.through else OPEN_ENDED
    else:
        if current.source == 'free':
            raise HTTPException(409, STALE)
        changes['account_type'] = 'free'
        invite = accounts.database.premium_invites.find_one({'_id': account['email']})
        if invite:
            changes['excluded_invite'] = invite['created_at']
        if domain_access(account, rules):
            changes['excluded_domain'] = rules[account['email'].rsplit('@', 1)[-1]]
        update['$unset'] = {'premium_trial_through': '', 'premium_welcome': '', 'premium_welcome_version': ''}
    if not accounts.update_one(guard, update).modified_count:
        raise HTTPException(409, STALE)
