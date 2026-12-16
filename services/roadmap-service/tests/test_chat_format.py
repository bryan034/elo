from elo_shared.persona import CHAT_FORMAT, PIP_VOICE

from app.planning.chat import CHAT_INSTRUCTIONS
from app.planning.task_questions import ASK_INSTRUCTIONS


def test_roadmap_chat_replies_use_the_shared_chat_format():
    for instructions in (CHAT_INSTRUCTIONS, ASK_INSTRUCTIONS):
        assert instructions.startswith(PIP_VOICE + CHAT_FORMAT)
    assert 'without headings' not in ASK_INSTRUCTIONS
