"""About the role digest: card building, cited bullets, provenance limits, persistence and routes (synthetic data)."""
import asyncio
import json
from types import SimpleNamespace as NS
import pytest
from app.ai.errors import AIError
from app.ai.role_summary import RoleDigest,role_summary_schema
from app.repositories.goals import GoalError
from app.workflows import role_summary as digest


def goal(version=3):
    return NS(id='a'*24,version=version,target_revision=1,role='Analyst',company='Example',field='Data',location='Singapore',employment_type='internship',seniority_level=None,
              responsibilities=['Maintain dashboards','Clean source data'],
              non_skill_requirements=[NS(requirement_id='visa',description='Must be eligible to work in Singapore.',priority='required'),
                                      NS(requirement_id='term',description='Available for 6 months.',priority='preferred')])


class Collection:
    def __init__(self):self.rows={}
    def replace_one(self,query,row,upsert=False):self.rows[query['_id']]=row
    def find_one(self,query):return self.rows.get(query['_id'])


def request(output):
    calls=[]
    async def generate(req,operation,**kwargs):
        calls.append(req)
        kwargs['validate_output'](output)
        return NS(data=output)
    saved=goal()
    store=NS(current=lambda owner:{'goal':saved},goals=NS(database={'role_summaries':Collection()}))
    return NS(app=NS(state=NS(ai=NS(generate=generate,context_enabled=True),goal_store=store,role_summary_tasks={}))),calls


def output(*cards):
    return RoleDigest.model_validate({'cards':[{'card_id':c,'bullets':[{'text':t,'refs':r} for t,r in bullets]} for c,bullets in cards]})


def good():
    return output(('eligibility',[('Eligible to work in **Singapore**',['req:visa','req:visa']),('Preferably available **6 months**',['req:term'])]),
                  ('work',[('Maintains **dashboards** and source data',['resp:0','resp:1'])]))


def run(coro):return asyncio.run(coro)


def test_cards_hold_requirements_with_priority_then_duties():
    cards=digest.build_cards(goal())
    assert [c['card_id'] for c in cards]==['eligibility','work']
    assert cards[0]['items'][1]=={'ref':'req:term','text':'Available for 6 months.','priority':'preferred'}
    assert [i['ref'] for i in cards[1]['items']]==['resp:0','resp:1']
    assert digest.build_cards(NS(non_skill_requirements=[],responsibilities=[]))==[]


def test_digest_keeps_cited_bullets_and_sends_no_account_data():
    req,calls=request(good())
    result=run(digest.generate(req,'owner',goal()))
    assert [(c.card_id,len(c.bullets)) for c in result.cards]==[('eligibility',2),('work',1)]
    assert result.cards[0].bullets[0].refs==['req:visa']
    assert calls[0].stage=='role_summary' and 'owner' not in calls[0].context
    assert set(json.loads(calls[0].context))>={'role','cards'}


def test_refs_from_other_cards_unknown_cards_and_invented_numbers_are_rejected():
    for bad,issue in ((output(('work',[('Needs a visa',['req:visa'])])),'ref_outside_card'),
                      (output(('salary',[('Pays well',['resp:0'])])),'unknown_or_repeated_card'),
                      (output(('work',[('Owns 4 dashboards',['resp:0'])])),'unsupported_number')):
        req,_=request(bad)
        with pytest.raises(AIError) as error:run(digest.generate(req,'owner',goal()))
        assert error.value.violations[0]['issue']==issue


def test_bold_rules_length_and_bullet_count_are_enforced():
    for text,issue in (('Owns **all** **the** **main** **reports**','too_much_bold'),('Owns *the* reports','unsupported_markup'),
                       ('**Owns the reports**','bold_dominates'),('# Owns reports','unsupported_markup'),('Owns [a](http://x)','unsupported_markup')):
        req,_=request(output(('work',[(text,['resp:0'])])))
        with pytest.raises(AIError) as error:run(digest.generate(req,'owner',goal()))
        assert error.value.violations[0]['issue']==issue
    with pytest.raises(Exception):output(('work',[('x'*111,['resp:0'])]))
    assert len(output(('work',[('One fact',['resp:0'])]*5)).cards[0].bullets)==5
    with pytest.raises(Exception):output(('work',[('One fact',['resp:0'])]*6))


def test_saved_digest_is_scoped_to_goal_version_and_format():
    req,_=request(good())
    run(digest.generate(req,'owner',goal()))
    assert run(digest.read_saved(req,'owner',goal())) is not None
    assert run(digest.read_saved(req,'owner',goal(4))) is None
    row=req.app.state.goal_store.goals.database['role_summaries'].rows[f"owner:{'a'*24}"]
    del row['summary']['format']
    assert run(digest.read_saved(req,'owner',goal())) is None


def test_provider_schema_binds_cards_and_refs():
    schema=role_summary_schema({'cards':[{'card_id':'work','items':[{'ref':'resp:0'}]}]})
    assert schema['$defs']['DigestCard']['properties']['card_id']['enum']==['work']
    assert schema['$defs']['DigestBullet']['properties']['refs']['items']['enum']==['resp:0']


def client():
    from fastapi import FastAPI
    from fastapi.responses import JSONResponse
    from fastapi.testclient import TestClient
    from app.api.v1.dependencies import owner
    from app.api.v1.role_summary import router
    req,calls=request(good())
    app=FastAPI();app.include_router(router);app.state=req.app.state
    app.dependency_overrides[owner]=lambda:'owner'
    @app.exception_handler(GoalError)
    async def goal_error(request,error):return JSONResponse({'detail':error.message},error.status)
    return TestClient(app),calls


PATH=f'/api/v1/career/goals/{"a"*24}/role-summary'


def test_route_generates_once_and_rejects_a_stale_version():
    http,calls=client()
    assert http.get(PATH).json()=={'status':'missing','summary':None}
    assert http.post(PATH,json={'expected_version':3}).json()['summary']['cards'][0]['card_id']=='eligibility'
    assert http.post(PATH,json={'expected_version':3}).json()['status']=='ready' and len(calls)==1
    assert http.post(PATH,json={'expected_version':2}).status_code==409


def test_concurrent_role_summary_generation_shares_one_provider_call():
    from app.api.v1.role_summary import generate_once

    async def check():
        req, calls = request(good())
        entered, release = asyncio.Event(), asyncio.Event()
        original = req.app.state.ai.generate

        async def paused(*args, **kwargs):
            entered.set()
            await release.wait()
            return await original(*args, **kwargs)

        req.app.state.ai.generate = paused
        first = asyncio.create_task(generate_once(req, 'owner', goal()))
        await entered.wait()
        second = asyncio.create_task(generate_once(req, 'owner', goal()))
        await asyncio.sleep(0)
        release.set()
        initial, concurrent = await asyncio.gather(first, second)
        assert initial == concurrent and len(calls) == 1
        await generate_once(req, 'owner', goal())
        assert len(calls) == 2

    run(check())
