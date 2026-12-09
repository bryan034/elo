import pytest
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
