import asyncio
from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest
from app.clients.search_sources import SourceAPIs
from app.repositories.research_budget import ResearchLimit, active_budget, research_budget
from tests.test_workspace import flow


def test_requests_are_atomic_per_run_and_new_runs_start_fresh(flow):
    _,db,_,_=flow
    def charge():
        with research_budget(db,'owner','discovery','first'):
            budget=active_budget()
            try:
                reserved=budget.reserve(100,1)
            except ResearchLimit:
                return False
            budget.settle(reserved,10)
            return True

    with ThreadPoolExecutor(max_workers=8) as pool:
        assert sum(pool.map(lambda _:charge(),range(40)))==25
    with research_budget(db,'owner','discovery','second'):
        assert active_budget().reserve(100,1)==100


def test_real_search_dispatch_stops_at_the_aggregate_token_budget(flow):
    _,db,_,_=flow
    calls=[]
    def respond(request):
        calls.append(request)
        return httpx.Response(200,json={'choices':[{'finish_reason':'stop','message':{'content':'','annotations':[]}}],
            'usage':{'total_tokens':10_000}})
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            source=SourceAPIs(client,backend='openrouter',openrouter_key='synthetic',search_model='fixture',metered=True)
            with research_budget(db,'owner','goal','bounded'):
                assert await source.search('Analyst interviews')==[]
                assert await source.search('Analyst skills')==[]
                with pytest.raises(ResearchLimit):await source.search('Analyst responsibilities')
    asyncio.run(run())
    assert len(calls)==2


def test_an_answer_over_budget_is_kept_and_blocks_later_requests(flow):
    _,db,_,_=flow
    with research_budget(db,'owner','goal','overrun'):
        budget=active_budget()
        budget.settle(budget.reserve(20_000,1),24_000)
        with pytest.raises(ResearchLimit):budget.reserve(1,1)
