"""Regression coverage for the model deadline and advert scope."""
import asyncio
import json
import httpx
import pytest
from app.ai.adapter import AIAdapter
from app.ai.config import AISettings
from app.ai.jd_scope import CareerScopeError
from app.workflows.job_identity import identify_job
from app.ai.recovery import recover_responses


def test_model_deadline_defaults_to_sixty_seconds(monkeypatch):
    assert AISettings().timeout_seconds==60
    monkeypatch.delenv('AI_TIMEOUT_SECONDS',raising=False)
    assert AISettings.from_env().timeout_seconds==60


@pytest.mark.parametrize('recheck_accepts', [True, False])
def test_advert_negative_classification_gets_one_grounded_recheck(recheck_accepts):
    source='ExampleCo is hiring an AI Product Intern. Responsibilities: evaluate agent workflows. Qualifications: Python. Please submit your resume.'
    async def run():
        calls=[]
        def handler(request):
            calls.append(json.loads(request.content))
            output={'is_job_description':len(calls)==2 and recheck_accepts,
                    'evidence':['Responsibilities: evaluate agent workflows.']}
            return httpx.Response(200,json={'choices':[{'finish_reason':'stop','message':{'content':json.dumps(output)}}]})
        settings=AISettings(enabled=True,api_key='synthetic')
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            token=recover_responses.set(True)
            try:
                if recheck_accepts:
                    identity=await identify_job(AIAdapter(settings,client),source,'synthetic')
                    assert identity.is_job_description
                else:
                    with pytest.raises(CareerScopeError):await identify_job(AIAdapter(settings,client),source,'synthetic')
            finally:recover_responses.reset(token)
        assert len(calls)==2
        assert 'ambiguous_document_type' in calls[1]['messages'][0]['content']
    asyncio.run(run())
