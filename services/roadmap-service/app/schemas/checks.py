"""Pip's help on one task: the "Check yourself" quiz and free-form questions."""
from typing import Annotated, Literal
from pydantic import Field, StringConstraints, field_validator
from .base import Contract
from .tasks import CheckQuestion, Key

QUIZ_LENGTH=3
Answer=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=2000)]
Feedback=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=800)]
Verdict=Literal['correct','partial','incorrect']
Understanding=Literal['strong','partial','needs_review']

class CheckQuestionsRequest(Contract):
    task_id:Key
    avoid:list[CheckQuestion]=Field(default_factory=list,max_length=12,description='Questions asked in earlier attempts, so new ones differ.')

class CheckQuestionsDraft(Contract):
    questions:list[CheckQuestion]=Field(min_length=QUIZ_LENGTH,max_length=QUIZ_LENGTH)

class QuizAllowance(Contract):
    monthly_limit:int
    used:int
    resets_at:str

class CheckQuestions(CheckQuestionsDraft):
    task_id:str
    allowance:QuizAllowance|None

class CheckAnswer(Contract):
    question:CheckQuestion
    answer:Answer

class CheckGradeRequest(Contract):
    task_id:Key
    answers:list[CheckAnswer]=Field(min_length=QUIZ_LENGTH,max_length=QUIZ_LENGTH)

class AnswerReview(Contract):
    verdict:Verdict
    score:int=Field(strict=True,ge=0,le=10,description='How well this answer shows understanding, out of 10.')
    right:Feedback|None=Field(default=None,description='What the answer got right; null when nothing.')
    missing:Feedback|None=Field(default=None,description='What was missing or wrong; null when nothing.')
    explanation:Feedback

class CheckGradeDraft(Contract):
    reviews:list[AnswerReview]=Field(min_length=QUIZ_LENGTH,max_length=QUIZ_LENGTH)
    summary:Feedback

class ReviewedAnswer(AnswerReview):
    question:str
    answer:str

class CheckGrade(Contract):
    task_id:str
    score:int=Field(ge=0,le=10,description='Overall understanding out of 10: the rounded mean of the answer scores.')
    understanding:Understanding
    summary:str
    reviews:list[ReviewedAnswer]

class AskTurn(Contract):
    role:Literal['user','pip']
    content:Answer

class TaskAskRequest(Contract):
    task_id:Key
    messages:list[AskTurn]=Field(min_length=1,max_length=12,description='The conversation so far, ending with the new question.')

    @field_validator('messages')
    @classmethod
    def ends_with_a_question(cls,messages):
        if messages[-1].role!='user':raise ValueError('The last message must be the question to answer.')
        return messages

class TaskAskDraft(Contract):
    reply:Answer

class TaskAnswer(TaskAskDraft):
    task_id:str
