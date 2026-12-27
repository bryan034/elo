from elo_shared.persona import CHAT_FORMAT, PIP_VOICE

from app.skills import CHAT_INSTRUCTIONS


def test_skill_chat_replies_use_the_shared_chat_format():
    assert CHAT_INSTRUCTIONS.startswith(PIP_VOICE + CHAT_FORMAT)
