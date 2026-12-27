"""Fill empty interview-preparation slots (predicted questions with how to prepare, round length and wait) with labelled AI predictions."""
import json
from fastapi.encoders import jsonable_encoder
from starlette.concurrency import run_in_threadpool as thread
from app.ai.adapter import Operation
from app.ai.errors import AIError
from app.ai.contracts import AIInput
from app.ai.interview_prep import references
from app.ai.routing import chat_models
from app.repositories.goals import now
from app.schemas.interview_prep import Gap,InterviewSuggestions,Suggestion
from app.schemas.opportunity import plain_text
from app.schemas.opportunity_api import DURATION
from app.workflows.structured import structured_node

PROMPT_VERSION='interview-prep-3'
WANTED_QUESTIONS=3
HEADLINE_FIELDS=('recruitment_stages','application_timeline','difficulty')
SINGLE_ITEM_FIELDS=(*HEADLINE_FIELDS,'round_duration','round_gap')
FORMAT_FIELDS=('round_format','recruitment_stages')
LABEL_LENGTH=120


def interview_findings(record):
    if not record or not getattr(record,'intelligence',None):return []
    result=record.intelligence.categories.get('interview_intelligence')
    return list(result.findings) if result else []


def exact(findings,field):return [f for f in findings if f.field==field and f.scope=='exact']


def slot_gaps(findings,round_number=None,round_name=None,last=True):
    """Empty slots of one round, or of the whole process when round_number is None."""
    gaps=[]
    found=len(exact(findings,'interview_questions'))
    if found<WANTED_QUESTIONS:gaps.append(Gap(round_number=round_number,round_name=round_name,field='interview_questions',needed=WANTED_QUESTIONS-found))
    if not exact(findings,'preparation_topics'):gaps.append(Gap(round_number=round_number,round_name=round_name,field='preparation_topics'))
    if round_number is None:return gaps
    if not any(f.field in FORMAT_FIELDS and DURATION.search(plain_text(f.value)) for f in findings):
        gaps.append(Gap(round_number=round_number,round_name=round_name,field='round_duration'))
    if not last and not any(f.field=='round_gap' for f in findings):gaps.append(Gap(round_number=round_number,round_name=round_name,field='round_gap'))
    return gaps


def find_gaps(findings):
    """Every empty slot: missing headline facts, then per-round slots (or whole-process slots without rounds)."""
    findings=[f for f in findings if f.scope=='exact']
    rounds={}
    for f in findings:
        if f.round_number is not None and not rounds.get(f.round_number):rounds[f.round_number]=f.round_name
    present={(f.round_number,f.field) for f in findings}
    headline=[Gap(field=field) for field in HEADLINE_FIELDS if (None,field) not in present]
    if not rounds:return headline+slot_gaps([f for f in findings if f.round_number is None])
    numbers=sorted(rounds)
    return headline+[gap for n in numbers for gap in slot_gaps([f for f in findings if f.round_number==n],n,rounds[n],n==numbers[-1])]


def clip(text,limit):
    text=' '.join(plain_text(text).split())
    return text if len(text)<=limit else text[:limit-1].rstrip()+'…'


def round_catalogue(findings):
    findings=[f for f in findings if f.scope=='exact']
    numbers=sorted({f.round_number for f in findings if f.round_number is not None})
    return [{'round_number':n,'round_name':next((f.round_name for f in findings if f.round_number==n and f.round_name),None),
        'format':[plain_text(f.value) for f in findings if f.round_number==n and f.field in FORMAT_FIELDS],
        'found_questions':[plain_text(f.value) for f in exact(findings,'interview_questions') if f.round_number==n]} for n in numbers]


def similar_catalogue(findings):
    return [{'id':f.finding_id,'field':f.field,'value':plain_text(f.value),'scope':f.scope,'round_number':f.round_number,'source_ids':list(f.source_ids)}
        for f in findings if f.scope!='exact']


def expectation_catalogue(record):
    levels=record.intelligence.skill_levels if record and getattr(record,'intelligence',None) else []
    return [{'skill':level.skill,'tier':level.tier,'depth':level.expectation.depth if level.expectation else None,
        'examples':[example.name for example in level.expectation.examples] if level.expectation else []} for level in levels[:40]]


def goal_catalogue(goal):
    return {'role':goal.role,'company':goal.company,'field':goal.field,'location':goal.location,'seniority_level':goal.seniority_level,
        'employment_type':goal.employment_type}


def skill_catalogue(goal):
    skills=[];seen=set()
    for s in goal.skills or []:
        if s.name.casefold() in seen:continue
        seen.add(s.name.casefold())
        skills.append({'name':s.name,'priority':s.priority,'required_proficiency':s.required_proficiency,
            'required_experience_months':s.required_experience_months,'context':clip(s.context,200) if s.context else None})
    return skills[:40]


