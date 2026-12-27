"""Resumable goal-setting and market research using existing Career stores/providers."""
from contextlib import suppress
from elo_shared.content_safety import safety_reply
from elo_shared.leases import leased
from app.repositories.research_budget import research_budget, ResearchLimit
from elo_shared.plans import account_type
import asyncio
import json
import logging
import math
import re
from collections import Counter
from datetime import timedelta
from uuid import uuid4
from bson import ObjectId
from pymongo import ReturnDocument
from langgraph.graph import StateGraph,START,END
from langgraph.checkpoint.mongodb import MongoDBSaver
from langsmith import tracing_context
from starlette.concurrency import run_in_threadpool as thread
from app.ai.adapter import Operation
from app.ai.errors import AIError
from app.ai.discovery_config import DiscoverySettings
from app.ai.contracts import AIInput,Message,DiscoveryHistoryMessage
from app.workflows.model_waits import resume_obsolete_model_waits
from app.ai.waiting import quota_progress
from app.ai.recovery import validation_detail
from app.clients.decisions import check_career_safety
from app.clients.search_sources import SourceRateLimit
from app.domain.review import ALIASES
from app.domain.sub_skills import settle
from app.repositories.goals import GoalError,now,fingerprint,stable_id
from app.schemas.analysis import ResearchContext,DiscoveryEvidence,Generation
from app.schemas.discovery import Scope,Decision,Directions,Plan,Listings,MarketSummary,RecommendedSkill,SourceAssessments,DiscoverySource,DiscoveryUnderstanding
from app.schemas.jd import JDExtraction,ReviewSkill
from app.schemas.goals import SaveGoal
from app.domain.discovery_sources import POLICY,excluded_kind,candidates,validate_assessments,ranked_sources
from app.domain.discovery_conversation import conversational_reply
from app.domain.discovery_readiness import clarification_bundle,grounded_understanding,ready_for_research,research_context,missing_fields,places,search_places,filter_places
from pymongo.errors import PyMongoError
from app.workflows.boundaries import UnexpectedFailure, contained
from app.core.user_messages import CHAT_FULL, NEWER_CONVERSATION, NOT_FOUND, SAVE_FAILED, STILL_WORKING, UPDATED_ELSEWHERE

HIGHLIGHTED_SKILLS = 8
NARROWED_REQUIREMENTS = 8
MAX_SUMMARY_MESSAGE = 12000

AUTO_SAVED = 'Your Career Goal has been updated automatically.'

MAX_DIRECTIONS = 3
MAX_EXCLUDED_AREAS = 30
GROUNDING_SOURCES = 5
GROUNDING_EXCERPT = 300

MAX_TRANSCRIPT_MESSAGES = 996
MAX_TRANSCRIPT_BYTES = 3_500_000

log=logging.getLogger('uvicorn.error.discovery')

FALLBACK_QUERY_TERMS=('employer job vacancies','hiring requirements')
LEARNING_PRIORITY={'core':'high','specialisation':'medium','optional':'low'}
FINAL_ROUND=2


class EvidenceRejected(Exception):
    def __init__(self,source_ids):self.source_ids=list(source_ids)



def normal(value):return ' '.join((value or '').casefold().split())


def waits(error):
    return isinstance(error,SourceRateLimit) or isinstance(error,AIError) and error.code=='rate_limited'


def recoverable(error):
    """Failures a later round can work around; provider waits and superseded input are not."""
    return isinstance(error,(AIError,TimeoutError,ValueError,UnexpectedFailure)) and not waits(error)


def final_round(row):return row.get('research_round')==FINAL_ROUND


def skippable(row,error):
    return final_round(row) and recoverable(error)


def check_conversation_capacity(row):
    messages=row.get('messages',[])
    if len(messages)>=MAX_TRANSCRIPT_MESSAGES or len(json.dumps(messages,ensure_ascii=False).encode())>=MAX_TRANSCRIPT_BYTES:
        raise GoalError(CHAT_FULL,422)


def readable(row):
    """Trim stored conversational recommendations to the three the API returns."""
    decision=(row or {}).get('decision')
    if decision and len(decision.get('recommendations') or [])>MAX_DIRECTIONS:
        decision['recommendations']=decision['recommendations'][:MAX_DIRECTIONS]
    return row


def matching_direction(directions,area):
    return next((item for item in directions or [] if normal(item['area'])==normal(area)),None)


def listed(areas):
    return ', '.join(areas[:-1])+' or '+areas[-1] if len(areas)>1 else ''.join(areas)


def directions_reply(more=False):
    return ('Here are three more directions to compare.' if more else 'Here are three directions to compare.')+' Choose one and I’ll research it, or ask for three more.'


def directions_message_index(row):
    if not row.get('directions'):
        return None
    messages=row.get('messages',[])
    prefixes=(directions_reply(),directions_reply(more=True))
    return next((index for index in range(len(messages)-1,-1,-1)
        if messages[index]['role']=='assistant' and messages[index]['content'].startswith(prefixes)),None)


def discovery_scope(understanding):
    field=understanding.field
    if field.status=='known' and field.value and field.evidence:
        locations=places(understanding)
        return Scope(field=field.value,area=field.value,locations=locations,location='; '.join(locations) or None)
    return None


def research_message(scope):
    return (f'Researching {scope.area} in {"; ".join(search_places(scope))}. You can keep chatting while I compare '
        'representative listings. Your career goal saves automatically when the research finishes.')


def location_coverage(row):
    """Listings analysed per searched place, counted from the place each source was first found under."""
    if not row.get('scope') or not row.get('source_places'):return []
    selected={source['source_id'] for source in row.get('sources') or []}
    listings=(row.get('aggregate') or {}).get('listings') or [v for v in row.get('listings') or [] if v['source_id'] in selected]
    counts=Counter(row['source_places'].get(listing['source_id']) for listing in listings)
    return [{'location':place,'listings_analysed':min(30,counts[place])} for place in search_places(Scope.model_validate(row['scope']))]


def research_facts(row):
    """Bounded projection for chat; never send full sources or the whole transcript."""
    result=row.get('aggregate') or {}
    facts=[]
    for item in result.get('stats',[])[:12]:
        facts.append({'text':item['name'], 'mentions':item['mention_count'],
            'sample_size':item['sample_size'],'source_ids':item['source_ids'][:3]})
    for item in result.get('responsibilities',[])[:4]:
        facts.append({'text':item['name'],'source_ids':item['source_ids'][:3]})
    return facts


def citations(ids,sources):
    allowed={s['source_id']:s['url'] for s in sources}
    return ' '.join(f'[source](<{allowed[i]}>)' for i in dict.fromkeys(ids) if i in allowed)


def plain_reply(value):
    return re.sub(r'https?://\S+', '', re.sub(r'\[([^]]+)\]\([^)]*\)', r'\1', value)).strip() or 'What would you like to explore?'


def summary_message(scope,result,summary,sources,status=AUTO_SAVED):
    """Readable display of validated findings; all links resolve from saved evidence."""
    sections=[f"## Your career direction\n\n**{plain_reply(scope.area)}**\n\n{status}",
        '### Research coverage\n\n'+f"Researched **{len(result['listings'])} distinct listings** across **{result['employers']} identified employers** · {result['coverage']} coverage."]
    if summary.responsibility_refs:
        work=[]
        for i in summary.responsibility_refs[:3]:
            item=result['responsibilities'][i]
            work.append('- '+plain_reply(item['name'])+' '+citations(item['source_ids'][:1],sources))
        sections.append('### Typical work\n\n'+'\n'.join(work))
    if summary.skills:
        labels={'core':'Foundation','specialisation':'Specialisation-dependent','optional':'Optional tool'}
        skills=[]
        for skill in summary.skills[:HIGHLIGHTED_SKILLS]:
            ids=list(dict.fromkeys(source for i in skill.skill_refs for source in result['stats'][i]['source_ids']))
            skills.append('- **'+plain_reply(skill.name)+'** — '+labels[skill.requirement_type]+', **'+skill.learning_priority+' learning priority**. '+plain_reply(skill.relevance)+' '+
                (citations(ids[:1],sources) if ids else '(user-requested addition; no listing evidence)'))
        scope_note=f" This summary highlights {HIGHLIGHTED_SKILLS} of {len(summary.skills)} recommended skills." if len(summary.skills)>HIGHLIGHTED_SKILLS else ''
        sections.append('### Recommended skills\n\nLearning priorities are AI recommendations informed by this sample, not universal employer requirements.'+scope_note+'\n\n'+'\n'.join(skills))
    if result['qualifications']:
        conditions=['- '+plain_reply(item['name'])+' '+citations(item['source_ids'][:1],sources) for item in result['qualifications'][:2]]
        sections.append('### Conditions to check\n\nThese vary by listing.\n\n'+'\n'.join(conditions))
    if summary.specialisations:
        ids=list(dict.fromkeys(item['source_id'] for item in result['listings']))
        sections.append('### Possible specialisations\n\nAI interpretation: '+', '.join(plain_reply(v) for v in summary.specialisations)+'. '+citations(ids[:1],sources))
    if result['warnings']:sections.append('### Research limitations\n\n'+'\n'.join('- '+plain_reply(w) for w in result['warnings']))
    if summary.question:sections.append('### A question for you\n\n'+plain_reply(summary.question))
    closing='**You can ask questions and refine your career goal through this chat.**'
    message=''
    for section in sections:
        if len(message)+len(section)+len(closing)+4<=MAX_SUMMARY_MESSAGE:message+=('\n\n' if message else '')+section
    return message+'\n\n'+closing


