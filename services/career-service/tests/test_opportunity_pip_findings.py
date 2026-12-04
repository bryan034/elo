"""Pip's verified question findings shown inside the report categories that hold their fields."""
from app.api.v1.opportunity import question_evidence,with_question_findings
from app.repositories.goals import now
from app.schemas.analysis import ResearchSource
from app.schemas.opportunity import CategoryResult,Finding
from app.schemas.opportunity_api import OpportunityView


def finding(index,value,field='compensation',scope='exact',source='s1'):
    return Finding(finding_id=f'f{index:016x}',field=field,value=value,quotes=[value],source_ids=[source],confidence='medium',
        evidence_type='third_party',scope=scope,last_verified_at=now())


def source(sid):
    return ResearchSource(source_id=sid,platform='other',url=f'https://{sid}.example/pay',evidence='Passage.')


def question(focus,*findings,sources=('s1',)):
    return {'focus':focus,'findings':list(findings),'sources':[source(s) for s in sources]}


def categories(**values):
    base={'internship_insights':CategoryResult(status='completed',missing_fields=['compensation','benefits']),
          'career_progression':CategoryResult(status='completed',missing_fields=['conversion_salary'])}
    return {**base,**values}


def test_exact_pay_findings_join_the_pay_field_and_cite_their_pages():
    merged,sources=with_question_findings(categories(),[source('s0')],[question('compensation',
        finding(1,'Analysts earn **SGD 5,000–6,500** per month.'),finding(2,'Maybe SGD 4,000.',scope='general'))])
    result=merged['internship_insights']
    assert [(f.finding_id,f.field,f.found_via) for f in result.findings]==[('f'+'0'*15+'1','compensation','pip')]
    assert result.missing_fields==['benefits'] and [s.source_id for s in sources]==['s0','s1']
    view=OpportunityView(available=True,job_id=None,career_target_id='1'*24,status='completed',categories=merged,sources=sources)
    assert view.model_dump(mode='json')['categories']['internship_insights']['findings'][0]['found_via']=='pip'


def test_career_progression_findings_fill_graduate_pay_only_with_a_money_figure():
    merged,_=with_question_findings(categories(),[],[question('career_progression',
        finding(1,'Promotion to senior takes **two years**.',field='career_progression'),
        finding(2,'Seniors earn **SGD 8,000** per month.',field='career_progression'))])
    result=merged['career_progression']
    assert [(f.finding_id[-1],f.field) for f in result.findings]==[('2','conversion_salary')] and result.missing_fields==[]


def test_other_focuses_missing_categories_and_repeats_are_skipped():
    existing=finding(9,'Analysts earn **SGD 5,000** per month.')
    merged,sources=with_question_findings({'internship_insights':CategoryResult(status='completed',findings=[existing])},[],[
        question('interviews',finding(1,'Two rounds.',field='interviews')),
        question('career_progression',finding(2,'Seniors earn SGD 8,000.')),
        question('compensation',finding(3,'Analysts  earn SGD 5,000 per month.'),finding(4,'New pay SGD 6,000.')),
        question('compensation',finding(4,'New pay SGD 6,000.'))])
    assert set(merged)=={'internship_insights'}
    assert [f.finding_id[-1] for f in merged['internship_insights'].findings]==['9','4']
    assert [s.source_id for s in sources]==['s1']


def test_a_full_category_takes_no_more_findings():
    full=[finding(100+i,f'Report {i}.',source=f'r{i}') for i in range(20)]
    merged,sources=with_question_findings({'internship_insights':CategoryResult(status='completed',findings=full)},[],[
        question('compensation',finding(1,'Analysts earn SGD 5,000.'))])
    assert len(merged['internship_insights'].findings)==20 and sources==[]


def test_question_evidence_returns_the_pip_finding_quotes_and_pages():
    class Record:
        question_findings=[finding(1,'Analysts earn SGD 5,000.')];sources=[source('s1'),source('s2')]
    found=question_evidence([Record()],'f'+'0'*15+'1')
    assert found['quotes']==['Analysts earn SGD 5,000.'] and [s['source_id'] for s in found['sources']]==['s1']
    assert question_evidence([Record()],'f'+'0'*16) is None


def test_a_not_found_category_filled_by_pip_reports_its_findings():
    from app.schemas.opportunity import NOT_FOUND_WARNING
    empty=CategoryResult(status='completed',outcome='information_not_found',missing_fields=['compensation'],warnings=[NOT_FOUND_WARNING])
    merged,_=with_question_findings(categories(internship_insights=empty),[],[question('compensation',finding(1,'Analysts earn **SGD 5,000–6,500** per month.'))])
    assert merged['internship_insights'].outcome=='findings_found' and merged['internship_insights'].warnings==[]
