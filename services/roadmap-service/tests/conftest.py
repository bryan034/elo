import pytest
from elo_shared.content_safety import SAFETY_ANSWER_NAMES
from app.planning.outlines import prepare_outline
from app.planning.week_agent import plan_week, publish_week


@pytest.fixture
def legacy_previews(monkeypatch):
    """Leaves generated outlines and next or revised weeks as stored previews, as workspaces saved before automatic activation hold them."""
    async def outline_preview(app, row, account, evaluate, read_context, **revision):
        await prepare_outline(app, row, account, evaluate, read_context, **revision)

    async def week_preview(app, row, account, read_context, *, mode):
        if mode == 'first':
            await publish_week(app, row, account, read_context, mode=mode)
        else:
            await plan_week(app, row, account, read_context, mode=mode)

    monkeypatch.setattr('app.main.activate_outline', outline_preview)
    monkeypatch.setattr('app.main.publish_week', week_preview)


@pytest.fixture(autouse=True)
def isolated_decisions(monkeypatch):
    for name in ('MODEL','BASE_URL','API_KEY','TIMEOUT_SECONDS'):
        monkeypatch.delenv('ROADMAP_DECISIONS_'+name,raising=False)
    monkeypatch.delenv('ROADMAP_LLM_API_KEY',raising=False)


@pytest.fixture
def decisions(monkeypatch):
    calls = []

    def script(*responses):
        async def post(_client,payload):
            calls.append(payload)
            answer = next(queue)
            if isinstance(answer,Exception):
                raise answer
            if isinstance(answer,list):
                return {'answers':answer}
            predicates = [{'type':'predicate','name':name,'probability':answer.get(name,0)}
                          for name in sorted(SAFETY_ANSWER_NAMES)]
            choices = [{'type':'choice','name':name,'choice':value[0],'confidence':value[1]}
                       for name,value in answer.items() if name not in SAFETY_ANSWER_NAMES]
            return {'answers':[*choices,*predicates]}
        queue = iter(responses)
        monkeypatch.setenv('ROADMAP_DECISIONS_API_KEY','synthetic')
        monkeypatch.setattr('app.clients.decisions.DecisionsClient._post',post)
        return calls
    return script
