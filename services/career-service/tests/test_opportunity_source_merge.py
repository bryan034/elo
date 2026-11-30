"""A cited passage must survive source merging."""
from app.schemas.analysis import ResearchSource
from app.workflows.opportunity.sources import EXCERPT_LIMIT,pool

URL='https://example.test/interview'


def source(text,url=URL):
    return ResearchSource(source_id='x',platform='other',url=url,evidence=text).model_dump(mode='json')


def long_text(marker,size):
    return ('filler words '*size)[:size-len(marker)-1]+' '+marker


def test_new_text_for_a_known_page_never_pushes_out_the_text_already_cited():
    saved=long_text('QUOTED-FIRST-ROUND',EXCERPT_LIMIT-500)
    fresh=long_text('SECOND-SEARCH',EXCERPT_LIMIT-500)
    kept=pool([source(saved),source(fresh)])[0].evidence
    assert 'QUOTED-FIRST-ROUND' in kept and len(kept)<=EXCERPT_LIMIT
    assert saved.rstrip() not in pool([source(fresh),source(saved)])[0].evidence
