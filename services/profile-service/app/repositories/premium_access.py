import re
from datetime import timedelta, timezone
from uuid import uuid4

from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError

from app.core.security import digest, now
from app.domain.billing import singapore_date, trial_active
from app.repositories.admin_records import SUMMARY, VISIBLE
from app.repositories.billing import OPEN_ENDED, premium_rules, rule_source
from app.schemas.premium_access import Directory, DirectoryEntry, DomainRule, EmailRule

FIELDS = {**SUMMARY, 'premium_revision': 1, 'premium_welcome': 1}
STALE = 'Access has changed. Refresh the list and check the account before retrying.'


def premium_filter(paid, today, rules):
    conditions = [paid, {'account_type': 'premium'}, {'premium_trial_through': {'$gte': today.isoformat()}}]
    for target, revision in rules.items():
        if '@' in target:
            conditions.append({'email': target, 'excluded_email': {'$ne': revision}})
            continue
        conditions.append({'email': re.compile('@' + re.escape(target) + '$'), 'excluded_domain': {'$ne': revision}})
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
    else:
        source = rule_source(account, rules) or 'free'
    revision = digest(str((account['id'], account['email'], source, through, account.get('premium_revision'),
                           account.get('excluded_email'), rules.get(account['email']),
                           account.get('excluded_domain'), domain, billing.get('subscription_state'))))
    return DirectoryEntry(account_id=account['id'], name=account.get('name') or '', email=account['email'],
                          created_at=account['created_at'].replace(tzinfo=timezone.utc),
                          source=source, through=through if source == 'trial' else None, revision=revision)


def directory(data, query):
    at = now()
    rules = premium_rules(data.accounts)
    paid = {'billing.subscription_state': 'active'}
    if data.live is not None:
        paid['billing.livemode'] = data.live
    match = VISIBLE.copy()
    if query.plan != 'all':
        match['$or' if query.plan == 'premium' else '$nor'] = premium_filter(paid, singapore_date(at), rules)
    if query.search:
        term = re.compile(re.escape(query.search), re.IGNORECASE)
        match['$and'] = [{'$or': [{'name': term}, {'email': term}, {'id': query.search}]}]
    key = ('email', 1) if query.order == 'email' else ('created_at', -1 if query.order == 'newest' else 1)
    rows = data.accounts.find(match, FIELDS).sort([key, ('id', 1)]).skip(query.offset).limit(20)
    return Directory(rows=[entry(row, rules, at) for row in rows], total=data.accounts.count_documents(match),
                     domains=[DomainRule(domain=key, revision=value) for key, value in rules.items() if '@' not in key],
                     emails=[EmailRule(email=key, revision=value) for key, value in rules.items() if '@' in key])


def change_access(accounts, change):
    if change.action in {'add', 'remove', 'add_email', 'remove_email'}:
        collection = accounts.database.premium_domains
        target = change.email if change.action.endswith('_email') else change.domain
        if change.action in {'add', 'add_email'}:
            try:
                collection.insert_one({'_id': target, 'revision': uuid4().hex})
            except DuplicateKeyError as exc:
                raise HTTPException(409, 'This Premium rule already exists.') from exc
        elif not collection.delete_one({'_id': target, 'revision': change.revision.hex}).deleted_count:
            raise HTTPException(409, 'Premium rules changed. Refresh and check the list.')
        return
    at = now()
    match = {**VISIBLE, 'id': str(change.account_id)}
    account = accounts.find_one(match, FIELDS)
    rules = premium_rules(accounts)
    current = entry(account, rules, at) if account else None
    if not current or current.revision != change.revision:
        raise HTTPException(409, STALE)
    if current.source == 'subscription':
        raise HTTPException(409, 'Active subscriptions are managed in Stripe.')
    guard = {**match, **{key: account.get(key) for key in (
        'email', 'account_type', 'premium_trial_through', 'premium_revision', 'excluded_domain', 'excluded_email', 'premium_welcome')},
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
        email = account['email']
        domain = email.rsplit('@', 1)[-1]
        if email in rules:
            changes['excluded_email'] = rules[email]
        if domain in rules:
            changes['excluded_domain'] = rules[domain]
        update['$unset'] = {'premium_trial_through': '', 'premium_welcome': '', 'premium_welcome_version': ''}
    if not accounts.update_one(guard, update).modified_count:
        raise HTTPException(409, STALE)
