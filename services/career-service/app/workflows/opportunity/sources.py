"""Bounded canonical source pooling across independently retrieved categories."""
import hashlib
from urllib.parse import urlsplit
from app.clients.research import normalize_sources
from app.schemas.opportunity import FIELDS,MAX_RESEARCH_SOURCES

EXCERPT_LIMIT=8000
FACTUAL_FIELDS=frozenset({'compensation','benefits','conversion_salary','conversion_rate','historical_cohort',
    'offer_acceptance','full_time_role','application_timeline','recruitment_stages'})
FACTUAL_SOURCES=2
PAY_FIELDS=frozenset({'compensation','conversion_salary'})
PAY_SOURCES=3
REVIEW_SOURCES=4

def pool(values):
    result={}
    for raw in values:
        source=normalize_sources([raw])[0]
        source.source_id='op-'+hashlib.sha256(source.url.encode()).hexdigest()[:24]
        if source.url in result:
            previous=result[source.url]
            if source.evidence and source.evidence not in (previous.evidence or ''):
                previous.evidence=((previous.evidence or '')+'\n'+source.evidence)[:EXCERPT_LIMIT]
        else:result[source.url]=source
    return list(result.values())[:MAX_RESEARCH_SOURCES]


def site(url):
    host=(urlsplit(url or '').hostname or '').casefold()
    return host[4:] if host.startswith('www.') else host


def source_limit(field):
    if field in PAY_FIELDS:return PAY_SOURCES
    return FACTUAL_SOURCES if field in FACTUAL_FIELDS else REVIEW_SOURCES


def retain_useful(category,findings,sources):
    """Keep each field's best sources up to its limit, preferring distinct sites.

    A finding keeps only its citations from kept sources and is dropped when none remain.
    Each kept source stores only the passages its kept findings cite.
    """
    by_id={s.source_id:s for s in sources}
    ranks={'insufficient_evidence':0,'low':1,'medium':2,'high':3}
    preferred='candidate_reported' if category in ('interview_intelligence','internship_insights','company_intelligence') else 'official'
    kept=[]
    for field in FIELDS[category]:
        own=[f for f in findings if f.field==field]
        def score(sid):
            cited=[f for f in own if sid in f.source_ids]
            return (sum(f.scope=='exact' for f in cited),sum(ranks[f.confidence] for f in cited),
                sum(f.evidence_type==preferred for f in cited),by_id[sid].reliability=='official',len(cited))
        candidates=sorted(dict.fromkeys(sid for f in own for sid in f.source_ids if sid in by_id),key=score,reverse=True)
        chosen=[];sites=set()
        for sid in candidates:
            if site(by_id[sid].url) not in sites:chosen.append(sid);sites.add(site(by_id[sid].url))
        chosen=set([*chosen,*[sid for sid in candidates if sid not in chosen]][:source_limit(field)])
        for finding in own:
            pairs=[(sid,quote) for sid,quote in zip(finding.source_ids,finding.quotes) if sid in chosen]
            if pairs:kept.append(finding if len(pairs)==len(finding.source_ids) else
                finding.model_copy(update={'source_ids':[p[0] for p in pairs],'quotes':[p[1] for p in pairs]}))
    order={f.finding_id:i for i,f in enumerate(findings)}
    kept.sort(key=lambda f:order.get(f.finding_id,len(order)))
    cited={}
    for finding in kept:
        for sid,quote in zip(finding.source_ids,finding.quotes):cited.setdefault(sid,[]).append(quote)
    return kept,[s.model_copy(update={'evidence':'\n'.join(dict.fromkeys(cited[s.source_id]))}) for s in sources if s.source_id in cited]


def cited_findings(findings,sources):
    """Findings whose quotes survive in the pooled report sources, which cut long pages at the excerpt limit."""
    def text(value):return ' '.join((value or '').split())
    evidence={s.source_id:text(s.evidence) for s in sources}
    return [f for f in findings if all(text(quote) in evidence.get(sid,'') for sid,quote in zip(f.source_ids,f.quotes))]
