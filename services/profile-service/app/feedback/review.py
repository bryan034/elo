import asyncio
import json
from datetime import timedelta, timezone
from uuid import uuid4

from pymongo.errors import PyMongoError

from app.core.security import now
from app.feedback.agent import RunStopped, investigate
from app.feedback.catalogue import DECISIONS_CASES, DEMO, SNAPSHOT
from app.feedback.offline import simulate
from app.feedback.policy import validate
from app.feedback.signals import KEYS, topic_for
from app.schemas.feedback_review import Recommendation, Screening
from app.feedback.tools import ReadTools, issues_from
from app.repositories.product_feedback import Conflict, Unconfirmed
from app.schemas.product_feedback import ReviewCommand


def begin(repo, receipt, revision):
    row = repo.get(receipt)
    if row['revision'] != revision or row['state'] in ('approved', 'rejected', 'erasing'):
        raise Conflict
    if row['state'] == 'running' and row['started'].replace(tzinfo=timezone.utc) > now() - timedelta(seconds=45):
        raise Conflict
    screening_for(row)
    return repo.update(row, state='running', started=now(), review=None, refs=[])


def publish(repo, row, review, refs):
    result = repo.update(row, state='proposed', review={'id': uuid4().hex, **review}, refs=sorted(set(refs)))
    repo.check_sources(result)
    return result


def screening_for(row):
    if row['owner'] != 'decisions-fixture' and 'screening' not in row:
        return None
    try:
        check = Screening.model_validate(row.get('screening'))
    except ValueError:
        raise Conflict from None
    if (row['owner'] != 'decisions-fixture' or row['source'] != 'fixture'
            or (row['area'], row['text']) != DECISIONS_CASES[check.case]
            or topic_for(row['area'], row['text']) not in KEYS):
        raise Conflict
    return check


def reads(repo, row, fixtures):
    check = screening_for(row)
    tools = ReadTools(row, repo.earlier, lambda: issues_from(repo.events(created_in=row['area']), fixtures))
    if check:
        tools.guard['decisions'] = {
            'model': check.model, 'case': check.case, 'status': 'passed',
            'usage': check.model_dump(include={'input_tokens', 'output_tokens'}, exclude_none=True),
        }
    return tools


def run_review(repo, receipt, revision, fixtures=(DEMO,)):
    row = begin(repo, receipt, revision)
    tools = reads(repo, row, fixtures)
    try:
        review = asyncio.run(investigate(tools, simulate))
    except RunStopped as failure:
        return repo.update(row, state='failed', review={'error': failure.reason, 'trace': failure.trace})
    return publish(repo, row, review, tools.refs)


def recheck(repo, row, fixtures):
    review = row['review']
    if review['schema'] != 2 or review['snapshot'] != SNAPSHOT:
        raise Conflict
    tools = reads(repo, row, fixtures)
    if review.get('guard') != tools.guard:
        raise Conflict
    try:
        for step in review['trace']:
            if step['status'] == 'ok':
                tools.dispatch(step['name'], json.dumps(step['args']))
        proposal = review['proposal']
        choice = Recommendation.model_validate({k: proposal[k] for k in Recommendation.model_fields})
        if (tools.evidence != review['evidence'] or sorted(tools.refs) != row['refs']
                or validate(choice, tools).model_dump() != proposal):
            raise Conflict
    except (KeyError, TypeError, ValueError):
        raise Conflict from None


def binding(row):
    proposal = row['review']['proposal']
    return ReviewCommand(revision=row['revision'], proposal_id=row['review']['id'], action=proposal['action'],
                         target=proposal['target'], target_revision=proposal['target_revision'])


def decide(repo, receipt, command, approve, fixtures=(DEMO,)):
    row = repo.get(receipt)
    outcome = 'approved' if approve else 'rejected'
    operation = {'command': command.model_dump(), 'outcome': outcome}

    def confirmed(saved):
        return saved['state'] == outcome and all(saved['decision'][k] == v for k, v in operation.items())

    if confirmed(row):
        return row
    if row['state'] != 'proposed' or binding(row) != command:
        raise Conflict
    if approve:
        repo.check_sources(row)
        recheck(repo, row, fixtures)
    decision = {**operation, 'at': now()}
    if approve and command.action == 'create_issue':
        decision.update(issue='LOCAL-' + receipt.replace('-', ''), created_topic=row['review']['proposal']['category'])
    elif approve and command.action == 'link_issue':
        decision.update(issue=command.target)
    try:
        saved = repo.update(row, state=outcome, decision=decision)
    except (Conflict, Unconfirmed) as error:
        try:
            saved = repo.get(receipt)
        except PyMongoError:
            raise Unconfirmed from None
        if isinstance(error, Conflict) and not confirmed(saved):
            raise Conflict from None
    if confirmed(saved):
        return saved
    if saved['revision'] == row['revision']:
        raise Unconfirmed
    raise Conflict
