"""Regression: configured research must not depend on legacy chat/search switches."""
import os
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from pymongo import MongoClient

from app.ai.adapter import AIAdapter
from app.ai.config import AISettings
from app.ai.opportunity_config import OpportunitySettings
from app.ai.routing import ModelRouter,opportunity_models
from app.clients.search_sources import SourceAPIs
from app.main import create_app
from app.workflows.opportunity.engine import availability_issues


def test_startup_enables_research_with_an_openrouter_key_and_model(monkeypatch):
    uri=os.getenv('MONGODB_TEST_URI')
    if not uri:pytest.skip('Requires disposable MongoDB')
    mongo=MongoClient(uri,serverSelectionTimeoutMS=3000);db=mongo['elo_startup_test_'+uuid4().hex]
    monkeypatch.setattr(AISettings,'from_env',classmethod(lambda cls:AISettings(enabled=True,api_key='synthetic-key')))
    monkeypatch.setattr(OpportunitySettings,'from_env',classmethod(lambda cls:OpportunitySettings()))
    monkeypatch.setattr(SourceAPIs,'from_environment',classmethod(lambda cls,client:SourceAPIs(client,backend='openrouter',openrouter_key='synthetic',search_model='synthetic/search')))
    profile=httpx.AsyncClient(base_url='http://profile.test',transport=httpx.MockTransport(lambda _:httpx.Response(200,json={})))
    try:
        with TestClient(create_app(database=db,profile_client=profile)) as client:
            state=client.app.state
            assert isinstance(state.ai,ModelRouter) and state.ai.settings.provider=='compatible'
            assert state.ai.primary is state.ai.context
            assert state.opportunities.ai.primary is state.ai.primary
            assert state.discovery.ai.settings.model=='openai/gpt-4o-mini'
            assert state.opportunities.available and state.opportunities.availability_issues==[]
    finally:
        mongo.drop_database(db.name);mongo.close()


@pytest.mark.parametrize('changes,expected',[
    ({},[]),
    ({'enabled':False},['research_disabled']),
    ({'primary':False},['reasoning_disabled']),
    ({'openrouter_key':''},['search_not_configured']),
    ({'search_model':''},['search_not_configured']),
    ({'openrouter_key':'','brave_key':'PRIVATE_SYNTHETIC_KEY','fallback':'brave'},['search_not_configured']),
    ({'backend':'brave','brave_key':'PRIVATE_SYNTHETIC_KEY'},['search_not_configured']),
])
def test_unavailability_identifies_the_failed_gate_without_exposing_credentials(changes,expected):
    ai=SimpleNamespace(settings=SimpleNamespace(enabled=changes.pop('primary',True)));enabled=changes.pop('enabled',True)
    source=SourceAPIs(None,**{'backend':'openrouter','openrouter_key':'PRIVATE_SYNTHETIC_KEY','search_model':'synthetic/search',**changes})
    issues=availability_issues(OpportunitySettings(enabled=enabled),ai,source)
    assert issues==expected and 'PRIVATE' not in str(issues)


def test_settings_default_and_ignore_removed_environment_values(monkeypatch):
    for name in ('TOPIC_SEARCHES','RUN_SEARCHES','CONCURRENCY','SCHEMA_REPAIRS','EVIDENCE_TOKENS','TOKEN_BUDGET','MODEL'):monkeypatch.setenv('OPPORTUNITY_'+name,'unused')
    assert OpportunitySettings.from_env()==OpportunitySettings()
    assert (OpportunitySettings().timeout_seconds,OpportunitySettings().retries)==(60,1)
    monkeypatch.setenv('OPPORTUNITY_TIMEOUT_SECONDS','120')
    assert OpportunitySettings.from_env().timeout_seconds==120


@pytest.mark.parametrize('name,value',[('TIMEOUT_SECONDS','121'),('TIMEOUT_SECONDS','0'),('RETRIES','3'),('RUN_SECONDS','59')])
def test_out_of_range_settings_fail_startup(monkeypatch,name,value):
    monkeypatch.setenv('OPPORTUNITY_'+name,value)
    with pytest.raises(ValueError):OpportunitySettings.from_env()


def test_disabled_reasoning_does_not_create_a_fallback_adapter():
    primary=AIAdapter(AISettings(enabled=False),None)
    router=opportunity_models(primary,None,AISettings(enabled=False,api_key='synthetic-key'),OpportunitySettings(),None)
    assert router.primary is primary and router.context is primary
    assert not router.settings.enabled and not router.context_enabled