def prep_context(goal,record,findings,gaps):
    return jsonable_encoder({'goal':goal_catalogue(goal),
        'responsibilities':[{'ref':f'd{i}','text':text} for i,text in enumerate(list(goal.responsibilities or [])[:20],1)],
        'skills':skill_catalogue(goal),'skill_expectations':expectation_catalogue(record),
        'requirements':[r.description for r in (goal.non_skill_requirements or [])[:10]],
        'rounds':round_catalogue(findings),'similar_interviews':similar_catalogue(findings),'gaps':gaps})


def ref_labels(context):
    """What each citable ref resolves to: (label, source_ids) by basis."""
    return {'jd_skill':{s['name']:(clip(s['name'],LABEL_LENGTH),[]) for s in context['skills']},
        'jd_duty':{d['ref']:(clip(d['text'],LABEL_LENGTH),[]) for d in context['responsibilities']},
        'similar_interview':{f['id']:(clip(f['value'],LABEL_LENGTH),f['source_ids'][:3]) for f in context['similar_interviews']}}


def invalid(reason,index,field,issue):
    return AIError('invalid_output',True,reason=reason,fields=('fills',),violations=({'field':f'fills.{index}{field}','issue':issue},))


def validator(context):
    wanted={(g['round_number'],g['field']):g for g in context['gaps']}
    refs={basis:set(values) for basis,values in references(context).items()}
    def validate(output):
        for index,fill in enumerate(output.fills):
            gap=wanted.get((fill.round_number,fill.field))
            if gap is None:raise invalid('provenance',index,'','unrequested_gap')
            if fill.field=='interview_questions':
                for number,question in enumerate(fill.questions):
                    if question.ref not in refs[question.basis]:raise invalid('provenance',index,f'.questions.{number}.ref','unknown_ref')
                if len(fill.questions)<gap.get('needed',1):raise invalid('schema',index,'.questions','too_few_questions')
            elif not fill.items:raise invalid('schema',index,'.items','items_expected')
            elif fill.field in SINGLE_ITEM_FIELDS and len(fill.items)>1:raise invalid('schema',index,'.items','one_item_expected')
    return validate


def suggestions_from(output,context):
    labels=ref_labels(context)
    seen=set();items=[]
    for fill in output.fills:
        if fill.field=='interview_questions':
            entries=[(q.question,q) for q in fill.questions]
        else:
            entries=[(value,None) for value in fill.items]
        for value,question in entries:
            key=(fill.round_number,fill.field,plain_text(value).casefold())
            if key in seen:continue
            seen.add(key)
            if question is None:
                items.append(Suggestion(round_number=fill.round_number,field=fill.field,value=value))
                continue
            label,source_ids=labels[question.basis][question.ref]
            items.append(Suggestion(round_number=fill.round_number,field=fill.field,value=value,prep=question.prep,
                basis=question.basis,ref_label=label,source_ids=source_ids))
    return items


def collection(request):
    return request.app.state.goal_store.goals.database['interview_prep_suggestions']


def key_for(account,goal):return f'{account}:{goal.id}'


def research_key(record):return getattr(record,'id',None)


async def read_saved(request,account,goal,record):
    row=await thread(collection(request).find_one,{'_id':key_for(account,goal)})
    if not row or row.get('prompt_version')!=PROMPT_VERSION or row.get('goal_version')!=goal.version or row.get('research_id')!=research_key(record):return None
    return InterviewSuggestions.model_validate(row['suggestions'])


async def generate(request,account,goal,record):
    findings=interview_findings(record)
    gaps=find_gaps(findings)
    context=prep_context(goal,record,findings,gaps)
    if not any(references(context).values()):
        gaps=[g for g in gaps if g.field!='interview_questions']
        context['gaps']=jsonable_encoder(gaps)
    suggestions=InterviewSuggestions(goal_id=goal.id,goal_version=goal.version,research_id=research_key(record),generated_at=now(),gaps=gaps)
    if gaps:
        encoded=json.dumps(context,separators=(',',':'),ensure_ascii=False)
        revision=f'{goal.id}:{goal.version}'
        async def current():
            state=await thread(request.app.state.goal_store.current,account)
            saved=state['goal']
            if not saved or saved.id!=goal.id or saved.version!=goal.version:raise AIError('stale_input',True)
            return revision
        validate=validator(context)
        @structured_node
        async def present(state):
            result=await chat_models(request.app.state).generate(AIInput(stage='interview_prep',context=encoded),
                Operation(account,revision,'interview_prep'),current_revision=current,validate_output=validate)
            validate(result.data)
            return result.data
        suggestions.items=suggestions_from(await present({}),context)
    await thread(collection(request).replace_one,{'_id':key_for(account,goal)},
        {'_id':key_for(account,goal),'prompt_version':PROMPT_VERSION,'goal_version':goal.version,'research_id':suggestions.research_id,
            'suggestions':jsonable_encoder(suggestions)},True)
    return suggestions
