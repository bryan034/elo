from collections import Counter, defaultdict
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from bson import ObjectId
from pymongo.errors import DuplicateKeyError

from app.core.security import now
from app.domain.billing import effective_account_type, singapore_date
from app.repositories.billing import TrialRepository
from app.schemas.analytics import EmailGrant

SGT = ZoneInfo('Asia/Singapore')
PREMIUM = ['premium_request', 'premium_waitlist']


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
        day = singapore_date(now())
        key = {'_id': f'{identifier}:{day}'}
        update = {
            '$setOnInsert': {'account_id': identifier, 'day': day.isoformat(),
                             'expires_at': datetime.combine(day + timedelta(days=37), time.min, SGT)},
            '$inc': {f'pages.{event.page}': event.seconds, 'clicks': int(event.buy_week)},
        }
        try:
            self.activity.update_one(key, update, upsert=True)
        except DuplicateKeyError:
            self.activity.update_one(key, update)

    def overview(self, days):
        at = now()
        today = singapore_date(at)
        start = datetime.combine(today - timedelta(days=days - 1), time.min, SGT)
        paid = {'billing.subscription_state': 'active'}
        if self.live is not None:
            paid['billing.livemode'] = self.live
        verified = {'email_verified': True}
        premium = {'$or': [paid, {'account_type': 'premium'}, {'premium_trial_through': {'$gte': today.isoformat()}}]}
        dates = [start.date() + timedelta(days=i) for i in range(-6, days)]
        visits = defaultdict(set)
        users, clicks = set(), Counter()
        pages, seconds = defaultdict(set), Counter()
        for row in self.activity.find({'day': {'$gte': dates[0].isoformat(), '$lte': today.isoformat()}}):
            user = row['account_id']
            visits[row['day']].add(user)
            if row['day'] < start.date().isoformat():
                continue
            users.add(user)
            if row['clicks']:
                clicks[user] += row['clicks']
            for page, duration in row['pages'].items():
                pages[page].add(user)
                seconds[page] += duration
        daily = []
        for index in range(6, len(dates)):
            window = Counter(user for day in dates[index-6:index+1] for user in visits[day.isoformat()])
            regular = {user for user, count in window.items() if count >= 3}
            active = visits[dates[index].isoformat()]
            daily.append(dict(day=dates[index], active=len(active), regular=len(regular & active)))
        earliest = self.activity.find_one({}, {'day': 1}, sort=[('day', 1)])
        return dict(
            start=start, end=at, first_day=earliest and earliest['day'], daily=daily, regular=len(regular),
            accounts=self.accounts.count_documents(verified), premium=self.accounts.count_documents({**verified, **premium}),
            subscriptions=self.accounts.count_documents({**verified, **paid}),
            signups=self.accounts.count_documents({**verified, 'created_at': {'$gte': start}}),
            active=len(users), clickers=len(clicks), clicks=clicks.total(),
            week_interest=self.interest.count_documents({'kind': 'week_tokens', 'created_at': {'$gte': start}}),
            pages=[dict(page=p, users=len(pages[p]), seconds=seconds[p]) for p in pages],
        )

    def requests(self, offset, search):
        match = {'a.email_verified': True}
        if search:
            match['a.email'] = search.strip().casefold()
        result, = self.interest.aggregate([
            {'$match': {'kind': {'$in': PREMIUM}}},
            {'$set': {'direct': {'$eq': ['$kind', 'premium_request']}}},
            {'$sort': {'direct': -1, 'created_at': -1, '_id': -1}},
            {'$group': {'_id': '$account_id', 'entry': {'$first': '$$ROOT'}}},
            {'$lookup': {'from': 'accounts', 'localField': '_id', 'foreignField': 'id', 'as': 'a',
                         'pipeline': [{'$project': {'email': 1, 'email_verified': 1, 'account_type': 1,
                                                  'premium_trial_through': 1, 'admin_grant': 1,
                                                  'billing.subscription_state': 1, 'billing.livemode': 1}}]}},
            {'$unwind': '$a'}, {'$match': match},
            {'$sort': {'entry.created_at': -1, 'entry._id': -1}},
            {'$facet': {'rows': [{'$skip': offset}, {'$limit': 30}], 'count': [{'$count': 'n'}]}},
        ])
        rows = []
        for row in result['rows']:
            account, entry = row['a'], row['entry']
            identifier = str(entry['_id'])
            status = 'eligible'
            if effective_account_type(account, self.live) == 'premium':
                status = 'premium'
            elif 'billing' in account:
                status = 'billing'
            elif account.get('admin_grant', {}).get('request_id') == identifier:
                status = 'expired'
            rows.append(dict(request_id=identifier, email=account['email'], status=status, source=entry['kind'],
                             through=account.get('premium_trial_through'),
                             requested_at=entry['created_at'].replace(tzinfo=timezone.utc)))
        return dict(rows=rows, total=result['count'][0]['n'] if result['count'] else 0)

    def grant(self, grant):
        trials = TrialRepository(self.accounts)
        if isinstance(grant, EmailGrant):
            matches = list(trials.lookup(grant.email).limit(2))
            if len(matches) != 1:
                return False
            return trials.grant(matches[0]['id'], grant.through, email=grant.email, actor=grant.actor)
        entry = self.interest.find_one({'_id': ObjectId(grant.request_id), 'kind': {'$in': PREMIUM}})
        if not entry:
            return False
        for source in PREMIUM:
            latest = self.interest.find_one({'account_id': entry['account_id'], 'kind': source},
                                            sort=[('created_at', -1), ('_id', -1)])
            if latest:
                if latest['_id'] != entry['_id']:
                    return False
                break
        return trials.grant(entry['account_id'], grant.through, request_id=grant.request_id, actor=grant.actor)
