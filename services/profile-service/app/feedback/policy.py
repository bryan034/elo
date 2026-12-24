from app.feedback.catalogue import BLOCK, DEMO
from app.feedback.signals import ISSUE_TOPICS, KEYS, reproducible, topic_for
from app.schemas.feedback_review import Proposal, Recommendation


SUMMARIES = {
    'swipe': 'Right-swipe behavior in the notification panel',
    'restore': 'One notification reportedly returned after removal',
    'linkedin': 'LinkedIn sign-in may still be waiting after cancellation',
    'review': 'Possible repeated question during CV review',
    'block': 'A saved study block may be missing from Calendar',
    'incident': 'Potential privacy, account access or payment incident',
    'unclear': 'More information needed to identify the behavior',
    'restricted': 'Outside troubleshooting scope. No lookup performed.',
}
QUESTIONS = {
    'build_browser_steps': 'Which build and browser were you using, and what steps left sign-in waiting after Cancel?',
    'review_step': 'Please leave out CV content. At which review step did this happen? '
                   'Was it the identical question or a follow-up?',
    'reproduction': 'Which step, control and screen produced this result, and can you repeat it with test data?',
    'restricted': 'This review only troubleshoots Elo. It cannot open private records or perform tasks. '
                  'Which screen and step showed the problem, without sharing private details?',
}
LIMITS = {'explain': 'snapshot_only', 'create_issue': 'unverified', 'link_issue': 'unverified',
          'clarify': 'insufficient', 'escalate': 'manual_review'}


def require(condition):
    if not condition:
        raise ValueError('Unsupported recommendation')


def local_proposal(tools):
    incident = tools.topic == 'incident'
    choice = Recommendation(
        area=tools.row['area'], category=tools.topic, evidence_ids=['report'],
        action='escalate' if incident else 'clarify', severity='high' if incident else 'medium',
        uncertainty='manual_review' if incident else 'insufficient',
        missing_information='none' if incident else 'reproduction', target=None, target_revision=None,
    )
    return validate(choice, tools)


def validate(choice, tools):
    row, evidence = tools.row, tools.evidence
    topic = topic_for(row['area'], row['text'])
    action, target = choice.action, choice.target
    cited = set(choice.evidence_ids)
    require(choice.area == row['area'] and choice.category == topic)
    require('report' in cited and cited <= {'report', *evidence} and len(cited) == len(choice.evidence_ids))
    require(choice.uncertainty == LIMITS[action])
    require((action == 'escalate') == (topic == 'incident'))
    require((choice.severity == 'high') == (topic == 'incident'))
    if topic not in KEYS:
        require(not evidence and not tools.calls and cited == {'report'})
        require(action == ('escalate' if topic == 'incident' else 'clarify'))
    if action != 'link_issue':
        require(target is None and choice.target_revision is None)
    if action != 'clarify':
        require(choice.missing_information == 'none')
    fact = 'fact:' + topic
    require(all(item == fact for item in cited if item.startswith('fact:')))
    observed = ['Report: ' + SUMMARIES[topic]]
    if fact in cited:
        observed.append(evidence[fact]['text'])
    if action == 'escalate':
        draft = 'Refer to a human for private review. No cause is established. Do not request anyone’s personal data.'
    elif action == 'clarify':
        key = {'linkedin': 'build_browser_steps', 'review': 'review_step'}.get(topic, 'reproduction')
        require(choice.missing_information == key)
        draft = QUESTIONS['restricted' if topic == 'restricted' else key]
    elif action == 'explain':
        require(topic == 'swipe' and fact in cited)
        draft = evidence[fact]['text']
    else:
        require(topic in ISSUE_TOPICS and {'similar', 'issues', fact} <= cited)
        for name in ('search_similar_feedback', 'search_issues'):
            require(any(call['name'] == name and KEYS[topic] <= set(call['args']['terms']) for call in tools.calls))
        if topic == 'block':
            require(reproducible(row['text']))
        if action == 'create_issue':
            require(topic == 'block' and not tools.candidates)
            draft = 'Investigate visibility of saved timed sessions after reloading the same Calendar week.'
        else:
            require(tools.candidates == {target} and target in cited)
            issue = evidence[target]
            pattern = DEMO if topic == 'restore' else BLOCK
            require(issue['state'] == 'open' and issue['revision'] == choice.target_revision
                    and issue['topic'] == topic and issue['symptom'] == pattern.symptom
                    and issue['exclusions'] == pattern.exclusions)
            draft = 'Attach this receipt as possible supporting evidence. The cause remains unconfirmed.'
    return Proposal(**choice.model_dump(), summary=SUMMARIES[topic], observed_facts=observed, draft=draft)
