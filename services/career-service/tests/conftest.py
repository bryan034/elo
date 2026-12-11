import json
import os
import socket
from pathlib import Path
import httpx
import pytest
import requests


def isolate_application_settings():
    """Never inherit a developer's application connections in synthetic tests."""
    for name in tuple(os.environ):
        if name == 'MONGODB_TEST_URI':
            continue
        if name.startswith(('MONGODB_', 'AI_', 'GEMINI_', 'OPENROUTER_', 'CAREER_LLM_', 'CAREER_RESEARCH_', 'CAREER_DECISIONS_', 'OPPORTUNITY_', 'DISCOVERY_', 'LANGSMITH_', 'LANGCHAIN_')) or name in ('PROFILE_SERVICE_URL', 'CV_SERVICE_URL', 'ASSESSMENT_SERVICE_URL', 'ROADMAP_SERVICE_URL', 'JOBS_SERVICE_URL'):
            os.environ.pop(name, None)


def blocked_http(*args, **kwargs):
    raise AssertionError('Synthetic tests must use an explicit mock HTTP transport.')


async def blocked_async_http(*args, **kwargs):
    raise AssertionError('Synthetic tests must use an explicit mock HTTP transport.')


isolate_application_settings()
httpx.HTTPTransport.handle_request = blocked_http
httpx.AsyncHTTPTransport.handle_async_request = blocked_async_http
socket.create_connection = blocked_http
requests.sessions.Session.request = blocked_http


@pytest.fixture(autouse=True)
def isolated_application(monkeypatch):
    isolate_application_settings()
    monkeypatch.setattr(httpx.HTTPTransport, 'handle_request', blocked_http)
    monkeypatch.setattr(httpx.AsyncHTTPTransport, 'handle_async_request', blocked_async_http)
    monkeypatch.setattr(socket, 'create_connection', blocked_http)
    monkeypatch.setattr(requests.sessions.Session, 'request', blocked_http)


@pytest.fixture
def documents():
    return json.loads((Path(__file__).parent / 'fixtures/analysis.json').read_text())


@pytest.fixture(autouse=True)
def no_background_sub_skill_fill(request, monkeypatch):
    """Other suites count their provider's calls; only the sub-skill fill suite runs the background pass."""
    if not request.module.__name__.endswith('test_sub_skill_fill'):
        monkeypatch.setattr('app.workflows.sub_skill_fill.SubSkillFiller.launch', lambda self, owner: None)