def aggregate_summary(result,decision):
    """Recommendations taken straight from the listing counts, for when the summary model could not finish."""
    excluded={normal(v) for v in decision.get('excluded_skills',[])}
    skills=[RecommendedSkill(name=item['name'],skill_refs=[index],requirement_type=item['requirement_type'],
        relevance=f"Mentioned in {item['mention_count']} of {item['sample_size']} sampled listings.",learning_priority=LEARNING_PRIORITY[item['requirement_type']])
        for index,item in enumerate(result['stats']) if normal(item['name']) not in excluded]
    names={normal(skill.name) for skill in skills}
    skills+=[RecommendedSkill(name=name,requirement_type='optional',relevance='An addition you requested.',learning_priority='low')
        for name in decision.get('requested_skills',[]) if normal(name) not in names and normal(name) not in excluded]
    return MarketSummary(responsibility_refs=list(range(min(3,len(result['responsibilities'])))),skills=skills[:60])


def validated_listings(output,sources,scope):
    """Check listing identity/scope; accept model-interpreted faithful paraphrases."""
    result=[];seen=set()
    for listing in output.listings:
        if listing.ref>=len(sources) or listing.ref in seen:raise AIError('invalid_output',reason='source_reference')
        seen.add(listing.ref);source=sources[listing.ref];text=source.evidence or '';metadata=text+' '+(source.title or '')
        if not listing.relevant or excluded_kind(source):continue
        if listing.job_title not in metadata:
            raise AIError('invalid_output',reason='listing_provenance')
        if scope.career_stage!='unspecified' and listing.career_stage!=scope.career_stage:continue
        if scope.career_stage in ('internship','entry_level') and any(word in normal(listing.job_title).split() for word in ('senior','lead','principal','director')):continue
        wanted=filter_places(scope)
        if wanted and (not listing.location or not any(normal(place) in normal(listing.location) for place in wanted)):continue
        if listing.location and normal(listing.location) not in normal(metadata):continue
        if listing.requirements:result.append({**listing.model_dump(mode='json'),'company':getattr(source,'company',None),'source_id':source.source_id,'source_url':source.url,'published_at':source.published_date.isoformat() if source.published_date else None})
    return result


def aggregate(scope,listings,settings=None):
    settings=settings or DiscoverySettings()
    """Count each canonical skill once per distinct employer/title/location listing."""
    distinct={}
    for listing in listings:
        identity=(normal(listing['company']),normal(listing['job_title']),normal(listing['location'])) if listing['company'] else (listing['source_url'],)
        if identity not in distinct:distinct[identity]=listing
    listings=list(distinct.values());groups={};responsibilities={};qualifications={}
    for index,listing in enumerate(listings):
        for item in listing['requirements']:
            name=item['name'];category=item['category']
            if item['kind']=='skill':
                canonical=ALIASES.get((category.casefold(),name.casefold()))
                matches={v for (c,n),v in ALIASES.items() if n==name.casefold()}
                canonical=canonical or (next(iter(matches)) if len(matches)==1 else None)
                key=canonical or (normal(name),category)
                entry=groups.setdefault(key,{'name':name,'category':category,'skill_id':canonical,'listings':set(),'required':set(),'source_ids':set(),'source_urls':set(),'terms':set(),'quote':item['quote']})
                entry['listings'].add(index)
                if not item['preferred']:entry['required'].add(index)
                entry['source_ids'].add(listing['source_id']);entry['source_urls'].add(listing['source_url']);entry['terms'].add(name)
            else:
                target=responsibilities if item['kind']=='responsibility' else qualifications
                entry=target.setdefault(normal(name),{'name':name,'quote':item['quote'],'source_ids':set(),'source_urls':set()})
                entry['source_ids'].add(listing['source_id']);entry['source_urls'].add(listing['source_url'])
    count=len(listings);skills=[];stats=[]
    for entry in sorted(groups.values(),key=lambda v:(-len(v['required']),-len(v['listings']),v['name']))[:60]:
        kind='core' if len(entry['required'])>=max(2,math.ceil(count*.5)) else 'specialisation' if entry['required'] else 'optional'
        stats.append({'name':entry['name'],'skill_id':entry['skill_id'],'requirement_type':kind,'mention_count':len(entry['listings']),'sample_size':count,'source_ids':sorted(entry['source_ids']),'original_terms':sorted(entry['terms'])})
        skills.append(ReviewSkill(name=entry['name'],category=entry['category'],skill_id=entry['skill_id'],priority='preferred' if kind=='optional' else 'required',
            origin='market_research',priority_origin='market_research',evidence=entry['quote'],source_urls=sorted(entry['source_urls'])[:10],
            context=f"{kind.title()} · mentioned in {len(entry['listings'])} of {count} sampled listings; not a market-wide estimate."))
    def serial(items):return [{**v,'source_ids':sorted(v['source_ids']),'source_urls':sorted(v['source_urls'])[:10]} for v in items.values()]
    responsibilities=serial(responsibilities)[:20];qualifications=serial(qualifications)[:30]
    content=JDExtraction(role=scope.area,field=scope.field,company=None,job_url=None,location=scope.location,
        seniority_level=None if scope.career_stage=='unspecified' else scope.career_stage,
        employment_type='internship' if scope.career_stage=='internship' else 'unknown',
        summary=f"Career target for {scope.area}, based on requirements found in {count} distinct public job listings. Requirements describe this sample only.",
        skills=skills,responsibilities=[v['name'] for v in responsibilities],non_skill_requirements=[{
            'requirement_id':str(uuid4()),'category':'qualification','description':v['name'],'priority':'unspecified',
            'evidence':v['quote'],'origin':'market_research','source_urls':v['source_urls']} for v in qualifications])
    employers={normal(v['company']) for v in listings if v['company']}
    warnings=[]
    if count<settings.target_listings or len(employers)<settings.target_employers:warnings.append(f'Limited coverage: the sample did not reach {settings.target_listings} distinct listings and {settings.target_employers} identified employers. Missing requirements remain unknown.')
    if not skills:warnings.append('Insufficient evidence to establish job skills. Refine the scope or refresh research.')
    if qualifications:warnings.append('Qualifications vary across listings; review the individual sources rather than treating every qualification as mandatory.')
    return {'content':content.model_dump(mode='json'),'stats':stats,'responsibilities':responsibilities,'qualifications':qualifications,
        'listings':listings,'employers':len(employers),'coverage':'insufficient' if not skills else 'good' if count>=settings.target_listings and len(employers)>=settings.target_employers else 'limited','warnings':warnings}


LEASE_SECONDS=120

class PublicationPending(Exception):
    """Another worker is publishing this chat's goal; retry the run shortly."""


EXPECTED_FAILURES=(AIError,SourceRateLimit,TimeoutError,ValueError,GoalError,PublicationPending)


