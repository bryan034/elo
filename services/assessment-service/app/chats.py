"""Saved Skills Helper conversations: one document per account and skill, keeping the newest turns."""
from elo_shared.runtime import Problem, stamp

KEPT_TURNS = 40
MODEL_TURNS = 20


def chat_key(name, canonical_skill_id=None):
    return (canonical_skill_id or '').strip() or name.strip().casefold()


def person_turn(text):
    return {'role': 'person', 'text': text, 'evidence': None, 'level': None, 'created_at': stamp()}


def elo_turn(text, evidence=None, level=None):
    return {'role': 'elo', 'text': text, 'evidence': evidence, 'level': level, 'created_at': stamp()}


def _level(value):
    return 'not rated' if value is None else f'{value:g}'


def confirmed_turns(turns, declarations):
    saved = set()
    for item in declarations:
        name = item['name'].strip().casefold()
        for entry in [item, *(item.get('contributions') or [])]:
            saved.add((name, entry.get('description')))
    result = []
    for turn in turns:
        targets = [{**target, 'confirmed': (target['name'].strip().casefold(), turn['evidence']) in saved}
                   for target in turn.get('evidence_targets', [])]
        result.append({**turn, 'evidence_targets': targets})
    return result


def model_conversation(turns, message):
    """The newest saved turns plus the person's new message, with proposed evidence distinguished from confirmed Profile entries."""
    def spoken(turn):
        text = turn['text']
        if turn.get('evidence'):
            targets = turn.get('evidence_targets', [])
            confirmed = [target['name'] for target in targets if target['confirmed']]
            text = 'Proposed evidence: ' + turn['evidence']
            if confirmed:
                text += '\nConfirmed in Skills Profile for: ' + ', '.join(confirmed)
            if not targets or len(confirmed) < len(targets):
                text += '\nProfile save unconfirmed for any remaining targets.'
        if turn.get('level'):
            text = ('Pip re-judged this skill with what the person said: level '
                    f"{_level(turn['level']['before'])} -> {_level(turn['level']['after'])}. {text}")
        return {'role': turn['role'], 'text': text}
    return [spoken(turn) for turn in turns[-(MODEL_TURNS - 1):]] + [{'role': 'person', 'text': message}]


class SkillChats:
    def __init__(self, database):
        self.collection = database['skill_chats'] if database is not None else None

    def _rows(self):
        if self.collection is None:
            raise Problem('This isn’t available right now. Please try again later.', 503, 'storage')
        return self.collection

    def turns(self, owner, key):
        row = self._rows().find_one({'_id': owner + ':' + key, 'owner': owner}, {'turns': 1})
        return (row or {}).get('turns', [])

    def append(self, owner, key, name, *turns):
        self._rows().update_one({'_id': owner + ':' + key, 'owner': owner},
                                {'$push': {'turns': {'$each': list(turns), '$slice': -KEPT_TURNS}},
                                 '$set': {'name': name, 'updated_at': stamp()}}, upsert=True)
