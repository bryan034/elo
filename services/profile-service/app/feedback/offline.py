"""Deterministic chat-completion simulator. Only receives the same messages as the live adapter."""
import json

from app.feedback.agent import Reply
from app.feedback.catalogue import BLOCK, RESTORE
from app.feedback.policy import LIMITS
from app.schemas.feedback_review import Recommendation
from app.feedback.signals import KEYS, reproducible, topic_for


async def simulate(messages, definitions):
    report = json.loads(messages[1]['content'])
    area, text = report['area'], report['text']
    topic = topic_for(area, text)
    observations = [json.loads(m['content']) for m in messages if m['role'] == 'tool']
    evidence = {item['id']: item for item in observations if 'id' in item}
    calls = []

    def request(name, **args):
        calls.append({'type': 'function', 'id': f'fixture_{len(messages)}_{len(calls)}',
                      'function': {'name': name, 'arguments': json.dumps(args)}})

    if topic in KEYS and not observations:
        if topic in ('restore', 'block'):
            terms = sorted(KEYS[topic])
            request('search_similar_feedback', area=area, terms=terms, days=30)
            request('search_issues', area=area, terms=terms)
        request('lookup_product_behavior', area=area, topic=topic)

    candidates = evidence.get('issues', {}).get('items', [])
    for candidate in candidates:
        if candidate['issue_id'] not in evidence:
            request('get_issue', issue_id=candidate['issue_id'])
    if calls:
        return Reply({'role': 'assistant', 'tool_calls': calls})

    action, target, revision = 'clarify', None, None
    if topic == 'incident':
        action = 'escalate'
    elif topic == 'swipe' and 'fact:swipe' in evidence:
        action = 'explain'
    elif topic == 'restore' or (topic == 'block' and reproducible(text)):
        if len(candidates) == 1:
            issue = evidence[candidates[0]['issue_id']]
            pattern = RESTORE if topic == 'restore' else BLOCK
            if (issue['state'] == 'open' and issue['topic'] == topic and issue['symptom'] == pattern.symptom
                    and issue['exclusions'] == pattern.exclusions):
                action, target, revision = 'link_issue', issue['id'], issue['revision']
        elif not candidates and topic == 'block' and 'issues' in evidence:
            action = 'create_issue'
    missing = 'none'
    if action == 'clarify':
        missing = {'linkedin': 'build_browser_steps', 'review': 'review_step'}.get(topic, 'reproduction')
    choice = Recommendation(area=area, category=topic, action=action, evidence_ids=['report', *evidence],
                            severity={'escalate': 'high', 'explain': 'low'}.get(action, 'medium'),
                            uncertainty=LIMITS[action], missing_information=missing, target=target,
                            target_revision=revision)
    return Reply({'role': 'assistant', 'content': choice.model_dump_json()})
