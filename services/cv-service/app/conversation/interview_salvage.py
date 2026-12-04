from copy import deepcopy
import logging

from app.schemas.interview import InterviewTurn

logger = logging.getLogger(__name__)


def repaired(reason, value=None):
    logger.info('CV interview interpretation repaired reason=%s', reason)
    return value


def is_excerpt(value, answer):
    return isinstance(value, str) and bool(value.strip()) and value in answer


def repair_fact(fact, answer):
    quotes = fact.get('evidence')
    if not isinstance(quotes, list) or not quotes or any(
            not isinstance(ref, dict) or ref.get('source_id') != 'answer'
            or not is_excerpt(ref.get('quote'), answer) for ref in quotes):
        return repaired('non_verbatim_review_fact')
    status = fact.get('status')
    if status in ('denied', 'not_done'):
        return repaired('denial_status', {**fact, 'status': 'not_applicable', 'value': None, 'attribution': 'denied'})
    if status == 'none':
        return repaired('unspecified_status', {**fact, 'status': 'unknown', 'value': None, 'attribution': None})
    value = fact.get('value')
    if status in ('supported', 'partial', 'conflicting') and (
            value is None or isinstance(value, str) and not value.strip()):
        return repaired('missing_review_description')
    return fact


def repair_claim(claim, answer):
    excerpt = claim.get('evidence_excerpt')
    if excerpt is not None and not is_excerpt(excerpt, answer):
        return repaired('non_verbatim_skill_claim')
    fields = claim.get('changed_fields')
    rationale = claim.get('skill_level_rationale')
    if isinstance(fields, list) and 'skill_level' in fields and (
            claim.get('skill_level') is None or not isinstance(rationale, str) or not rationale.strip()
            or not excerpt):
        repaired('incomplete_skill_level')
        fields = [field for field in fields if field != 'skill_level']
        if not fields or not excerpt:
            return None
        return {**claim, 'changed_fields': fields, 'skill_level': None, 'skill_level_rationale': None}
    if excerpt is None:
        return repaired('missing_skill_claim_excerpt')
    return claim


def repair_interpretation(interpretation, answer):
    evidence_removed = False
    for field, repair_item in (('review_evidence', repair_fact), ('claims', repair_claim)):
        values = interpretation.get(field)
        if isinstance(values, list):
            kept = [repair_item(value, answer) if isinstance(value, dict) else repaired('invalid_' + field + '_entry')
                    for value in values]
            interpretation[field] = [value for value in kept if value is not None]
            evidence_removed |= len(interpretation[field]) < len(values)
    dates = interpretation.get('dates')
    if isinstance(dates, dict) and not is_excerpt(dates.get('evidence_excerpt'), answer):
        interpretation['dates'] = repaired('non_verbatim_dates')
        evidence_removed = True
    statement = interpretation.get('statement_excerpt')
    if statement is not None and not is_excerpt(statement, answer):
        interpretation['statement_excerpt'] = repaired('non_verbatim_statement')
        evidence_removed = True
    if evidence_removed:
        if interpretation.get('resolved_uncertainties'):
            interpretation['resolved_uncertainties'] = repaired('resolution_without_original_evidence', [])
        if interpretation.get('resolution') == 'resolved':
            interpretation['resolution'] = repaired('partial_resolution_after_evidence_removal', 'partial')
    return not evidence_removed or any(interpretation.get(field) for field in
        ('review_evidence', 'claims', 'dates', 'statement_excerpt'))


def active_binding(conversation, route, questions):
    active = conversation.get('active_question')
    if active:
        question = questions.get(active['id'])
        if (question and question['status'] == 'unanswered' and question['item_id'] == active['item_id']
                and route.get('_item_id') in (None, active['item_id'])):
            return {'item_id': active['item_id'], 'question_id': active['id']}
    return {}


def normalize_interview_turn(result, conversation, route, questions):
    raw = result.model_dump(mode='json') if isinstance(result, InterviewTurn) else deepcopy(result)
    if not isinstance(raw, dict):
        return raw
    answer = route['_text']
    notes = raw.get('memory_notes')
    if isinstance(notes, list) and len(notes) <= 4:
        raw['memory_notes'] = []
        for note in notes:
            if isinstance(note, dict) and note.get('source_id') == 'answer' and is_excerpt(note.get('quote'), answer):
                raw['memory_notes'].append(note)
            else:
                repaired('non_verbatim_memory_note')
    if raw.get('intent') not in ('answer', 'change'):
        return raw
    actions = raw.get('actions', [])
    interpretations = raw.get('interpretations', [])
    if not (isinstance(actions, list) and len(actions) <= 5 and all(isinstance(a, dict) for a in actions)
            and isinstance(interpretations, list) and len(interpretations) <= 5
            and all(isinstance(i, dict) and isinstance(i.get('item_id'), str) for i in interpretations)):
        return raw

    binding = active_binding(conversation, route, questions)
    active_item = binding.get('item_id')
    source_actions = [a for a in actions if a.get('kind') in ('clarify', 'correct')]
    for action in actions:
        if action.get('kind') != 'add_capability' and action.get('name') is not None:
            action.pop('name')
            repaired('non_manual_action_name')
        if isinstance(action.get('excerpt'), str) and not is_excerpt(action['excerpt'], answer):
            action['excerpt'] = repaired('action_excerpt_replaced_with_answer', answer)
    if raw.get('intent') == 'answer' and raw.get('topic_relevant', True) is True and active_item:
        if len(source_actions) == len(interpretations) == 1 and interpretations[0]['item_id'] == active_item:
            action = source_actions[0]
            if (action.get('kind') == 'clarify' and action.get('item_id') is None
                    and action.get('question_id') in (None, binding['question_id'])
                    and not action.get('candidate_item_ids')):
                action.update(binding)
                repaired('clarify_bound_to_active_question')
        elif (not actions and len(interpretations) == 1 and interpretations[0]['item_id'] == active_item
                and interpretations[0].get('dates') is None
                and any(interpretations[0].get(field) for field in ('claims', 'review_evidence', 'statement_excerpt'))):
            action = {'kind': 'clarify', 'excerpt': answer, **binding}
            actions.append(action)
            source_actions.append(action)
            repaired('missing_clarify_bound_to_active_question')

    retained, emptied = [], set()
    bound_ids = [a.get('item_id') for a in source_actions]
    for interpretation in interpretations:
        item_id = interpretation['item_id']
        if item_id not in bound_ids:
            repaired('unbound_interpretation')
        elif repair_interpretation(interpretation, answer):
            retained.append(interpretation)
        else:
            emptied.add(item_id)
            repaired('empty_interpretation')
    emptied.difference_update(i['item_id'] for i in retained)
    raw['interpretations'] = retained
    raw['actions'] = [a for a in actions if not (
        isinstance(a.get('item_id'), str) and a['item_id'] in emptied
        and (a.get('kind') == 'clarify' or a.get('kind') == 'correct' and not a.get('fields')))]
    return raw
