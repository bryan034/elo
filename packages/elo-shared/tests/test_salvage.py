"""Model output that still fails validation keeps its valid list items when its schema opts in."""
import asyncio
import json
import httpx
from pydantic import BaseModel, Field
from elo_shared.runtime import Model, Problem
from elo_shared.salvage import keep_valid_items, left_out


class Item(BaseModel):
    name: str = Field(min_length=1)


class Batch(BaseModel):
    summary: str
    items: list[Item]

    @classmethod
    def salvage_json(cls, content):
        return keep_valid_items(cls, content, ('items',))[0]


def test_keep_valid_items_drops_only_the_items_that_fail_on_their_own():
    kept, dropped = keep_valid_items(Batch, json.dumps({'summary': 'Plan', 'items': [{'name': 'Go'}, {'name': ''}, 'bad']}), ('items',))
    assert [item.name for item in kept.items] == ['Go'] and dropped == {'items': [{'name': ''}, 'bad']}


def test_keep_valid_items_gives_up_when_the_rest_of_the_output_is_invalid():
    assert keep_valid_items(Batch, json.dumps({'items': [{'name': 'Go'}]}), ('items',)) == (None, {})
    assert keep_valid_items(Batch, '[]', ('items',)) == (None, {})
    assert keep_valid_items(Batch, 'not json', ('items',)) == (None, {})


def test_left_out_covers_model_failures_but_not_quota_or_input_changes():
    assert all(left_out(Problem('x', 502, code)) for code in ('model_output', 'model_provider', 'model_timeout', 'model_context'))
    assert not any(left_out(Problem('x', 409, code)) for code in ('model_quota', 'inputs_changed', 'upstream'))


def _run(monkeypatch, schema, contents):
    monkeypatch.setenv('ROADMAP_LLM_API_KEY', 'synthetic-key')
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(200, json={'choices': [{'finish_reason': 'stop', 'message': {'content': contents[len(calls) - 1]}}]})

    async def exercise():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await Model(client, 'ROADMAP').generate(schema, 'Plan.', {})
    return asyncio.run(exercise()), calls


def test_the_last_round_keeps_the_valid_items_of_a_schema_that_opts_in(monkeypatch):
    broken = json.dumps({'summary': 'Plan', 'items': [{'name': 'Go'}, {'name': ''}]})
    result, calls = _run(monkeypatch, Batch, [broken, broken])
    assert len(calls) == 2 and [item.name for item in result.items] == ['Go']


def test_a_schema_without_salvage_still_fails_after_its_retry(monkeypatch):
    class Plain(BaseModel):
        summary: str
        items: list[Item]
    broken = json.dumps({'summary': 'Plan', 'items': [{'name': ''}]})
    try:
        _run(monkeypatch, Plain, [broken, broken])
    except Problem as error:
        assert error.code == 'model_output'
    else:
        raise AssertionError('expected the output to be rejected')
