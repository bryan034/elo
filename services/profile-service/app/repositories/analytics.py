from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError

from app.core.security import digest, now
from app.domain.billing import effective_account_type, singapore_date
from app.repositories.admin_records import SUMMARY, VISIBLE, summary
from app.repositories.billing import TrialRepository, rule_access, premium_rules
from app.repositories.premium_access import premium_filter
from app.schemas.analytics import EmailGrant
from app.schemas.records import UserResults

SGT = ZoneInfo('Asia/Singapore')
ACTIVITY_DAYS = 37
CONFIRMED_INTEREST = {'expires_at': {'$exists': False}}


class Analytics:
    def __init__(self, repository):
        self.accounts = repository.accounts
        self.live = repository.billing_livemode
        self.activity = self.accounts.database.daily_activity
        self.interest = self.accounts.database.purchase_interest

    def indexes(self):
        self.activity.create_index('expires_at', expireAfterSeconds=0)
        self.activity.create_index('day')
        self.activity.create_index('account_id')
        self.interest.create_index([('kind', 1), ('created_at', -1)])
        self.interest.create_index([('account_id', 1), ('kind', 1), ('created_at', -1)])

    def record(self, identifier, event):
        at = now()
        day = singapore_date(at)
        key = {'_id': f'{identifier}:{day}'}
        update = {
            '$setOnInsert': {'account_id': identifier, 'day': day.isoformat(),
                             'expires_at': at + timedelta(minutes=5)},
            '$inc': {f'pages.{event.page}': event.seconds, 'clicks': int(event.buy_week)},
        }
        result = None
        try:
            result = self.activity.update_one(key, update, upsert=True)
        except DuplicateKeyError:
            result = self.activity.update_one(key, update)
        finally:
            if result is None or result.upserted_id is not None:
                active = self.accounts.find_one({'id': identifier, 'deletion': {'$exists': False}}, {'_id': 1})
                if not active:
                    self.activity.delete_one(key)
        if result.upserted_id is None:
            return bool(result.matched_count)
        if not active:
            return False
        expiry = datetime.combine(day + timedelta(days=ACTIVITY_DAYS), time.min, SGT)
        return bool(self.activity.update_one(key, {'$set': {'expires_at': expiry}}).matched_count)

    def account_activity(self, identifier):
        today = singapore_date(now())
        start = (today - timedelta(days=29)).isoformat()
        week = (today - timedelta(days=6)).isoformat()
        days = self.activity.distinct('day', {'account_id': identifier, 'day': {'$gte': start, '$lte': today.isoformat()}})
        return max(days, default=None), sum(day >= week for day in days)

    def active_users(self, query):
        today = singapore_date(now())
        if not today - timedelta(days=29) <= query.day <= today:
            raise HTTPException(422, 'Select a day in the last 30 days.')
        start = (today - timedelta(days=29)).isoformat()
        week = (today - timedelta(days=6)).isoformat()
        selected = query.day.isoformat()
        last = {}
        days = Counter()
        on_day = set()
        for row in self.activity.find({'day': {'$gte': start, '$lte': today.isoformat()}}, {'account_id': 1, 'day': 1}):
            identifier, day = row['account_id'], row['day']
            last[identifier] = max(day, last.get(identifier, ''))
            if day == selected:
                on_day.add(identifier)
            if day >= week:
                days[identifier] += 1
        groups = {'day': on_day, 'week': set(days), 'month': set(last),
                  'regular': {key for key, count in days.items() if count >= 3},
                  'daily': {key for key, count in days.items() if count == 7}}
        visible = set(self.accounts.distinct('id', {**VISIBLE, 'id': {'$in': list(last)}}))
        counts = {key: len(group & visible) for key, group in groups.items()}
        match = {**VISIBLE, 'id': {'$in': list(groups[query.cohort])}}
        rules = premium_rules(self.accounts)
        rows = []
        for account in self.accounts.find(match, SUMMARY).sort([('email', 1), ('id', 1)]).skip(query.offset).limit(20):
            account['rule_premium'] = rule_access(account, rules)
            identifier = account['id']
            rows.append(summary(account, self.live, last[identifier], days[identifier]))
        return UserResults(rows=rows, total=counts[query.cohort], counts=counts)

    def overview(self, days, first=None, last=None):
        at = now()
        today = singapore_date(at)
        earliest = self.activity.find_one({}, {'day': 1}, sort=[('day', 1)])
        all_time = days == 'all'
        if days == 'custom':
            if not first or not last or not date(1970, 1, 1) <= first <= last <= today:
                raise HTTPException(422, 'Choose a valid date range ending today or earlier.')
            if last < today:
                at = datetime.combine(last, time.max, SGT)
        elif first or last:
            raise HTTPException(422, 'Dates require a custom period.')
        elif all_time:
            first = min(today, date.fromisoformat(earliest['day'])) if earliest else today
            for collection, match in ((self.accounts, VISIBLE), (self.interest, CONFIRMED_INTEREST)):
                row = collection.find_one({**match, 'created_at': {'$type': 'date'}},
                                          {'created_at': 1}, sort=[('created_at', 1)])
                if row:
                    first = min(first, singapore_date(row['created_at'].replace(tzinfo=timezone.utc)))
        else:
            first = today - timedelta(days=int(days) - 1)
        last = last or today
        days = (last - first).days + 1
        start = datetime.combine(first, time.min, SGT)
        interest = {**CONFIRMED_INTEREST, 'created_at': {'$gte': start, '$lte': at}}
        paid = {'billing.subscription_state': 'active'}
        if self.live is not None:
            paid['billing.livemode'] = self.live
        verified = {'email_verified': True, 'deletion': {'$exists': False}}
        premium = {'$or': premium_filter(paid, today, premium_rules(self.accounts))}
        activity_start = max(first, today - timedelta(days=ACTIVITY_DAYS - 1))
        dates = [activity_start + timedelta(days=i) for i in range(-6, (last - activity_start).days + 1)]
        visits = defaultdict(set)
        users, clicks = Counter(), Counter()
        pages, seconds = defaultdict(set), Counter()
        for row in self.activity.find({'day': {'$gte': (activity_start - timedelta(days=6)).isoformat(), '$lte': last.isoformat()}}):
            user = row['account_id']
            visits[row['day']].add(user)
            if row['day'] < activity_start.isoformat():
                continue
            users[user] += 1
            if row['clicks']:
                clicks[user] += row['clicks']
            for page, duration in row['pages'].items():
                pages[page].add(user)
                seconds[page] += duration
        daily = []
        regular = set()
        for index in range(6, len(dates)):
            window = Counter(user for day in dates[index-6:index+1] for user in visits[day.isoformat()])
            regular = {user for user, count in window.items() if count >= 3}
            active = visits[dates[index].isoformat()]
            daily.append(dict(day=dates[index], active=len(active), regular=len(regular & active)))
        return dict(
            start=start, end=at, first_day=earliest and earliest['day'], daily=daily, regular=len(regular),
            accounts=self.accounts.count_documents(verified), premium=self.accounts.count_documents({**verified, **premium}),
            subscriptions=self.accounts.count_documents({**verified, **paid}),
            signups=self.accounts.count_documents({**verified, 'created_at': {'$gte': start, '$lte': at}}),
            previous_signups=None if all_time else self.accounts.count_documents({**verified, 'created_at': {
                '$gte': start - timedelta(days=days), '$lte': at - timedelta(days=days)}}),
            repeat_users=sum(count >= 2 for count in users.values()),
            waitlist_clickers=next(self.interest.aggregate([
                {'$match': {**interest, 'kind': 'premium_waitlist'}},
                {'$group': {'_id': '$account_id'}},
                {'$count': 'total'},
            ]), {'total': 0})['total'],
            active=len(users), clickers=len(clicks), clicks=clicks.total(),
            week_interest=self.interest.count_documents({**interest, 'kind': 'week_tokens'}),
            pages=[dict(page=p, users=len(pages[p]), seconds=seconds[p]) for p in pages],
        )

    def matches(self, submissions, search=''):
        if search and search not in submissions:
            return
        emails = [search] if search else list(submissions)
        accounts = defaultdict(list)
        rules = premium_rules(self.accounts)
        fields = {'excluded_domain': 1, 'excluded_email': 1, 'id': 1, 'email': 1, 'account_type': 1, 'billing.subscription_state': 1,
                  'billing.livemode': 1, 'premium_trial_through': 1, 'admin_grant.submitted_at': 1}
        for account in self.accounts.find({'email_verified': True, 'email': {'$in': emails},
                                           'deletion': {'$exists': False}}, fields):
            accounts[account['email']].append(account)
        for email, group in accounts.items():
            if len(group) != 1:
                continue
            account, = group
            account['rule_premium'] = rule_access(account, rules)
            submission = submissions[email]
            identifier = digest(f"{account['id']}:{email}:{submission.identifier}:{submission.submitted.isoformat()}")
            at = submission.submitted
            yield account, identifier, at.replace(microsecond=at.microsecond // 1000 * 1000)

    def requests(self, offset, search, submissions):
        rows = []
        for account, identifier, submitted in self.matches(submissions, search.strip().casefold()):
            status = 'eligible'
            used = account.get('admin_grant', {}).get('submitted_at')
            if effective_account_type(account, self.live) == 'premium':
                status = 'premium'
            elif 'billing' in account:
                status = 'billing'
            elif used and used.replace(tzinfo=timezone.utc) >= submitted:
                status = 'expired'
            rows.append(dict(request_id=identifier, email=account['email'], status=status, source='google_forms',
                             through=account.get('premium_trial_through'), requested_at=submitted))
        rows.sort(key=lambda row: (row['requested_at'], row['request_id']), reverse=True)
        return dict(rows=rows[offset:offset+30], total=len(rows))

    def grant(self, grant, submissions):
        by_email = isinstance(grant, EmailGrant)
        for account, identifier, submitted in self.matches(submissions, grant.email if by_email else ''):
            if by_email or identifier == grant.request_id:
                if account['rule_premium']:
                    return False
                return TrialRepository(self.accounts).grant(
                    account['id'], grant.through or date.max, request_id=identifier, email=account['email'],
                    actor=grant.actor, submitted_at=submitted, source='email' if by_email else 'request')
        return False
