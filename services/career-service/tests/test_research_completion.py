"""Terminal activity reflects the persisted report; usage counters and failure logs stay numeric and content-free."""
import asyncio
import json
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock
import pytest
from app.ai.adapter import record_usage
from app.ai.metrics import observe_usage,usage_counts,usage_observer
from app.schemas.opportunity import CATEGORIES,CategoryResult
from app.workflows.opportunity.engine import OpportunityEngine


@pytest.mark.parametrize('statuses,status,event',[
    (['completed']*5,'completed','research_complete'),
    (['failed']*5,'failed','research_failed'),
    (['completed']*4+['failed'],'partial','research_partial'),
])
def test_persist_announces_actual_research_outcome(statuses,status,event):
    async def run():
        categories={name:CategoryResult(status=value,error_code='context_limit' if value=='failed' else None).model_dump(mode='json')
                    for name,value in zip(CATEGORIES,statuses)}
        job={'_id':'job','worker_token':'worker','cache':{'version':1,'token':'cache'},
             'context':{'role':'Analyst','field':'Data','details_fingerprint':'a'*64},
             'public':{'employment_type':'unknown','job_url':None},'categories':categories}
        events=[];updates=[];reports=[]
        def finish(context,token,record):reports.append(record);return record
        engine=OpportunityEngine.__new__(OpportunityEngine)
        engine.job=AsyncMock(return_value=job);engine.attach=AsyncMock();engine.source=NS(provider='openrouter',search_model='synthetic')
        engine.store=NS(rows=NS(update_one=lambda query,update:events.extend(update['$addToSet']['activities']['$each'])),
                        research=NS(finish=finish),update=lambda *args,**kwargs:updates.append(kwargs))
        await engine.persist({})
        assert events==[event]
        assert reports[0].intelligence.status==status
        assert updates[-1]['status']==status and updates[-1]['finished'] is True
        assert engine.attach.await_args.args[0]['status']==status
    asyncio.run(run())


def test_usage_counters_include_cached_and_reasoning_tokens():
    usage={'prompt_tokens':900,'completion_tokens':100,'total_tokens':1000,'prompt_tokens_details':{'cached_tokens':600},
           'completion_tokens_details':{'reasoning_tokens':40},'cost':'not-a-count'}
    assert usage_counts(usage)=={'prompt_tokens':900,'completion_tokens':100,'total_tokens':1000,'cached_tokens':600,'reasoning_tokens':40}
    assert usage_counts(None)=={} and usage_counts({'prompt_tokens':-1})=={}
    seen=[];token=usage_observer.set(seen.append)
    try:
        record_usage(json.dumps({'usage':usage,'choices':[{'finish_reason':'stop'}]}),'jd_extraction',1,1)
        observe_usage({'prompt_tokens':50,'completion_tokens':5,'total_tokens':55})
    finally:usage_observer.reset(token)
    assert seen[0]['cached_tokens']==600 and seen[0]['reasoning_tokens']==40
    assert seen[1]=={'prompt_tokens':50,'completion_tokens':5,'total_tokens':55}


def test_failed_report_checks_are_logged_by_location_without_values():
    from datetime import datetime,timezone
    from pydantic import ValidationError
    from app.ai.recovery import validation_detail
    from app.schemas.opportunity import Finding
    with pytest.raises(ValidationError) as caught:
        Finding.model_validate({'finding_id':'f0123456789abcdef','field':'difficulty','value':'Synthetic private value','confidence':'medium',
            'evidence_type':'candidate_reported','source_ids':['s'],'quotes':['Synthetic private quote'],'scope':'exact',
            'last_verified_at':datetime.now(timezone.utc),'round_name':'Synthetic round'})
    detail=validation_detail(caught.value)
    assert detail==[{'model':'Finding','loc':'','type':'value_error','msg':'Value error, A round name needs its round number.'}]
    assert 'Synthetic' not in str(detail) and validation_detail(ValueError('plain')) is None
