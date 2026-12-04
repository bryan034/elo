"""Useful-source retention and explicit research outcomes."""
from app.repositories.goals import now
from app.schemas.analysis import ResearchSource
from app.schemas.opportunity import Finding
from app.workflows.opportunity.sources import cited_findings,retain_useful


def test_each_topic_keeps_its_own_best_sources_and_only_the_cited_passages():
    sources=[ResearchSource(source_id=str(i),platform='other',url=f'https://site{i%4}.example/{i}',evidence=f'Report {i}. Unrelated filler text.') for i in range(12)]
    findings=[]
    def add(field,i,scope='exact'):
        findings.append(Finding(finding_id=f'f{i:016x}',field=field,value=f'Report {i}.',source_ids=[str(i)],quotes=[f'Report {i}.'],
            confidence='medium',evidence_type='candidate_reported',scope=scope,last_verified_at=now()))
    for i in range(5):add('compensation',i,'general' if i==0 else 'exact')
    for i in range(5,12):add('mentorship',i)
    kept,retained=retain_useful('internship_insights',findings,sources)
    cited={}
    for f in kept:cited.setdefault(f.field,set()).update(f.source_ids)
    assert cited['compensation']=={'1','2','3'}
    assert len(cited['mentorship'])==4
    assert {s.source_id for s in retained}==cited['compensation']|cited['mentorship']
    assert all(s.evidence==f'Report {s.source_id}.' for s in retained)


def test_a_page_cited_by_no_kept_finding_is_not_stored():
    source=ResearchSource(source_id='0',platform='other',url='https://example.test/0',evidence='Report 0.')
    assert retain_useful('internship_insights',[],[source])==([],[])


def test_a_finding_whose_quote_was_cut_from_its_page_is_dropped():
    sources=[ResearchSource(source_id='0',platform='other',url='https://example.test/0',evidence='Kept report.\nCut rep')]
    findings=[Finding(finding_id=f'f{i:016x}',field='projects',value=quote,source_ids=['0'],quotes=[quote],confidence='medium',
        evidence_type='third_party',scope='exact',last_verified_at=now()) for i,quote in enumerate(('Kept  report.','Cut report.'))]
    assert [f.value for f in cited_findings(findings,sources)]==['Kept  report.']


def test_pay_fields_keep_three_sources_and_other_factual_fields_two():
    sources=[ResearchSource(source_id=str(i),platform='other',url=f'https://site{i}.example/{i}',evidence=f'Report {i}.') for i in range(12)]
    fields=('conversion_salary','full_time_role')
    findings=[Finding(finding_id=f'f{i:016x}',field=fields[i//6],value=f'Report {i}.',source_ids=[str(i)],quotes=[f'Report {i}.'],
        confidence='medium',evidence_type='official',scope='exact',last_verified_at=now()) for i in range(12)]
    kept,_=retain_useful('career_progression',findings,sources)
    assert sum(f.field=='conversion_salary' for f in kept)==3 and sum(f.field=='full_time_role' for f in kept)==2
