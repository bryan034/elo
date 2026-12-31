from starlette.concurrency import run_in_threadpool as thread
from app.ai.errors import AIError
from app.repositories.goals import GoalError


def goal_revision(app, account, goal):
    revision = f'{goal.id}:{goal.version}'

    async def current():
        state = await thread(app.state.goal_store.current, account)
        saved = state['goal']
        if not saved or saved.id != goal.id or saved.version != goal.version:
            raise AIError('stale_input', True)
        return revision

    return revision, current


def workspace_revision(repository, owner, session, expected_version):
    async def current():
        try:
            row = await thread(repository.check, owner, session, expected_version)
            identifier = row['workspace'].get('review_id')
            if identifier:
                return str(await thread(repository.reviews.version, identifier, owner))
            return str(row['workspace'].get('revision', expected_version))
        except GoalError as error:
            if error.status not in (404, 409): raise
            raise AIError('stale_input', True) from None
    return current