class DiscoveryEngine:
    def __init__(self,app,db,ai,source):
        self.app,self.ai,self.source=app,ai,source
        self.policy=POLICY+':'+source.cache_policy
        self.settings=DiscoverySettings.from_env()
        self.rows=app.state.goal_store.db.research_contexts
        self.tasks={};self.stopping=False
        graph=StateGraph(dict)
        for name,node in [('plan_research',self.plan),('search_job_listings',self.search),('extract_requirements',self.extract),('aggregate_requirements',self.combine),('generate_career_target',self.target)]:graph.add_node(name,node)
        graph.add_edge(START,'plan_research');graph.add_edge('plan_research','search_job_listings');graph.add_edge('search_job_listings','extract_requirements');graph.add_conditional_edges('extract_requirements',self.next_research_node);graph.add_edge('aggregate_requirements','generate_career_target');graph.add_edge('generate_career_target',END)
        saver=MongoDBSaver(db.client,db_name=db.name,checkpoint_collection_name='career_checkpoints',writes_collection_name='career_checkpoint_writes',ttl=86400)
        self.saver=saver
        self.graph=graph.compile(checkpointer=saver)
        self.sweeper=asyncio.create_task(self.recover())

    def get(self,identifier,owner=None):
        query={'_id':identifier,'kind':'career_discovery'}
        if owner:query['owner']=owner
        row=self.rows.find_one(query)
        if not row:raise GoalError(NOT_FOUND,404)
        return readable(row)

    def current(self,owner):
        state=self.app.state.goal_store.state.find_one({'_id':owner},{'active_discovery':1}) or {}
        if state.get('active_discovery'):
            active=self.rows.find_one({'_id':state['active_discovery'],'owner':owner,'kind':'career_discovery'})
            if active:return readable(active)
        return readable(self.rows.find_one({'owner':owner,'kind':'career_discovery'},sort=[('created_at',-1)]))

    def adopt(self,owner,identifier):
        """Make this chat the account's one active chat unless another existing chat already is."""
        state=self.app.state.goal_store.state
        state.update_one({'_id':owner},{'$setOnInsert':{'version':0,'goal_id':None,'receipts':[]}},upsert=True)
        active=(state.find_one({'_id':owner},{'active_discovery':1}) or {}).get('active_discovery')
        if active==identifier:return True
        if active and self.rows.find_one({'_id':active,'owner':owner,'kind':'career_discovery'},{'_id':1}):return False
        return bool(state.update_one({'_id':owner,'active_discovery':active},{'$set':{'active_discovery':identifier}}).matched_count)

    def insert_chat(self,owner,identifier,stamp):
        row={'_id':identifier,'kind':'career_discovery','owner':owner,'version':1,'status':'conversation','decision':None,
            'directions':[],'messages':[],'created_at':stamp,'updated_at':stamp,'receipts':[]}
        self.rows.update_one({'_id':identifier},{'$setOnInsert':row},upsert=True)

    def start(self,owner,key):
        existing=self.current(owner)
        if existing:
            self.adopt(owner,existing['_id'])
            return existing
        identifier=stable_id(owner,key,'career-discovery')
        self.insert_chat(owner,identifier,now())
        if self.adopt(owner,identifier):return self.get(identifier,owner)
        self.rows.delete_one({'_id':identifier,'owner':owner,'messages':[]})
        return self.current(owner)

    def restart(self,owner,key,body):
        """Delete the chat and the current goal (goal CAS), then open one fresh chat; same key, same chat."""
        store=self.app.state.goal_store;digest=fingerprint(body.model_dump(mode='json'))
        identifier=stable_id(owner,key,'career-discovery-restart')
        store.state.update_one({'_id':owner},{'$setOnInsert':{'version':0,'goal_id':None,'receipts':[]}},upsert=True)
        state=store.state.find_one({'_id':owner})
        receipt=state.get('discovery_restart') or {}
        if receipt.get('key')==key:
            if receipt['hash']!=digest:raise GoalError(SAVE_FAILED)
            return self.get(identifier,owner)
        changed=GoalError(UPDATED_ELSEWHERE)
        if body.goal_id is not None:
            if not ObjectId.is_valid(body.goal_id) or body.expected_selection_version is None:raise changed
            store.delete_current(owner,key,body.goal_id,body.expected_selection_version)
        elif state.get('goal_id') or body.expected_selection_version not in (None,state['version']):raise changed
        else:
            cleared=store.state.update_one({'_id':owner,'version':state['version'],'goal_id':None},
                {'$set':{'discovery_cleanup':{'at':now(),'keep':None}},'$unset':{'active_discovery':''}})
            if not cleared.matched_count:raise changed
            store.clear_discoveries(owner)
        cleanup=store.state.find_one({'_id':owner},{'discovery_cleanup':1})['discovery_cleanup']
        self.insert_chat(owner,identifier,max(now(),cleanup['at']+timedelta(milliseconds=1)))
        store.state.update_one({'_id':owner},{'$set':{'active_discovery':identifier,'discovery_restart':{'key':key,'hash':digest}}})
        return self.get(identifier,owner)

    def research_row(self,state):
        row=self.get(state['id'])
        if row.get('run')!=state['run'] or row.get('lease')!=state['lease']:
            raise GoalError(UPDATED_ELSEWHERE)
        return row

    def update(self,row,**values):
        query={'_id':row['_id'],'run':row['run'],'lease':row['lease']}
        if not self.rows.update_one(query,{'$set':{**values,'updated_at':now()}}).matched_count:raise GoalError(UPDATED_ELSEWHERE)

    async def model(self,row,stage,data,validate=None):
        token=quota_progress.set(None)
        try:
            result=await self.ai.generate(AIInput(stage=stage,context=json.dumps(data,separators=(',',':'),ensure_ascii=False)),
                Operation(row['owner'],row['run'],stage),current_revision=lambda:row['run'],validate_output=validate)
            if validate:validate(result.data)
            return result
        finally:quota_progress.reset(token)

    async def converse(self,identifier,owner,key,body,plan='free',career_stage='unspecified'):
        row=await thread(self.get,identifier,owner);digest=fingerprint(body.model_dump(mode='json'))
        receipt=next((v for v in row['receipts'] if v['key']==key),None)
        if receipt:
            if receipt['hash']!=digest:raise GoalError(SAVE_FAILED)
            return row
        if row['version']!=body.expected_version:raise GoalError(UPDATED_ELSEWHERE)
        if row.get('publication_until',now())>now():raise GoalError(STILL_WORKING)
        check_conversation_capacity(row)
        safety=await check_career_safety(self.app,body.message,surface='discovery')
        if safety.blocked:
            return await self.save_turn(row,body,key,digest,safety_reply(safety.category),{},exclude_from_model=True)
        messages=[m for m in row.get('messages',[]) if not m.get('_exclude_from_model')]
        facts=research_facts(row)
        allowed={source for fact in facts for source in fact['source_ids']}
        awaiting=row.get('stage')=='awaiting_direction'
        previous=row.get('decision') or {}
        saved_scope=row.get('scope') or previous.get('scope')
        async def understand(state):
            social_reply=conversational_reply(body.message,ongoing=bool(messages))
            if social_reply:
                question=None
                if not messages and '?' not in social_reply and row['status'] in ('conversation','failed') and missing_fields(previous.get('understanding')):
                    question=clarification_bundle(previous.get('understanding'))[0].split('. ',1)[1]
                decision=Decision.model_validate({**previous,'action':'ANSWER',
                    'scope':saved_scope,'reply':social_reply,'question':question,'source_ids':[]})
                return {'decision':decision.model_dump(mode='json'),'digest':digest}
            direction={k:v for k,v in previous.items() if k in ('scope','excluded_skills','requested_skills')}
            history=[DiscoveryHistoryMessage(role=m['role'],content=m['content']) for m in messages[-28:]]
            request=AIInput(stage='discovery_turn',context=json.dumps({
                'previous':direction,'memory':previous.get('memory',{}),'understanding':DiscoveryUnderstanding.model_validate(previous.get('understanding',{})).model_dump(mode='json'),'scope':row.get('scope'),
                'research_status':row['status'],'research_question':row.get('research_question'),'facts':facts,
                'current_directions':[item['area'] for item in row.get('directions') or []] if awaiting else []},separators=(',',':')),
                conversation=[*history,Message(role='user',content=body.message)])
            result=await self.ai.generate(request,
                Operation(owner,str(row['version']),'discovery_turn'),current_revision=lambda:str(row['version']))
            decision=Decision.model_validate(result.data.model_dump())
            partial=bool(getattr(result,'failed_sections',()))
            if partial and decision.action!='REJECT_OUT_OF_SCOPE':
                decision.action='ANSWER'
            if decision.action!='REJECT_OUT_OF_SCOPE' and any(i not in allowed for i in decision.source_ids):raise AIError('invalid_output',reason='source_reference')
            return {'decision':decision.model_dump(mode='json'),'digest':digest,
                'partial':partial}
        def evaluate(state):
            decision=Decision.model_validate(state['decision'])
            if decision.action=='REJECT_OUT_OF_SCOPE':
                return {**state,'research_ready':False}
            if decision.action=='ANSWER' or not decision.scope:
                decision.scope=Scope.model_validate(saved_scope) if saved_scope else None
            changed_field=bool(saved_scope and decision.scope and normal(saved_scope['field'])!=normal(decision.scope.field))
            decision.understanding=grounded_understanding(decision.understanding,previous.get('understanding'),messages,
                changed_field=changed_field,current_message=body.message)
            if not decision.scope and row.get('directions'):
                decision.scope=discovery_scope(decision.understanding)
            if decision.scope:
                location=decision.understanding.location
                decision.scope.career_stage=career_stage
                if location.status=='known':
                    decision.scope.locations=places(decision.understanding)
                    decision.scope.location='; '.join(decision.scope.locations) or None
                elif location.status in ('unanswered','unsure','skipped'):decision.scope.locations=[];decision.scope.location=None
            picked=matching_direction(row.get('directions'),decision.scope.area) if (awaiting and decision.scope
                and decision.action=='CONFIRM_AREA') else None
            return {**state,'decision':decision.model_dump(mode='json'),'research_ready':ready_for_research(decision),
                'changed_field':changed_field,'picked':picked['area'] if picked else None}
        def route(state):
            action=state['decision']['action']
            if state.get('picked'):return 'pick'
            if action in ('ANSWER','REJECT_OUT_OF_SCOPE') or not state['research_ready']:return 'clarify'
            if row['status'] in ('researching','waiting') or action=='REFINE_SKILLS':return 'settle'
            if row.get('directions') and not state.get('changed_field'):return 'choose' if awaiting else 'settle'
            return 'suggest'
        def clarify(state):
            decision=state['decision']
            if decision['action'] in ('ANSWER','REJECT_OUT_OF_SCOPE'):return state
            questions=clarification_bundle(decision['understanding'])
            if decision['action'] not in ('ASK_CLARIFICATION','SUGGEST_ROLES'):
                decision.update(action='ASK_CLARIFICATION',reply=questions[0].split('. ',1)[1],question=None)
            if not decision.get('question') and '?' not in decision['reply']:
                decision['question']=questions[0].split('. ',1)[1]
            return {**state,'decision':decision}
        def choose(state):
            decision=state['decision']
            question='Which direction should I research: '+listed([item['area'] for item in row['directions']])+'? You can also ask for three more.'
            if decision['action'] in ('START_RESEARCH','CONFIRM_AREA','SUGGEST_ROLES'):
                decision.update(action='ASK_CLARIFICATION',reply=question,question=None)
            elif not decision.get('question') and '?' not in decision['reply']:decision['question']=question
            decision['recommendations']=[]
            return {**state,'decision':decision}
        def settle(state):
            decision=state['decision']
            if decision['action'] in ('START_RESEARCH','CONFIRM_AREA','SUGGEST_ROLES'):
                decision.update(action='ANSWER',question=None)
                if row.get('scope'):
                    decision['reply']='Your career direction is '+row['scope']['area']+'.'+(
                        ' Research for this direction is continuing.' if row['status'] in ('researching','waiting') else '')
            decision['recommendations']=[]
            return {**state,'decision':decision}
        async def suggest(state):
            decision=Decision.model_validate(state['decision'])
            grounding=await self.ground(row,key,decision)
            directions=await self.suggest_directions(row,decision,row.get('suggested_areas') or [],grounding)
            value=decision.model_dump(mode='json')
            value.update(action='SUGGEST_ROLES',question=None,recommendations=directions,reply=directions_reply())
            return {**state,'decision':value,'directions':directions,'grounding':grounding}
        def pick(state):
            state['decision'].update(action='CONFIRM_AREA',question=None)
            return state
        graph=StateGraph(dict);graph.add_node('understand_intent',understand);graph.add_node('evaluate_readiness',evaluate)
        for name,node in (('clarify_scope',clarify),('choose_direction',choose),('settle_turn',settle),('suggest_directions',suggest),('confirm_direction',pick)):
            graph.add_node(name,node);graph.add_edge(name,END)
        graph.add_edge(START,'understand_intent');graph.add_edge('understand_intent','evaluate_readiness')
        graph.add_conditional_edges('evaluate_readiness',route,{'clarify':'clarify_scope','choose':'choose_direction','settle':'settle_turn','suggest':'suggest_directions','pick':'confirm_direction'})
        compiled=graph.compile(checkpointer=self.saver)
        config={'configurable':{'thread_id':'discovery-conversation:'+identifier+':'+key}}
        with tracing_context(enabled=False):
            snapshot=await compiled.aget_state(config)
            if snapshot.values and snapshot.values.get('digest')!=digest:raise GoalError(SAVE_FAILED)
            value=await compiled.ainvoke(None if snapshot.next else {},config) if not snapshot.values or snapshot.next else snapshot.values
        decision=value['decision']
        rejected=decision['action']=='REJECT_OUT_OF_SCOPE'
        if rejected:
            decision=Decision(action='REJECT_OUT_OF_SCOPE',scope=None,question=None,
                reply='That one’s outside what I can help with, but I’m all yours for anything career-related. Tell me what kind of work interests you, or ask me about a role, an application or an interview.').model_dump(mode='json')
        if decision['action']=='ANSWER' and row.get('scope'):
            decision['scope']=row['scope']
        values={}
        reply=plain_reply(decision['reply'])
        if value.get('directions'):
            values.update(directions=value['directions'],stage='awaiting_direction',grounding=value['grounding'],
                suggested_areas=list(dict.fromkeys([*(row.get('suggested_areas') or []),*[item['area'] for item in value['directions']]]))[-MAX_EXCLUDED_AREAS:])
            if row['status']=='failed':values.update(status='conversation',error_code=None)
            reply=directions_reply()
        elif value.get('changed_field') and row.get('directions'):
            values['directions']=[]
            if awaiting:values['stage']=None
        if value.get('picked'):
            research,scope=await thread(self.confirmation_values,row,value['picked'],decision,plan,career_stage)
            values.update(research)
            reply=research_message(scope)
            decision.update(scope=scope.model_dump(mode='json'),reply=reply)
        if (decision['action']=='REFINE_SKILLS' and not value.get('partial') and row['status'] in ('review','confirmed')
                and row.get('selected_direction') and row.get('aggregate')):
            values.update(await thread(self.research_values,row,row['scope'],None,plan,reuse=row))
            reply='Updating your goal with these skill changes, using the listings I already found.'
            decision['reply']=reply
        if not rejected:values['decision']=decision
        if decision.get('question'):
            question=plain_reply(decision['question'])
            normalize=lambda text:' '.join(re.findall(r'\w+',text.casefold()))
            if ' '+normalize(question)+' ' in ' '+normalize(reply)+' ':
                decision['question']=None
            else:reply+='\n\n'+question
        links=citations(decision.get('source_ids',[])[:3],row.get('sources') or [])
        if links:reply+=' '+links
        if value.get('partial') and not rejected:
            reply+='\n\nSome details could not be completed. I kept the parts I could verify; you can clarify the missing details in your next message.'
        updated=await self.save_turn(row,body,key,digest,reply,values)
        if updated['status'] in ('researching','waiting'):self.launch(identifier)
        return updated

    async def save_turn(self,row,body,key,digest,reply,values,*,exclude_from_model=False):
        identifier,owner=row['_id'],row['owner']
        messages=[{'role':'user','content':body.message},{'role':'assistant','content':reply}]
        if exclude_from_model:
            for message in messages:message['_exclude_from_model']=True
        changed=await thread(self.rows.update_one,{'_id':identifier,'owner':owner,'version':body.expected_version,'status':'confirmed' if row['status']=='confirmed' else {'$ne':'confirmed'},
            '$or':[{'publication_until':{'$exists':False}},{'publication_until':{'$lte':now()}}]},
            {'$set':{**values,'updated_at':now()},'$inc':{'version':1},'$push':{
                'messages':{'$each':messages},
                'receipts':{'$each':[{'key':key,'hash':digest}],'$slice':-100}}})
        if not changed.matched_count:raise GoalError(UPDATED_ELSEWHERE)
        return await thread(self.get,identifier,owner)

    async def ground(self,row,key,decision):
        """At most one inexpensive listing lookup so suggestions reflect the user's places; failures are skipped."""
        if not getattr(self.source,'configured',True):return []
        understanding=decision.understanding;scope=decision.scope
        work=understanding.role_family_or_work.value if understanding.role_family_or_work.status=='known' else None
        work=None if work=='keep it broad' else work
        wanted=search_places(scope)
        context=ResearchContext(field=scope.field,role=work or scope.field,location='; '.join(wanted))
        query=' '.join(v for v in (scope.field,work,' '.join(wanted),'jobs',str(now().year)) if v)[:180]
        try:
            with research_budget(self.rows.database,row['owner'],'discovery-grounding',row['_id']+':'+key):
                found=await self.source.collect_query(context,query)
        except (GoalError,TimeoutError,ValueError) as error:
            log.warning('discovery_grounding_skipped reason=%s',type(error).__name__)
            return []
        return [{'title':source.title,'excerpt':(source.evidence or '')[:GROUNDING_EXCERPT]} for source in found[:GROUNDING_SOURCES]]

    async def suggest_directions(self,row,decision,excluded,grounding):
        excluded=list(excluded)[-MAX_EXCLUDED_AREAS:];blocked={normal(area) for area in excluded}
        def validate(output):
            areas=[normal(item.area) for item in Directions.model_validate(output.model_dump()).directions]
            if len(areas)!=MAX_DIRECTIONS or len(set(areas))!=MAX_DIRECTIONS:raise AIError('invalid_output',reason='direction_count')
            if blocked.intersection(areas):raise AIError('invalid_output',reason='excluded_area')
        understanding=decision.understanding
        context={'field':decision.scope.field,'places':search_places(decision.scope),'memory':decision.memory.model_dump(mode='json'),
            'understanding':{name:answer.value for name in DiscoveryUnderstanding.model_fields
                if (answer:=getattr(understanding,name)).status=='known' and name!='skill_ambiguity'},
            'excluded_areas':excluded,'grounding':grounding}
        result=await self.ai.generate(AIInput(stage='discovery_directions',context=json.dumps(context,separators=(',',':'),ensure_ascii=False)),
            Operation(row['owner'],str(row['version']),'discovery_directions'),current_revision=lambda:str(row['version']),validate_output=validate)
        validate(result.data)
        return [item.model_dump(mode='json') for item in result.data.directions]

    async def more_directions(self,identifier,owner,key,body):
        row=await thread(self.get,identifier,owner);digest=fingerprint({'more':body.model_dump(mode='json')})
        receipt=next((v for v in row['receipts'] if v['key']==key),None)
        if receipt:
            if receipt['hash']!=digest:raise GoalError(SAVE_FAILED)
            return row
        if row['version']!=body.expected_version:raise GoalError(UPDATED_ELSEWHERE)
        if row.get('stage')!='awaiting_direction':raise GoalError('There are no directions to replace.')
        check_conversation_capacity(row)
        decision=Decision.model_validate(row['decision'])
        decision.scope=decision.scope or discovery_scope(decision.understanding)
        if not decision.scope:raise GoalError('Complete the discovery context in chat before requesting more directions.',422)
        excluded=row.get('suggested_areas') or [item['area'] for item in row.get('directions') or []]
        directions=await self.suggest_directions(row,decision,excluded,row.get('grounding') or [])
        value=decision.model_dump(mode='json')
        value.update(action='SUGGEST_ROLES',question=None,recommendations=directions,reply=directions_reply(more=True))
        changed=await thread(self.rows.update_one,{'_id':identifier,'owner':owner,'version':body.expected_version,'stage':'awaiting_direction'},
            {'$set':{'directions':directions,'decision':value,'updated_at':now(),
                'suggested_areas':list(dict.fromkeys([*excluded,*[item['area'] for item in directions]]))[-MAX_EXCLUDED_AREAS:]},
             '$inc':{'version':1},'$push':{'messages':{'role':'assistant','content':directions_reply(more=True)},
                'receipts':{'$each':[{'key':key,'hash':digest}],'$slice':-100}}})
        if not changed.matched_count:raise GoalError(UPDATED_ELSEWHERE)
        return await thread(self.get,identifier,owner)

    def confirmation_values(self,row,area,decision,plan,career_stage='unspecified'):
        """Research values for a chosen direction; the monthly allowance is checked before research starts."""
        direction=matching_direction(row.get('directions'),area)
        if not direction:raise GoalError('Choose one of the suggested directions.')
        if row['status'] in ('researching','waiting'):raise GoalError(STILL_WORKING)
        current=Decision.model_validate(decision) if decision else None
        previous_scope=(current.scope or discovery_scope(current.understanding)) if current else None
        if not previous_scope:raise GoalError('Complete the discovery context in chat before choosing a direction.',422)
        self.app.state.goal_store.check_replacement(row['owner'],plan)
        self.adopt(row['owner'],row['_id'])
        understanding=current.understanding;chosen=places(understanding)
        scope=Scope(field=previous_scope.field,area=direction['area'],specificity='role_area',
            career_stage=career_stage,
            locations=chosen,location='; '.join(chosen) or None)
        values=self.research_values(row,scope.model_dump(mode='json'),understanding.model_dump(),plan)
        values['selected_direction']=direction['area']
        return values,scope

    def confirm(self,identifier,owner,key,body,plan,career_stage='unspecified'):
        row=self.get(identifier,owner);digest=fingerprint({'confirm':body.model_dump(mode='json')})
        receipt=next((v for v in row['receipts'] if v['key']==key),None)
        if receipt:
            if receipt['hash']!=digest:raise GoalError(SAVE_FAILED)
            return row
        if row['version']!=body.expected_version or row.get('publication_until',now())>now():raise GoalError(UPDATED_ELSEWHERE)
        check_conversation_capacity(row)
        values,scope=self.confirmation_values(row,body.area,row.get('decision'),plan,career_stage)
        reply=research_message(scope)
        values['decision']={**row['decision'],'action':'CONFIRM_AREA','scope':scope.model_dump(mode='json'),'question':None,'reply':reply}
        changed=self.rows.update_one({'_id':identifier,'owner':owner,'version':body.expected_version,'status':row['status'],
            '$or':[{'publication_until':{'$exists':False}},{'publication_until':{'$lte':now()}}]},
            {'$set':values,'$inc':{'version':1},'$push':{
                'messages':{'$each':[{'role':'user','content':'Let’s research '+scope.area+'.'},{'role':'assistant','content':reply}]},
                'receipts':{'$each':[{'key':key,'hash':digest}],'$slice':-100}}})
        if not changed.matched_count:raise GoalError(UPDATED_ELSEWHERE)
        return self.get(identifier,owner)

    def publication_selection(self,row):
        store=self.app.state.goal_store
        selection=store.state.find_one({'_id':row['owner']}) or {}
        if selection.get('active_discovery')!=row['_id']:raise GoalError(NEWER_CONVERSATION)
        return selection.get('version',0)

    def research_values(self,row,scope,understanding,plan,reuse=None):
        selection_version=self.publication_selection(row)
        scope_key=reuse['scope_key'] if reuse else fingerprint({'scope':{k:normal(v) if isinstance(v,str) else v for k,v in scope.items()},'context':research_context(understanding)})
        cached=reuse or self.rows.find_one({'kind':'career_discovery','owner':row['owner'],'scope_key':scope_key,
            'research_policy':self.policy,'aggregate':{'$ne':None},'researched_at':{'$gt':now()-timedelta(hours=self.settings.freshness_hours)}},sort=[('researched_at',-1)])
        if not reuse and row.get('scope_key')==scope_key and row.get('research_policy')==self.policy and row['status'] in ('failed','researching','waiting'):cached=row
        values={'publication_selection_version':selection_version,'account_type':plan,'run':uuid4().hex,'scope':scope,'scope_key':scope_key,'status':'researching','stage':'plan_research',
            'research_policy':self.policy,'next_attempt_at':now(),'lease':None,'lease_until':now(),'error_code':None,'limit_scope':None,'provider':None,'updated_at':now()}
        for field in ('plan','sources','searched','listings','evaluated','aggregate','generation','researched_at','search_failures','candidates','source_places','assessments','split_batches','narrowed_sources','extraction_failures','followup_requested','rejected_source_ids','replacement_searches','replacement_query','replacement_shortfall'):
            values[field]=cached.get(field) if cached else None
        if cached and cached.get('research_policy')!=self.policy:values.update(aggregate=None,assessments=None)
        values.update(summary=None,summary_version=None,review_id=None,attempts={},research_question=None,
            research_round=1,research_fallback=False,search_exhausted=False,research_progress=None)
        return values

    async def plan(self,state):
        row=await thread(self.research_row,state)
        if row.get('plan') and row['plan'].get('queries'):return state
        if final_round(row):plan=Plan(related_roles=[],queries=list(FALLBACK_QUERY_TERMS))
        else:
            result=await self.model(row,'discovery_plan',{'scope':row['scope'],'research_context':research_context((row.get('decision') or {}).get('understanding')),'year':now().year})
            plan=Plan.model_validate(result.data.model_dump())
        scope=Scope.model_validate(row['scope'])
        prefix=' '.join(v for v in (scope.field,scope.area,scope.career_stage.replace('_',' ') if scope.career_stage!='unspecified' else None,str(now().year)) if v)
        queries=list(dict.fromkeys((prefix+' '+v+' job requirements')[:180] for v in plan.queries))
        await thread(self.update,row,plan={'related_roles':plan.related_roles,'queries':queries},stage='search_job_listings')
        return state

    def research_queries(self,row):
        """Per-place (query, place) pairs; the place count splits the existing query and follow-up budget."""
        scope=Scope.model_validate(row['scope']);wanted=search_places(scope)
        base=[q if normal(scope.field) in normal(q) else scope.field+' '+q for q in row['plan']['queries']]
        share=max(1,len(base)//len(wanted));followup_share=self.settings.max_followups//len(wanted)
        stage=scope.career_stage.replace('_',' ') if scope.career_stage!='unspecified' else None
        initial=[];followups=[]
        for place in wanted:
            initial+=[((place+' '+query)[:180],place) for query in base[:share]]
            prefix=' '.join(v for v in (scope.field,scope.area,place,stage,str(now().year)) if v)
            followups+=[((prefix+' '+term)[:180],place) for term in (
                'individual employer vacancy responsibilities required skills',
                'related role employers careers job qualifications')[:followup_share]]
        initial=list(dict.fromkeys(initial))
        return list(dict.fromkeys(initial+followups)),initial

    async def search(self,state):
        row=await thread(self.research_row,state)
        if row.get('aggregate') or row.get('search_exhausted'):return state
        scope=Scope.model_validate(row['scope'])
        searched=row.get('searched') or [];found=row.get('candidates') or row.get('sources') or [];failures=row.get('search_failures') or []
        source_places=row.get('source_places') or {}
        queries,initial=self.research_queries(row)
        remaining=[(q,place) for q,place in initial if q not in searched]
        if not remaining:
            if not row.get('followup_requested'):return state
            remaining=[(q,place) for q,place in queries if q not in searched]
        async def fetch(query,place):
            context=ResearchContext(field=scope.field,role=scope.area,location=place,seniority_level=scope.career_stage)
            for attempt in range(2):
                try:
                    with research_budget(self.rows.database,row['owner'],'discovery',row['run']):
                        return await self.source.collect_discovery_query(context,query)
                except (ResearchLimit,SourceRateLimit):raise
                except (TimeoutError,GoalError):
                    if attempt:raise
                    await asyncio.sleep(.5)
        for query,place in remaining:
            try:
                result=await fetch(query,place)
            except SourceRateLimit:
                await thread(self.update,row,followup_requested=True,stage='assess_job_listings')
                raise
            except ResearchLimit as error:
                failures.append(error.code)
                await thread(self.update,row,search_failures=failures,search_exhausted=True,followup_requested=False,stage='assess_job_listings')
                break
            except (TimeoutError,GoalError,ValueError):
                failures.append('source_unavailable')
            else:
                fresh=[v.model_dump(mode='json') for v in result]
                for source in candidates(fresh):source_places.setdefault(source.source_id,place)
                found=[source.model_dump(mode='json') for source in candidates([*found,*fresh])]
            searched.append(query)
            await thread(self.update,row,candidates=found,searched=searched,search_failures=failures,source_places=source_places,followup_requested=False,stage='assess_job_listings')
        return state

    async def assess_candidates(self,state):
        row=await thread(self.research_row,state)
        sources=[DiscoverySource.model_validate(v) for v in row.get('candidates') or row.get('sources') or []
            if v['source_id'] not in (row.get('rejected_source_ids') or [])]
        assessments=row.get('assessments') or {}
        rejected=set(row.get('rejected_source_ids') or [])
        failed=[]
        for source in sources:
            if excluded_kind(source) and source.source_id not in rejected:
                assessments[source.source_id]={'relevant':False,'score':0,'company':source.company,'quote':None}
                failed.append(source.source_id)
        pending=[source for source in sources if source.source_id not in assessments and source.source_id not in rejected]
        for offset in range(0,len(pending),3):
            batch=pending[offset:offset+3]
            def validate(output):validate_assessments(SourceAssessments.model_validate(output.model_dump()),batch)
            try:
                result=await self.model(row,'discovery_assess',{'scope':row['scope'],'research_context':research_context((row.get('decision') or {}).get('understanding')),
                    'sources':[{'ref':i,'url':v.url,'title':v.title,'excerpt':v.evidence} for i,v in enumerate(batch)]},validate)
                values=validate_assessments(result.data,batch)
                assessments.update(values)
                failed.extend(key for key,value in values.items() if not value['relevant'])
            except (AIError,TimeoutError,ValueError) as error:
                if not (isinstance(error,AIError) and error.code in ('invalid_output','incomplete_output') or skippable(row,error)):raise
                log.warning('discovery_evidence_rejected stage=discovery_assess reason=%s fields=%s',getattr(error,'reason',None) or 'assessment_validation',getattr(error,'fields',None))
                failed.extend(source.source_id for source in batch)
            await thread(self.update,row,assessments=assessments)
        return sources,assessments,failed

    async def replace_rejected_evidence(self,state,source_ids):
        row=await thread(self.research_row,state)
        rejected=list(dict.fromkeys([*(row.get('rejected_source_ids') or []),*source_ids]))
        if row.get('replacement_searches') or row.get('search_exhausted'):
            await thread(self.update,row,rejected_source_ids=rejected,replacement_shortfall=bool(row.get('replacement_searches')),
                sources=[v for v in row.get('sources') or [] if v['source_id'] not in rejected])
            return False
        scope=Scope.model_validate(row['scope'])
        query=' '.join(v for v in (scope.field,scope.area,search_places(scope)[0],
            scope.career_stage.replace('_',' ') if scope.career_stage!='unspecified' else None,
            str(now().year),'alternative employers individual job vacancies responsibilities required skills') if v)[:350]
        await thread(self.update,row,replacement_searches=1,rejected_source_ids=rejected,
            sources=[v for v in row.get('sources') or [] if v['source_id'] not in rejected],
            stage='search_job_listings',replacement_query=query)
        await self.finish_replacement_search(state)
        return True

    async def finish_replacement_search(self,state):
        row=await thread(self.research_row,state)
        query=row.get('replacement_query')
        if not query:return
        scope=Scope.model_validate(row['scope']);place=search_places(scope)[0]
        context=ResearchContext(field=scope.field,role=scope.area,location=place,seniority_level=scope.career_stage)
        try:
            with research_budget(self.rows.database,row['owner'],'discovery',row['run']):
                found=await self.source.collect_discovery_query(context,query)
        except SourceRateLimit:raise
        except (TimeoutError,GoalError) as error:
            await thread(self.update,row,replacement_query=None,replacement_shortfall=True,stage='assess_job_listings',
                search_exhausted=isinstance(error,ResearchLimit) or bool(row.get('search_exhausted')))
            return
        previous=row.get('candidates') or []
        known={v['url'] for v in previous}
        fresh=[v.model_dump(mode='json') for v in found if v.url not in known]
        source_places=row.get('source_places') or {}
        for source in candidates(fresh):source_places.setdefault(source.source_id,place)
        await thread(self.update,row,replacement_query=None,searched=[*(row.get('searched') or []),query],source_places=source_places,
            candidates=[v.model_dump(mode='json') for v in candidates([*previous,*fresh])],stage='assess_job_listings')
        if not fresh:await thread(self.update,row,replacement_shortfall=True)

    async def extract_batch(self,state,batch,*,max_requirements=15):
        row=await thread(self.research_row,state)
        batch=[v for v in batch if v.source_id not in (row.get('evaluated') or [])]
        if not batch:return
        signature=fingerprint([v.source_id for v in batch])
        split=signature in (row.get('split_batches') or [])
        if len(batch)==1 and batch[0].source_id in (row.get('narrowed_sources') or []):max_requirements=NARROWED_REQUIREMENTS
        if not split:
            scope=Scope.model_validate(row['scope'])
            def validate(output):
                parsed=Listings.model_validate(output.model_dump());validated_listings(parsed,batch,scope)
                if any(len(v.requirements)>max_requirements for v in parsed.listings):raise AIError('invalid_output',reason='requirement_limit')
                if any(i<0 or i>=len(batch) for i in parsed.question_refs) or parsed.question and not parsed.question_refs:
                    raise AIError('invalid_output',reason='question_reference')
            try:
                result=await self.model(row,'discovery_extract',{'scope':row['scope'],'memory':(row.get('decision') or {}).get('memory',{}),
                    'research_context':research_context((row.get('decision') or {}).get('understanding')),'previous_question':row.get('research_question'),'max_requirements':max_requirements,
                    'sources':[{'ref':i,'title':v.title,'excerpt':v.evidence} for i,v in enumerate(batch)]},validate)
            except AIError as error:
                if error.code not in ('incomplete_output','context_limit'):raise
                if len(batch)>1:
                    await thread(self.update,row,split_batches=[*(row.get('split_batches') or []),signature]);split=True
                elif max_requirements>NARROWED_REQUIREMENTS:
                    await thread(self.update,row,narrowed_sources=list(dict.fromkeys([*(row.get('narrowed_sources') or []),batch[0].source_id])))
                    return await self.extract_batch(state,batch,max_requirements=NARROWED_REQUIREMENTS)
                else:
                    await thread(self.update,row,extraction_failures=list(dict.fromkeys([*(row.get('extraction_failures') or []),batch[0].source_id])),
                        evaluated=[*(row.get('evaluated') or []),batch[0].source_id])
                    return
            else:
                extracted=validated_listings(result.data,batch,scope)
                supported={item['source_id'] for item in extracted}
                rejected=[item.source_id for item in batch if item.source_id not in supported]
                row=await thread(self.research_row,state)
                values={'listings':[*(row.get('listings') or []),*extracted],
                    'evaluated':[*(row.get('evaluated') or []),*[v.source_id for v in batch]],'generation':result.generation.model_dump(mode='json')}
                if result.data.question and not row.get('research_question'):
                    question=plain_reply(result.data.question)
                    links=citations([batch[i].source_id for i in result.data.question_refs],[v.model_dump(mode='json') for v in batch])
                    values['research_question']=question
                    await thread(self.rows.update_one,{'_id':row['_id'],'run':row['run'],'lease':row['lease']},
                        {'$push':{'messages':{'role':'assistant','content':question+' '+links}}})
                await thread(self.update,row,**values)
                if rejected:raise EvidenceRejected(rejected)
                return
        if split:
            middle=len(batch)//2
            await self.extract_batch(state,batch[:middle])
            await self.extract_batch(state,batch[middle:])

    async def extract(self,state):
        row=await thread(self.research_row,state)
        if row.get('aggregate'):return state
        await self.finish_replacement_search(state)
        while True:
            try:
                row=await thread(self.research_row,state)
                await thread(self.update,row,stage='assess_job_listings')
                sources,assessments,rejected=await self.assess_candidates(state)
                if rejected:
                    await self.replace_rejected_evidence(state,rejected)
                    continue
                row=await thread(self.research_row,state)
                selected=ranked_sources(sources,assessments,row.get('evaluated') or [],row.get('listings') or [],self.settings.max_listings)
                selected=[v for v in selected if v.source_id not in (row.get('rejected_source_ids') or [])]
                if not selected:raise EvidenceRejected([])
                await thread(self.update,row,sources=[v.model_dump(mode='json') for v in selected],stage='extract_requirements')
                rejected=[]
                for offset in range(0,len(selected),3):
                    batch=selected[offset:offset+3]
                    try:await self.extract_batch(state,batch)
                    except EvidenceRejected as error:rejected.extend(error.source_ids)
                    except (AIError,TimeoutError,ValueError) as error:
                        if not (isinstance(error,AIError) and error.code=='invalid_output' or skippable(row,error)):raise
                        log.warning('discovery_evidence_rejected stage=discovery_extract reason=%s fields=%s',getattr(error,'reason',None) or 'extraction_validation',getattr(error,'fields',None))
                        rejected.extend(v.source_id for v in batch)
                if rejected:raise EvidenceRejected(rejected)
                return state
            except EvidenceRejected as error:
                replaced=await self.replace_rejected_evidence(state,error.source_ids)
                if not replaced and not error.source_ids:
                    if final_round(row):return state
                    raise AIError('invalid_output',reason='provenance') from None

    def selected_listings(self,row):
        ids={source['source_id'] for source in row.get('sources') or []}
        return [listing for listing in row.get('listings') or [] if listing['source_id'] in ids]

    async def next_research_node(self,state):
        row=await thread(self.research_row,state)
        if row.get('aggregate'):return 'aggregate_requirements'
        result=aggregate(Scope.model_validate(row['scope']),self.selected_listings(row),self.settings)
        if result['coverage']=='good':return 'aggregate_requirements'
        progress=[len(row.get(field) or []) for field in ('searched','candidates','evaluated','listings','rejected_source_ids')]
        if row.get('research_progress')==progress:return 'aggregate_requirements'
        sources=[DiscoverySource.model_validate(v) for v in row.get('candidates') or row.get('sources') or []
            if v['source_id'] not in (row.get('rejected_source_ids') or [])]
        selected=ranked_sources(sources,row.get('assessments') or {},row.get('evaluated') or [],row.get('listings') or [],self.settings.max_listings)
        if any(v.source_id not in (row.get('evaluated') or []) for v in selected):
            await thread(self.update,row,research_progress=progress)
            return 'extract_requirements'
        queries,_=self.research_queries(row)
        if not row.get('search_exhausted') and any(q not in (row.get('searched') or []) for q,_place in queries):
            await thread(self.update,row,followup_requested=True,research_progress=progress)
            return 'search_job_listings'
        return 'aggregate_requirements'

    async def combine(self,state):
        row=await thread(self.research_row,state)
        if row.get('aggregate'):return state
        await thread(self.update,row,stage='aggregate_requirements')
        result=aggregate(Scope.model_validate(row['scope']),self.selected_listings(row),self.settings)
        rejected=len(set(row.get('rejected_source_ids') or []) | {key for key,item in (row.get('assessments') or {}).items() if not item.get('relevant',False)})
        if rejected:result['warnings'].append(f'{rejected} retrieved pages were excluded as irrelevant, unsupported or unusable evidence; only validated listings support this target.')
        if rejected and row.get('replacement_shortfall'):result['warnings'].append('The single replacement search did not replace every rejected source. This target uses only the usable evidence retained; research coverage may be limited.')
        supported={listing['source_id'] for listing in result['listings']}
        await thread(self.update,row,aggregate=result,sources=[source for source in row.get('sources') or [] if source['source_id'] in supported],stage='generate_career_target')
        return state

    async def target(self,state):
        for _ in range(3):
            row=await thread(self.research_row,state);result=row['aggregate'];scope=Scope.model_validate(row['scope'])
            if 'publication_selection_version' not in row:
                row['publication_selection_version']=await thread(self.publication_selection,row)
                await thread(self.update,row,publication_selection_version=row['publication_selection_version'])
            await thread(self.update,row,stage='generate_career_target')
            decision=row.get('decision') or {};excluded={normal(v) for v in decision.get('excluded_skills',[])}
            requested=decision.get('requested_skills',[])
            def validate(output):
                summary=MarketSummary.model_validate(output.model_dump())
                if any(i<0 or i>=len(result['responsibilities']) for i in summary.responsibility_refs):raise AIError('invalid_output',reason='summary_reference')
                names=set()
                for skill in summary.skills:
                    if normal(skill.name) in names:raise AIError('invalid_output',reason='duplicate_skill')
                    names.add(normal(skill.name))
                    if any(i<0 or i>=len(result['stats']) for i in skill.skill_refs):raise AIError('invalid_output',reason='skill_reference')
                    if not skill.skill_refs and skill.name not in requested:raise AIError('invalid_output',reason='unsupported_recommendation')
                    if normal(skill.name) in excluded or any(normal(result['stats'][i]['name']) in excluded for i in skill.skill_refs):raise AIError('invalid_output',reason='excluded_skill')
            generation=row.get('generation')
            if row.get('summary') and row.get('summary_version')==row['version']:summary=MarketSummary.model_validate(row['summary']);validate(summary)
            elif row.get('research_fallback'):summary=aggregate_summary(result,decision)
            else:
                response=await self.model(row,'discovery_summary',{'scope':row['scope'],'memory':decision.get('memory',{}),
                    'understanding':DiscoveryUnderstanding.model_validate(decision.get('understanding',{})).model_dump(mode='json'),'excluded_skills':decision.get('excluded_skills',[]),'requested_skills':requested,
                    'skills':[{'name':v['name'],'context':v['context']} for v in result['content']['skills']],
                    'frequencies':result['stats'],'responsibilities':result['responsibilities']},validate)
                summary=MarketSummary.model_validate(response.data.model_dump())
                generation=generation or response.generation.model_dump(mode='json')
            content=JDExtraction.model_validate(result['content'])
            content.responsibilities=[result['responsibilities'][i]['name'] for i in dict.fromkeys(summary.responsibility_refs)]
            content.skills=[]
            settled=settle([{'name':v.name,'sub_skills':[sub.model_dump() for sub in v.sub_skills]} for v in summary.skills])
            for recommendation,settled_skill in zip(summary.skills,settled):
                refs=recommendation.skill_refs
                urls=list(dict.fromkeys(url for i in refs for url in result['content']['skills'][i]['source_urls']))[:10]
                content.skills.append(ReviewSkill(name=recommendation.name,category=result['content']['skills'][refs[0]]['category'] if refs else 'technical',
                    priority='suggested',origin='generated_guidance' if refs else 'user_declaration',
                    priority_origin='generated_guidance' if refs else 'user_declaration',source_urls=urls,sub_skills=settled_skill['sub_skills'],
                    context=(recommendation.learning_priority.title()+' learning priority · '+recommendation.relevance)[:600]))
            evidence=DiscoveryEvidence(research_id=row['_id']+':'+row['run']+':'+str(row['version']),selected_area=scope.area,
                related_roles=row['plan']['related_roles'],specificity=scope.specificity,listings_analysed=len(result['listings']),
                employers_analysed=result['employers'],coverage=result['coverage'],source_ids=list(dict.fromkeys(v['source_id'] for v in result['listings'])),
                researched_at=row.get('researched_at') or now())
            generation=Generation.model_validate(generation or Generation(provider='python',model='listing-aggregate',
                prompt_version='discovery-aggregate-v1',generated_at=now()).model_dump(mode='json'))
            review=await thread(self.app.state.review_store.create_discovery,row['owner'],row['run']+':'+str(row['version']),content,generation,evidence)
            await thread(self.rows.update_one,{'_id':evidence.research_id},{'$setOnInsert':{
                'kind':'career_discovery_evidence','owner':row['owner'],'review_id':review.id,'scope':row['scope'],
                'sources':row.get('sources') or [],'aggregate':result,'summary':summary.model_dump(),'created_at':now()}},upsert=True)
            def message(status):return summary_message(scope,result,summary,row.get('sources') or [],status)
            if await thread(self.publish_target,row,review,summary,result,evidence,message):return state
        raise PublicationPending

    def publish_target(self,row,review,summary,result,evidence,message):
        """Save validated guidance as the current goal, replacing any other goal, with bounded replay."""
        query={'_id':row['_id'],'run':row['run'],'lease':row['lease'],'version':row['version']}
        locked=self.rows.update_one({**query,'$or':[{'publication_until':{'$exists':False}},{'publication_until':{'$lte':now()}}]},
            {'$set':{'publication_until':now()+timedelta(seconds=30)}})
        if not locked.matched_count:return False
        try:
            owner=row['owner'];key='discovery-auto:'+row['_id']+':'+row['run']+':'+str(row['version'])
            command=SaveGoal(target_type='career_exploration',role=review.content.role,field=review.content.field,
                company=None,job_url=None,location=review.content.location,seniority_level=review.content.seniority_level,
                employment_type=review.content.employment_type,review_id=review.id,expected_review_version=review.version,
                expected_selection_version=row['publication_selection_version'])
            current=self.app.state.goal_store.current(owner).get('goal')
            own_goal=current and current.discovery and current.discovery.research_id.split(':')[0]==row['_id']
            if not own_goal and self.publication_selection(row)!=row['publication_selection_version']:
                raise GoalError(UPDATED_ELSEWHERE)
            goal=self.app.state.review_store.goal(review,owner,key,command)
            memory=(row.get('decision') or {}).get('memory',{})
            goal.interests=memory.get('interests',[]);goal.preferences=memory.get('preferences',[])
            saved=self.app.state.goal_store.confirm(owner,key,command,goal,discovery_id=row['_id'],plan=account_type(row))['goal']
            changed=self.rows.update_one(query,{'$set':{'summary':summary.model_dump(),'summary_version':row['version'],
                'review_id':saved.id if saved else review.id,'status':'review','aggregate':result,'stage':'career_goal_updated',
                'researched_at':evidence.researched_at,'error_code':None,'lease_until':now(),'updated_at':now()},
                '$push':{'messages':{'role':'assistant','content':message(AUTO_SAVED)}}})
            return bool(changed.matched_count)
        finally:self.rows.update_one(query,{'$unset':{'publication_until':''}})

    def launch(self,identifier):
        if identifier in self.tasks or self.stopping:return
        task=asyncio.create_task(self.run(identifier));self.tasks[identifier]=task
        task.add_done_callback(lambda _:self.tasks.pop(identifier,None))

    async def run(self,identifier):
        row=await thread(self.rows.find_one_and_update,{'_id':identifier,'kind':'career_discovery','status':{'$in':['researching','waiting']},'next_attempt_at':{'$lte':now()},'lease_until':{'$lte':now()}},{'$set':{'lease':uuid4().hex,'lease_until':now()+timedelta(seconds=LEASE_SECONDS),'status':'researching'}},return_document=ReturnDocument.AFTER)
        if not row:return
        async def renew():
            await thread(self.rows.update_one,{'_id':identifier,'lease':row['lease'],'status':'researching'},
                {'$set':{'lease_until':now()+timedelta(seconds=LEASE_SECONDS)}})
        try:
            async with leased(renew,LEASE_SECONDS):
                with tracing_context(enabled=False):await self.research(row)
        except asyncio.CancelledError:
            with suppress(GoalError):await thread(self.update,row,lease_until=now())
            raise
        except PublicationPending:
            with suppress(GoalError):await thread(self.update,row,next_attempt_at=now()+timedelta(seconds=1),lease_until=now())
        except (AIError,SourceRateLimit,TimeoutError,ValueError) as error:
            wait=isinstance(error,SourceRateLimit) or isinstance(error,AIError) and error.code=='rate_limited'
            code=error.code if isinstance(error,AIError) else 'source_rate_limited' if isinstance(error,SourceRateLimit) else 'research_timeout' if isinstance(error,TimeoutError) else 'research_validation_failed'
            delay=max(1,getattr(error,'retry_after',None) or 60)
            log.warning('error_code=%s limit_scope=%s detail=%s',code,getattr(error,'limit_scope',None),validation_detail(error))
            with suppress(GoalError):await thread(self.update,row,status='waiting' if wait else 'failed',error_code=code,limit_scope=getattr(error,'limit_scope',None),provider=getattr(error,'provider',None),next_attempt_at=now()+timedelta(seconds=delay),lease_until=now())
        except GoalError:
            with suppress(GoalError):await thread(self.update,row,status='failed',error_code='stale_input',lease_until=now())
            return
        except UnexpectedFailure as error:
            log.error('discovery_worker_failed exception_type=%s',type(error.__cause__).__name__)
            with suppress(GoalError):await thread(self.update,row,status='failed',error_code='research_unavailable',lease_until=now())

    async def research(self,row):
        """Round 1 researches; round 2 resumes the saved progress, skipping what failed; then the valid evidence is published."""
        state={'id':row['_id'],'run':row['run'],'lease':row['lease']}
        config={'configurable':{'thread_id':'discovery:'+row['_id']+':'+row['run']}}
        while True:
            try:return await contained(self.graph.ainvoke(state,config=config),EXPECTED_FAILURES)
            except Exception as error:
                if not recoverable(error):raise
                log.warning('discovery_round_failed round=%s exception_type=%s code=%s',row.get('research_round') or 1,
                    type(error.__cause__ if isinstance(error,UnexpectedFailure) else error).__name__,getattr(error,'code',None))
                if final_round(row):break
                row['research_round']=FINAL_ROUND
                await thread(self.update,row,research_round=FINAL_ROUND)
        await contained(self.salvage(state),EXPECTED_FAILURES)

    async def salvage(self,state):
        """Publish the goal from the evidence already validated, without further model calls."""
        row=await thread(self.research_row,state)
        await thread(self.update,row,research_fallback=True)
        await self.plan(state)
        await self.combine(state)
        await self.target(state)

    async def recover(self):
        while not self.stopping:
            try:
                if self.ai.settings.enabled and getattr(self.ai.settings,'provider',None)=='compatible':
                    await thread(resume_obsolete_model_waits,self.rows,'career_discovery')
                rows=await thread(lambda:list(self.rows.find({'kind':'career_discovery','status':{'$in':['researching','waiting']},'next_attempt_at':{'$lte':now()},'lease_until':{'$lte':now()}},{'_id':1}).limit(10)))
                for row in rows:self.launch(row['_id'])
                await self.stop_removed()
            except PyMongoError:log.warning('discovery_recovery_unavailable')
            await asyncio.sleep(2)

    async def stop_removed(self):
        """Cancel research whose discovery chat was deleted, so it makes no further model calls."""
        running=list(self.tasks)
        if not running:return
        live={row['_id'] for row in await thread(lambda:list(self.rows.find({'_id':{'$in':running}},{'_id':1})))}
        for identifier in running:
            task=self.tasks.get(identifier)
            if identifier not in live and task:task.cancel()

    async def close(self):
        self.stopping=True;self.sweeper.cancel()
        tasks=[self.sweeper,*self.tasks.values()]
        for task in tasks:task.cancel()
        await asyncio.gather(*tasks,return_exceptions=True)
