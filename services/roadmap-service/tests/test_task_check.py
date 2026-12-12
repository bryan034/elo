"""Pip's "Check yourself" quiz: three task-specific questions, then reviewed answers with a grade."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import anyio
import pytest
from pydantic import ValidationError
from elo_shared.runtime import Problem
from app.planning.task_instructions import TASK_PLANNER_ROLE
from app.schemas.checks import CheckGradeDraft, CheckQuestionsDraft, TaskAskDraft
from planner_fixtures import OWNER, draft
from test_editable_tasks import by_title, definition, save
from test_planner_flow import H, PREFIX, Clock, Scripted, Sources, accepted, chat, client_for, long_draft, read
from test_roadmap_visibility import LOCKED_CHECKPOINT, LOCKED_TASK_ID, LOCKED_TEXT, with_locked_content

QUESTIONS = ['What does the recording show?', 'Why explain the project aloud?', 'How would you check the recording is clear?']


def review(verdict='correct', score=9, **changes):
    return {'verdict': verdict, 'score': score, 'right': 'Named the goal.', 'missing': None,
            'explanation': 'The recording explains the project in plain words.', **changes}


GRADE = {'reviews': [review(), review('partial', 6, missing='Left out the audience.'), review('incorrect', 2, right=None)],
         'summary': 'You know what the task produces; revisit why it matters.'}


class Quiz(Scripted):
    """Validates scripted quiz replies like the provider adapter: invalid output becomes a 502 after its retries."""
    def __init__(self, *replies):
        super().__init__([draft()])
        self.replies = list(replies)

    async def generate(self, schema, instructions, context):
        if schema not in (CheckQuestionsDraft, CheckGradeDraft, TaskAskDraft):
            return await super().generate(schema, instructions, context)
        self.contexts.append(context)
        self.instructions.append(instructions)
        try:
            return schema.model_validate(self.replies.pop(0))
        except ValidationError:
            raise Problem('The adviser could not produce a valid response.', 502, 'model_output') from None


def ask(client, **body):
    return client.post(PREFIX + '/tasks/check/questions', headers=H, json=body)


def grade(client, **body):
    return client.post(PREFIX + '/tasks/check/grade', headers=H, json=body)


def answers():
    return [{'question': q, 'answer': f'My answer {n}.'} for n, q in enumerate(QUESTIONS)]


def quiz_task(client):
    state = save(client, 'add', accepted(client), task=definition())
    return state, by_title(state, 'Practise explaining a project')


def test_questions_are_about_the_task_vary_and_save_nothing():
    model = Quiz({'questions': QUESTIONS}, {'questions': ['A?', 'B?', 'C?']})
    with client_for(model) as client:
        state, task = quiz_task(client)
        first = ask(client, task_id=task['id'])
        assert first.status_code == 200, first.text
        assert first.json() == {'task_id': task['id'], 'questions': QUESTIONS, 'allowance': None}
        context = model.contexts[-1]
        assert context['task']['title'] == task['title'] and context['task']['completion_outcome'] == task['completion_outcome']
        assert len(context['angles']) == 3 and context['avoid'] == []
        assert 'json' in model.instructions[-1]
        assert ask(client, task_id=task['id'], avoid=QUESTIONS).status_code == 200
        assert model.contexts[-1]['avoid'] == QUESTIONS and model.contexts[-1]['variation'] != context['variation']
        assert read(client)['version'] == state['version']


@pytest.mark.parametrize('reply', [
    {'questions': QUESTIONS[:2]},
    {'questions': QUESTIONS + ['A fourth?']},
    {'questions': [QUESTIONS[0], '  ', QUESTIONS[2]]},
    {'questions': QUESTIONS, 'answers': ['leaked']},
])
def test_malformed_questions_are_rejected(reply):
    with client_for(Quiz(reply)) as client:
        _, task = quiz_task(client)
        response = ask(client, task_id=task['id'])
        assert response.status_code == 502 and response.json()['code'] == 'model_output'


def test_repeated_questions_are_rejected():
    with client_for(Quiz({'questions': [QUESTIONS[0], QUESTIONS[0].upper(), QUESTIONS[2]]})) as client:
        _, task = quiz_task(client)
        assert ask(client, task_id=task['id']).status_code == 502


def test_grade_reviews_each_answer_and_scores_overall_understanding():
    model = Quiz(GRADE)
    with client_for(model) as client:
        state, task = quiz_task(client)
        response = grade(client, task_id=task['id'], answers=answers())
        assert response.status_code == 200, response.text
        result = response.json()
        assert result['score'] == 6 and result['understanding'] == 'partial' and result['summary'] == GRADE['summary']
        assert [r['verdict'] for r in result['reviews']] == ['correct', 'partial', 'incorrect']
        assert [r['question'] for r in result['reviews']] == QUESTIONS
        assert result['reviews'][1]['missing'] == 'Left out the audience.' and result['reviews'][2]['right'] is None
        assert model.contexts[-1]['answers'] == answers() and 'json' in model.instructions[-1]
        assert read(client)['version'] == state['version']


@pytest.mark.parametrize('scores,level', [([10, 8, 7], 'strong'), ([5, 5, 4], 'partial'), ([0, 2, 9], 'needs_review')])
def test_understanding_follows_the_rounded_mean(scores, level):
    reply = {'reviews': [review(score=s) for s in scores], 'summary': 'Done.'}
    with client_for(Quiz(reply)) as client:
        _, task = quiz_task(client)
        assert grade(client, task_id=task['id'], answers=answers()).json()['understanding'] == level


@pytest.mark.parametrize('reply', [
    {'reviews': [review(), review()], 'summary': 'Short.'},
    {'reviews': [review(score=11), review(), review()], 'summary': 'Too high.'},
    {'reviews': [review(verdict='great'), review(), review()], 'summary': 'Unknown verdict.'},
    {'reviews': [review(), review(), review(explanation='')], 'summary': 'Empty.'},
])
def test_malformed_grades_are_rejected(reply):
    with client_for(Quiz(reply)) as client:
        _, task = quiz_task(client)
        assert grade(client, task_id=task['id'], answers=answers()).status_code == 502


def test_grade_needs_three_answered_questions():
    with client_for(Quiz()) as client:
        _, task = quiz_task(client)
        assert grade(client, task_id=task['id'], answers=answers()[:2]).status_code == 422
        blank = answers()
        blank[0]['answer'] = '   '
        assert grade(client, task_id=task['id'], answers=blank).status_code == 422


def test_quiz_is_owner_scoped_and_needs_a_task():
    sources = Sources()
    model = Quiz({'questions': QUESTIONS})
    with client_for(model, sources) as client:
        _, task = quiz_task(client)
        assert ask(client, task_id='missing').status_code == 404
        sources.owner = '22222222-2222-4222-8222-222222222222'
        assert ask(client, task_id=task['id']).status_code == 404
        assert grade(client, task_id=task['id'], answers=answers()).status_code == 404
        assert model.replies == [{'questions': QUESTIONS}]


def test_quiz_needs_a_session():
    with client_for(Quiz()) as client:
        assert client.post(PREFIX + '/tasks/check/questions', json={'task_id': 'x'}).status_code == 401

def test_free_quizzes_reset_at_singapore_midnight_and_grading_stays_available():
    sources = Sources()
    clock = Clock()
    model = Quiz(*([{'questions': QUESTIONS}] * 3), GRADE, {'questions': QUESTIONS})
    with client_for(model, sources, clock) as client:
        _, task = quiz_task(client)
        sources.account_type = 'free'
        clock.now = datetime(2030, 12, 31, 15, 59, 59, tzinfo=timezone.utc)
        for used in range(1, 4):
            response = ask(client, task_id=task['id'], avoid=QUESTIONS if used > 1 else [])
            assert response.status_code == 200, response.text
            assert response.json()['allowance'] == {
                'monthly_limit': 3, 'used': used, 'resets_at': '2030-12-31T16:00:00+00:00',
            }
        blocked = ask(client, task_id=task['id'])
        assert blocked.status_code == 429
        assert blocked.json()['code'] == 'quiz_monthly_allowance'
        assert grade(client, task_id=task['id'], answers=answers()).status_code == 200
        clock.now = datetime(2030, 12, 31, 16, tzinfo=timezone.utc)
        assert ask(client, task_id=task['id']).json()['allowance'] == {
            'monthly_limit': 3, 'used': 1, 'resets_at': '2031-01-31T16:00:00+00:00',
        }


def test_premium_quizzes_remain_unlimited_without_changing_version():
    with client_for(Quiz(*([{'questions': QUESTIONS}] * 4))) as client:
        state, task = quiz_task(client)
        for _ in range(4):
            response = ask(client, task_id=task['id'])
            assert response.status_code == 200
            assert response.json()['allowance'] is None
        assert read(client)['version'] == state['version']


def test_failed_model_output_leaves_free_quiz_allowance_intact():
    sources = Sources()
    duplicate = [QUESTIONS[0], QUESTIONS[0], QUESTIONS[2]]
    model = Quiz({'questions': []}, {'questions': duplicate}, {'questions': QUESTIONS})
    with client_for(model, sources) as client:
        state, task = quiz_task(client)
        sources.account_type = 'free'
        for _ in range(2):
            assert ask(client, task_id=task['id']).status_code == 502
        assert read(client)['version'] == state['version']
        assert ask(client, task_id=task['id']).json()['allowance']['used'] == 1


def test_concurrent_free_quizzes_can_only_claim_three_slots():
    class ConcurrentQuiz(Quiz):
        async def generate(self, schema, instructions, context):
            reply = await super().generate(schema, instructions, context)
            if schema is CheckQuestionsDraft:
                if len(self.replies) == 3:
                    self.ready = anyio.Event()
                if not self.replies:
                    self.ready.set()
                with anyio.fail_after(5):
                    await self.ready.wait()
            return reply

    sources = Sources()
    model = ConcurrentQuiz(*([{'questions': QUESTIONS}] * 4))
    with client_for(model, sources) as client:
        _, task = quiz_task(client)
        sources.account_type = 'free'
        with ThreadPoolExecutor(max_workers=4) as pool:
            pending = [pool.submit(ask, client, task_id=task['id']) for _ in range(4)]
            responses = [future.result() for future in pending]
        assert sorted(response.status_code for response in responses) == [200, 200, 200, 429]
        assert sorted(response.json()['allowance']['used'] for response in responses if response.is_success) == [1, 2, 3]
        assert next(response for response in responses if response.status_code == 429).json()['code'] == 'quiz_monthly_allowance'


def question(client, **body):
    return client.post(PREFIX + '/tasks/ask', headers=H, json=body)


def test_pip_answers_a_question_about_the_task_and_saves_nothing():
    model = Quiz({'reply': 'Start by writing three bullet points.'})
    with client_for(model, Sources()) as client:
        state, task = quiz_task(client)
        messages = [{'role': 'user', 'content': 'Where should I start?'}]
        response = question(client, task_id=task['id'], messages=messages)
        assert response.status_code == 200, response.text
        assert response.json() == {'task_id': task['id'], 'reply': 'Start by writing three bullet points.'}
        assert model.contexts[-1]['task']['title'] == 'Practise explaining a project'
        assert model.contexts[-1]['messages'] == messages
        assert 'json' in model.instructions[-1]
        assert read(client)['version'] == state['version']


def test_task_questions_need_an_owned_task_and_end_with_the_user():
    with client_for(Quiz(), Sources()) as client:
        _, task = quiz_task(client)
        asked = {'role': 'user', 'content': 'What does this task do?'}
        assert question(client, task_id='missing', messages=[asked]).status_code == 404
        assert question(client, task_id=task['id'], messages=[]).status_code == 422
        assert question(client, task_id=task['id'], messages=[asked, {'role': 'pip', 'content': 'Hi'}]).status_code == 422


def test_task_planner_uses_the_current_task_and_only_its_visible_goals():
    sources = Sources()
    model = Quiz({'reply': 'Start with the endpoint.'}, {'reply': 'Check the test.'})
    model.plans = [long_draft()]
    with client_for(model, sources) as client:
        store, _ = with_locked_content(client)
        planner = store.data[OWNER]['planner']
        task = planner['active']['editable_tasks'][0]
        task.update(steps=[{'text': 'Write the endpoint.', 'minutes': 60}], outcome='A working endpoint.',
                    checkpoint_key='checkpoint-3', evidence_note='Unrelated private evidence')
        checkpoint = planner['active']['milestones'][0]['checkpoints'][0]
        checkpoint.update(project='Build an API.', done_when='All tests pass.')
        messages = [{'role': 'user', 'content': 'Earlier' * 250}] * 10 + [{'role': 'user', 'content': 'How do I start?'}]
        assert question(client, task_id=task['id'], messages=messages).status_code == 200
        context = model.contexts[-1]
        assert TASK_PLANNER_ROLE in model.instructions[-1]
        assert set(context) == {'task', 'messages'}
        assert len(context['messages']) == 7 and context['messages'][-1] == messages[-1]
        assert len(context['messages'][0]['content']) < len(messages[0]['content'])
        brief = context['task']
        assert brief['steps'] == task['steps'] and brief['skills'] == ['Python']
        assert brief['outcome'] == task['outcome'] and brief['completion_outcome'] == task['completion_outcome']
        assert brief['checkpoint'] == {'title': LOCKED_CHECKPOINT, 'project': 'Build an API.', 'done_when': 'All tests pass.'}
        assert brief['week']['objective'] == planner['outline_active']['weeks'][0]['objective']
        assert LOCKED_TEXT not in str(context) and task['evidence_note'] not in str(context)
        sources.account_type = 'free'
        assert question(client, task_id=task['id'], messages=messages).status_code == 200
        assert 'checkpoint' not in model.contexts[-1]['task']
        assert question(client, task_id=LOCKED_TASK_ID, messages=messages).status_code == 404
        sources.owner = '22222222-2222-4222-8222-222222222222'
        assert question(client, task_id=task['id'], messages=messages).status_code == 404


def test_adviser_delegates_questions_and_followups_without_applying_any_changes():
    model = Quiz({'reply': 'Write the test.'}, {'reply': 'Run it with pytest.'})
    with client_for(model) as client:
        before = accepted(client)
        session = before['planner']['active_sessions'][0]
        enquiry = {'reply': 'Untrusted router answer.', 'task_question': {'task_id': session['task_id']},
                   'settings': {'weekly_minutes': 120}, 'revision_instruction': 'Replace the plan.',
                   'task_actions': [{'kind': 'complete', 'session_id': session['id']}]}
        model.chats.extend([enquiry, enquiry])
        first = chat(client, before, 'How do I complete the endpoint task?')
        assert first['messages'][-1]['content'] == 'Write the test.'
        second = chat(client, first, 'And how do I run it?')
        assert second['messages'][-1]['content'] == 'Run it with pytest.'
        assert model.contexts[-1]['messages'] == [
            {'role': 'user', 'content': 'How do I complete the endpoint task?'},
            {'role': 'pip', 'content': 'Write the test.'},
            {'role': 'user', 'content': 'And how do I run it?'}]
        assert TASK_PLANNER_ROLE in model.instructions[-1]
        assert model.contexts[-1]['task']['title'] == session['title']
        for key in ('active', 'config', 'week_blocks', 'outline_active'):
            assert second['planner'][key] == before['planner'][key]


@pytest.mark.parametrize('task_id', [None, LOCKED_TASK_ID])
def test_adviser_asks_for_clarification_when_the_task_is_not_listed(task_id):
    model = Quiz()
    model.plans = [long_draft()]
    with client_for(model, Sources('free')) as client:
        with_locked_content(client)
        before = read(client)
        model.chats.append({'reply': 'Wrong task.', 'task_question': {'task_id': task_id},
                            'task_curation': {'request': 'Add a task.'}})
        after = chat(client, before, 'What is this task for?')
        assert after['messages'][-1]['content'].startswith('Which task')
        assert model.schemas[-1] == 'ChatTurn' and LOCKED_TEXT not in str(model.contexts[-1])
        assert after['planner']['active'] == before['planner']['active']
