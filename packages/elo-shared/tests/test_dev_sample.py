import asyncio
from pydantic import BaseModel
from elo_shared import dev_sample
from elo_shared.dev_sample import SAMPLE, SampleModel


class Answer(BaseModel):
    text: str


class Provider:
    configured = False

    async def generate(self, schema, instructions, context):
        return schema(text='provider')


def test_sample_answers_only_inside_a_sample_run(monkeypatch):
    monkeypatch.setattr(dev_sample, 'PAUSE_SECONDS', 0)
    model = SampleModel(Provider(), lambda schema, context: {'text': 'sample ' + context['name']})

    async def ask():
        return (await model.generate(Answer, 'instructions', {'name': 'goal'})).text, model.configured

    assert asyncio.run(ask()) == ('provider', False)
    marker = SAMPLE.set(True)
    try:
        assert asyncio.run(ask()) == ('sample goal', True)
    finally:
        SAMPLE.reset(marker)
