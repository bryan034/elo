"""Helpers shared by outline and week generation."""
from starlette.concurrency import run_in_threadpool as thread

PLANNING_SECONDS=240

async def set_stage(app,row,owner,stage):
    row['pending']['stage']=stage
    seconds=row['pending'].get('work_seconds',PLANNING_SECONDS)+30
    await thread(app.state.store.checkpoint,owner,row,seconds)
