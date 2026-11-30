"""Production model configuration and recovery of obsolete provider waits."""
import asyncio

import pytest

from app.ai.adapter import MODEL_OUTPUTS, Operation
from app.ai.config import AISettings
from app.ai.routing import ModelRouter
from app.repositories.goals import now


def test_runtime_ignores_legacy_credentials_models_and_chat_switch(monkeypatch):
    monkeypatch.delenv('CAREER_LLM_MODEL',raising=False)
    for name,value in {'AI_ENABLED':'true','AI_PROVIDER':'retired-provider','AI_MODEL':'legacy-model',
        'AI_BASE_URL':'https://legacy.test/v1','AI_API_KEY':'synthetic-legacy',
        'GEMINI_ENABLED':'false','GEMINI_MODEL':'legacy-context-model',
        'OPPORTUNITY_GEMINI_MODEL':'legacy-coordinator','CAREER_LLM_API_KEY':'synthetic-key'}.items():
        monkeypatch.setenv(name,value)
    settings=AISettings.from_env()
    assert settings.enabled and settings.provider=='compatible' and settings.model=='openai/gpt-4o-mini'
    assert settings.api_key.get_secret_value()=='synthetic-key'
    assert settings.base_url=='https://openrouter.ai/api/v1'
    assert settings.response_mode=='json_schema_strict' and settings.token_parameter=='max_tokens'
    monkeypatch.setenv('AI_ENABLED','false')
    assert not AISettings.from_env().enabled
    monkeypatch.setenv('AI_ENABLED','true');monkeypatch.delenv('CAREER_LLM_API_KEY')
    with pytest.raises(ValueError) as error:AISettings.from_env()
    assert 'synthetic-legacy' not in str(error.value)


@pytest.mark.parametrize('stage',MODEL_OUTPUTS)
def test_every_stage_routes_to_the_same_model_adapter(stage):
    async def run():
        class RecordingAdapter:
            settings=AISettings(enabled=True,api_key='synthetic')
            async def generate(self,request,operation,**kwargs):
                assert request.stage==stage and operation.stage==stage
                return self.settings.model
        adapter=RecordingAdapter()
        from types import SimpleNamespace
        assert await ModelRouter(adapter,adapter).generate(SimpleNamespace(stage=stage),Operation('synthetic','1',stage))=='openai/gpt-4o-mini'
    asyncio.run(run())


@pytest.mark.parametrize('kind',['opportunity_job','career_discovery'])
def test_only_unleased_obsolete_model_waits_resume_without_losing_work(kind):
    import os
    from datetime import timedelta
    from uuid import uuid4
    from pymongo import MongoClient
    from app.workflows.model_waits import resume_obsolete_model_waits
    uri=os.getenv('MONGODB_TEST_URI')
    if not uri:pytest.skip('Requires disposable MongoDB')
    mongo=MongoClient(uri,tz_aware=True,serverSelectionTimeoutMS=3000)
    db=mongo['elo_model_waits_test_'+uuid4().hex];rows=db.research_contexts
    stamp=now();future=stamp+timedelta(seconds=600)
    common={'kind':kind,'provider':'retired-provider','limit_scope':'provider','error_code':'rate_limited',
        'next_attempt_at':future,'status':'pending' if kind=='opportunity_job' else 'waiting',
        'finished':False,'lease_until':stamp,'worker_until':stamp,
        'evidence':{'saved':['synthetic public report']},'evaluated':['completed query']}
    values=[{'_id':'retired',**common},{'_id':'old-local',**common,'provider':None,'limit_scope':'user'},
        {'_id':'compatible',**common,'provider':'compatible'},{'_id':'brave',**common,'provider':'brave'},
        {'_id':'active',**common,'lease_until':future,'worker_until':future},
        {'_id':'complete',**common,'status':'completed','finished':True}]
    if kind=='opportunity_job':values.append({'_id':'parallel-brave',**common,
        'categories':{'internship_insights':{'status':'pending','error_code':'source_rate_limited'}}})
    try:
        rows.insert_many(values)
        assert resume_obsolete_model_waits(rows,kind)==2
        for identifier in ('retired','old-local'):
            row=rows.find_one({'_id':identifier})
            assert row['next_attempt_at']<=now() and row['provider'] is None and row['limit_scope'] is None
            assert row['evidence']==common['evidence'] and row['evaluated']==common['evaluated']
        for original in values[2:]:assert rows.find_one({'_id':original['_id']})==original
        assert resume_obsolete_model_waits(rows,kind)==0
    finally:
        mongo.drop_database(db.name);mongo.close()


@pytest.mark.parametrize('provider,expected',[
    ('compatible','compatible'),('brave','brave'),('retired-provider',None),(None,None)])
def test_public_responses_normalise_historical_provider_names(provider,expected):
    from pydantic import TypeAdapter
    from app.schemas.providers import ResearchProvider
    assert TypeAdapter(ResearchProvider).validate_python(provider)==expected
