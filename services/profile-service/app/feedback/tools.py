import json
from dataclasses import replace
from functools import cached_property

from app.feedback.catalogue import BLOCK, DEMO, FACTS, SNAPSHOT
from app.feedback.signals import ISSUE_TOPICS, KEYS, tokens, topic_for
from app.schemas.feedback_review import Detail, Lookup, Search, Similar, read_object

_REGISTRY = {
    'search_similar_feedback': (Similar, 'Count earlier reports for this symptom, e.g. notifications, '
                                '["delete","return"], 30 days. Returns references, never other reports’ text.'),
    'search_issues': (Search, 'Search local candidates, e.g. notifications, ["delete","return"]. '
                      'Use get_issue to verify details, including closed matches.'),
    'get_issue': (Detail, 'Inspect a returned issue ID, e.g. DEMO-42, for exclusions, state and revision.'),
    'lookup_product_behavior': (Lookup, 'Read one checked-in fact, e.g. notifications, swipe. '
                                'This snapshot says nothing about a deployed build.'),
}
DEFINITIONS = [{'type': 'function', 'function': {'name': name, 'description': description,
                                                'parameters': schema.model_json_schema()}}
               for name, (schema, description) in _REGISTRY.items()]


def issues_from(events, fixtures=(DEMO,)):
    issues = {issue.id: issue for issue in fixtures}
    for row in events:
        event = row['decision']
        if event.get('created_topic') == 'block':
            issue = replace(BLOCK, id=event['issue'], creator=row['_id'], revision=row['revision'],
                            refs=tuple(row['refs']))
            issues[issue.id] = issue
    return issues


class ReadTools:
    def __init__(self, row, earlier, load_issues):
        self.row = {key: row[key] for key in ('_id', 'created_at', 'area', 'text') if key in row}
        self.topic = topic_for(row['area'], row['text'])
        self.guard = {'scope': self.scope}
        self.earlier = earlier
        self._load_issues = load_issues
        self.candidates = set()
        self.refs = set()
        self.evidence = {}
        self.calls = []

    @cached_property
    def issues(self):
        return self._load_issues()

    @property
    def scope(self):
        if self.topic in KEYS:
            return 'troubleshoot'
        return 'clarify' if self.topic == 'unclear' else self.topic

    @property
    def definitions(self):
        if self.scope != 'troubleshoot':
            return []
        return [d for d in DEFINITIONS if self.topic in ISSUE_TOPICS
                or d['function']['name'] == 'lookup_product_behavior']

    def authorize(self, name, raw):
        if name not in _REGISTRY or len(raw) > 512 or self.scope != 'troubleshoot':
            raise ValueError('Invalid tool request')
        args = _REGISTRY[name][0].model_validate(read_object(raw))
        if getattr(args, 'area', self.row['area']) != self.row['area']:
            raise ValueError('Wrong area')
        if isinstance(args, Lookup):
            if args.topic != self.topic:
                raise ValueError('Wrong symptom')
        elif self.topic not in ISSUE_TOPICS:
            raise ValueError('Issue search unavailable')
        if isinstance(args, Detail) and args.issue_id not in self.candidates:
            raise ValueError('Search first')
        if isinstance(args, Search):
            if set(args.terms) != KEYS[self.topic]:
                raise ValueError('Wrong search terms')
            args.terms = sorted(set(args.terms))
        call = {'name': name, 'args': args.model_dump()}
        if call in self.calls or isinstance(args, Search) and any(c['name'] == name for c in self.calls):
            raise ValueError('Repeated tool request')
        return args

    def dispatch(self, name, raw):
        args = self.authorize(name, raw)
        if isinstance(args, Similar):
            result = self.search_similar_feedback(args)
        elif isinstance(args, Search):
            result = self.search_issues(args)
        elif isinstance(args, Detail):
            result = self.get_issue(args)
        else:
            result = self.lookup_product_behavior(args)
        if result['id'] in self.evidence or len(json.dumps(result)) > 4096:
            raise ValueError('Duplicate or oversized observation')
        for item in result.get('items', []):
            identifier = item['issue_id']
            issue = self.issues[identifier]
            self.candidates.add(identifier)
            if issue.creator:
                self.refs.add(issue.creator)
                self.refs.update(issue.refs)
        self.calls.append({'name': name, 'args': args.model_dump()})
        self.evidence[result['id']] = result
        return result

    def search_similar_feedback(self, args):
        terms = set(args.terms)
        matches = {}
        scanned = 0
        for record in self.earlier(self.row, args.days):
            scanned += 1
            if record['_id'] == self.row['_id']:
                continue
            if topic_for(args.area, record['text']) == self.topic:
                score = len(terms & tokens(record['text']))
                if score:
                    matches[record['_id']] = score
        self.refs.update(matches)
        return {'id': 'similar', 'days': args.days, 'scanned': scanned, 'count': len(matches),
                'including_subject': len(matches) + 1,
                'receipts': sorted(matches, key=matches.get, reverse=True)[:8],
                'rule': 'Newest 200 earlier reports in this area and window. Same symptom and shared terms. '
                        'Unique receipts, excluding this one. Up to eight shown by overlap.'}

    def search_issues(self, args):
        scored = []
        for issue in self.issues.values():
            overlap = len(set(args.terms) & KEYS.get(issue.topic, set()))
            if issue.area == args.area and overlap:
                scored.append((overlap, issue.id))
        items = []
        for _, identifier in sorted(scored, reverse=True)[:6]:
            issue = self.issues[identifier]
            items.append({'issue_id': identifier, 'state': issue.state, 'revision': issue.revision})
        return {'id': 'issues', 'items': items}

    def get_issue(self, args):
        if args.issue_id not in self.candidates:
            raise ValueError('Search first')
        issue = self.issues[args.issue_id]
        return {'id': issue.id, 'topic': issue.topic, 'state': issue.state, 'revision': issue.revision,
                'symptom': issue.symptom, 'exclusions': issue.exclusions}

    def lookup_product_behavior(self, args):
        fact = FACTS[args.topic]
        if fact.area != args.area:
            raise ValueError('No fact for this area')
        return {'id': 'fact:' + args.topic, 'text': fact.text, 'paths': list(fact.paths), 'snapshot': SNAPSHOT}
