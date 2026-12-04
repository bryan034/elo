"use client";
import {useEffect,useRef,useState,type MouseEvent} from 'react';
import type {GapField,IntelligenceFinding,IntelligenceResult,InterviewStory,InterviewSuggestion,InterviewSuggestions,ResearchSource,StoryBeats,StoryRound} from '@/lib/api/career';
import {CitationChips,CitationProvider,SourceList} from './research-brief';
import {FindingCard,FindingText,findingCitations,findingSources,type FindingSource} from './research-findings';
import {StoryVine} from './story-vine';
import '@/styles/interview-story.css';

const beatFields={happens:['round_format','recruitment_stages','difficulty','application_timeline'],asks:['interview_questions'],prepare:['preparation_topics']};
const empty:StoryBeats={happens:[],asks:[],prepare:[]};
const headlineFields:GapField[]=['recruitment_stages','application_timeline','difficulty'];
const basisLabels={jd_skill:'JD skill',jd_duty:'JD duty',similar_interview:'Similar interview'};
const timeUnit=/\b(?:minutes?|mins?|hours?|hrs?|days?|weeks?|months?)\b/i;
const timeSpan=/\d+(?:\s*[–-]\s*\d+)?\s*(?:minutes?|mins?|hours?|hrs?|business days?|days?|weeks?|months?)\b/i;
const reducedMotion=()=>typeof window!=='undefined'&&!!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function fallbackStory(findings:IntelligenceFinding[]):InterviewStory{
 const ids=(fields:string[])=>findings.filter(finding=>fields.includes(finding.field)).map(finding=>finding.finding_id);
 return {rounds:[],general:{happens:ids(beatFields.happens),asks:ids(beatFields.asks),prepare:ids(beatFields.prepare)},experience:ids(['candidate_experience'])};
}

type Section={id:string;number:number;title:string;kind:'round'|'process'|'experience'|'sources';beats?:StoryBeats;round?:StoryRound;summary?:string|null;tags?:string[]};
type Timing={key:string;value:string;citations:number[]};

function timeOf(value:string){
 const bold=value.match(/\*\*([^*\n]+)\*\*/)?.[1]?.trim();
 if(bold&&(/\d/.test(bold)||timeUnit.test(bold)))return bold;
 const plain=value.replace(/\*/g,'').trim();
 return plain.match(timeSpan)?.[0]??plain;
}

function storySections(story:InterviewStory,hasSources:boolean,hasPredictions:boolean):Section[]{
 const general=story.general||empty;
 const beats:Omit<Section,'number'>[]=story.rounds.length
  ?story.rounds.map(round=>({id:`interview-round-${round.number}`,title:round.title,kind:'round',beats:round,round,summary:round.summary,tags:round.tags||[]}))
  :hasPredictions||[general.happens,general.asks,general.prepare].some(ids=>ids.length)?[{id:'interview-process',title:'Interview process',kind:'process',beats:general}]:[];
 const after:Omit<Section,'number'>[]=[
  ...(story.experience.length?[{id:'interview-experience',title:'How it felt',kind:'experience' as const}]:[]),
  ...(hasSources?[{id:'interview-sources',title:'Sources',kind:'sources' as const}]:[]),
 ];
 return [...beats,...after].map((section,index)=>({...section,number:index+1}));
}

function storyFindings(result:IntelligenceResult|undefined,story:InterviewStory|undefined){
 const findings=result?.findings||[];
 const resolved=story||fallbackStory(findings);
 const byId=new Map(findings.map(finding=>[finding.finding_id,finding]));
 const pick=(ids:string[])=>ids.flatMap(id=>byId.has(id)?[byId.get(id)!]:[]);
 const shown:(StoryBeats&{wait?:string[]})[]=resolved.rounds.length?resolved.rounds:[resolved.general||empty];
 return {resolved,pick,ordered:[...pick(resolved.overview_ids||[]),...shown.flatMap(beats=>pick([...beats.happens,...beats.asks,...beats.prepare,...beats.wait||[]])),...pick(resolved.experience)]};
}

export function interviewSources(result:IntelligenceResult|undefined,available:ResearchSource[],story?:InterviewStory):FindingSource[]{
 return findingSources(storyFindings(result,story).ordered,available);
}

export function useActiveSection(ids:string[]){
 const [active,setActive]=useState<string|null>(ids[0]??null);
 const key=ids.join(' ');
 useEffect(()=>{
  if(typeof IntersectionObserver==='undefined')return;
  const elements=key.split(' ').flatMap(id=>{const element=document.getElementById(id);return element?[element]:[];});
  const observer=new IntersectionObserver(entries=>{
   const visible=entries.filter(entry=>entry.isIntersecting);
   if(visible.length)setActive(visible[visible.length-1].target.id);
  },{rootMargin:'-30% 0px -69% 0px'});
  elements.forEach(element=>observer.observe(element));
  return ()=>observer.disconnect();
 },[key]);
 return active;
}

function TimingText({timing}:{timing:Timing}){
 return <>{timing.value}<CitationChips citations={timing.citations}/></>;
}

function Prediction({item,numbers,className}:{item:InterviewSuggestion;numbers:Map<string,number>;className:string}){
 const citations=item.basis==='similar_interview'?item.source_ids.flatMap(id=>numbers.has(id)?[numbers.get(id)!]:[]):[];
 const basis=item.basis&&basisLabels[item.basis];
 return <li className={`${className} is-predicted`}>
  <p><FindingText value={item.value}/></p>
  {item.prep&&<p className="story-predict-line"><span>Prepare:</span> <FindingText value={item.prep}/></p>}
  {basis&&<p className="story-predict-line"><span>Why:</span> {item.ref_label?`${basis} · ${item.ref_label}`:basis}<CitationChips citations={citations}/></p>}
 </li>;
}

function Beat({title,findings,numbers,emptyText,variant='point',predictions=[],predictionsTitle}:{title:string;findings:IntelligenceFinding[];numbers:Map<string,number>;emptyText:string;variant?:'point'|'ask';predictions?:InterviewSuggestion[];predictionsTitle?:string}){
 const list=variant==='ask'?'story-asks':'story-points',item=variant==='ask'?'story-ask':'story-point';
 return <div className="story-beat">
  <h4>{title}</h4>
  <div className="story-beat-body">
   {findings.length>0&&<ul className={list}>{findings.map(finding=>
    <FindingCard key={finding.finding_id} finding={finding} numbers={numbers} showRound={false} className={item}/>)}</ul>}
   {predictions.length>0&&<>
    {predictionsTitle&&<h5 className="story-predict-title">{predictionsTitle}</h5>}
    <ul className={list}>{predictions.map((prediction,index)=><Prediction key={`${index}-${prediction.value}`} item={prediction} numbers={numbers} className={item}/>)}</ul>
   </>}
   {!findings.length&&!predictions.length&&<p className="story-empty">{emptyText}</p>}
  </div>
 </div>;
}

export function InterviewResearch({result,sources,story,suggestions}:{result:IntelligenceResult;sources:FindingSource[];story?:InterviewStory;suggestions?:InterviewSuggestions|null}){
 const numbers=new Map(sources.map(source=>[source.source_id,source.index]));
 const {resolved,pick}=storyFindings(result,story);
 const items=suggestions?.items||[];
 const predicted=(field:GapField,round:number|null)=>items.filter(item=>item.field===field&&item.round_number===round);
 const hasRounds=resolved.rounds.length>0;
 const sectionPredictions=(section:Section,field:GapField)=>section.round?predicted(field,section.round.number):hasRounds?[]:items.filter(item=>item.field===field);
 const sections=storySections(resolved,sources.length>0,!hasRounds&&items.some(item=>item.field==='interview_questions'||item.field==='preparation_topics'));
 const rounds=sections.filter(section=>section.kind==='round');
 const active=useActiveSection(sections.map(section=>section.id));
 const [selected,setSelected]=useState<string|null>(null);
 const path=useRef<HTMLDivElement>(null);
 const running=['pending','running'].includes(result.status);
 const waiting=(text:string)=>running?'Research is still in progress.':text;
 const overviewCitations=[...new Set(pick(resolved.overview_ids||[]).flatMap(finding=>findingCitations(finding,numbers)))].sort((x,y)=>x-y);
 const headline=items.filter(item=>item.round_number===null&&headlineFields.includes(item.field));
 const predictedTime=(item:InterviewSuggestion):Timing=>({key:`${item.field}-${item.value}`,value:timeOf(item.value),citations:[]});
 const durationOf=(round:StoryRound):Timing[]=>{
  const reported=round.duration||round.tags?.find(tag=>timeSpan.test(tag));
  return reported?[{key:'duration',value:reported,citations:[]}]:predicted('round_duration',round.number).slice(0,1).map(predictedTime);
 };
 const waitOf=(round:StoryRound):Timing[]=>{
  const found=pick(round.wait||[]);
  return found.length?found.slice(0,1).map(finding=>({key:finding.finding_id,value:timeOf(finding.value),citations:findingCitations(finding,numbers)}))
   :predicted('round_gap',round.number).slice(0,1).map(predictedTime);
 };
 function goTo(event:MouseEvent<HTMLAnchorElement>,id:string){
  const target=document.getElementById(id);
  setSelected(id);
  if(!target)return;
  event.preventDefault();
  target.scrollIntoView({behavior:reducedMotion()?'auto':'smooth',block:'start'});
 }
 return <CitationProvider prefix="interview" sources={sources}>
  <div className="story-expect">
   <h3>What to expect</h3>
   <p><strong>{rounds.length?`${rounds.length} reported interview round${rounds.length===1?'':'s'}`:running?'Researching interview rounds…':'Number of interview rounds not reported'}</strong>
    {resolved.overview&&<> · {resolved.overview}<CitationChips citations={overviewCitations}/></>}</p>
   {headline.length>0&&<ul className="story-expect-predicted">{headline.map((item,index)=><li key={`${index}-${item.value}`}><FindingText value={item.value}/></li>)}</ul>}
  </div>
  {rounds.length>0&&<nav aria-label="Interview rounds"><ol className="story-rounds">{rounds.map((section,index)=>{
   const round=section.round!;
   const lead=pick(round.happens)[0];
   const duration=durationOf(round);
   const wait=index<rounds.length-1?waitOf(round):[];
   const isSelected=selected===section.id;
   const modes=(section.tags||[]).filter(tag=>!timeSpan.test(tag));
   return <li key={section.id}>
    <a href={`#${section.id}`} className={isSelected?'is-selected':undefined} aria-current={isSelected?'true':undefined} onClick={event=>goTo(event,section.id)}>
     <span className="story-round-number" aria-hidden="true">{section.number}</span>
     <strong className="story-round-title">{section.title}</strong>
     <span className="story-round-summary">{section.summary||(lead?<FindingText value={lead.value}/>:waiting('No description reported.'))}</span>
     {(modes.length>0||duration.length>0||wait.length>0)&&<span className="story-round-tags">
      {modes.map(tag=><span key={tag}>{tag}</span>)}
      {duration.map(timing=><span key={timing.key} className="is-timing"><span className="story-flag-label">Duration</span> {timing.value}</span>)}
      {wait.map(timing=><span key={timing.key} className="is-timing"><span className="story-flag-label">Next round</span> {timing.value}</span>)}
     </span>}
    </a>
   </li>;
  })}</ol></nav>}
  {sections.length>0&&<div className="story-layout">
   <div className="story-path" ref={path}>
    <StoryVine container={path}/>
    {sections.map(section=>{
     const duration=section.round?durationOf(section.round):[];
     const wait=section.round&&section.round!==rounds[rounds.length-1]?.round?waitOf(section.round):[];
     return <section key={section.id} id={section.id} className={`story-section${active===section.id?' is-active':''}`} aria-label={`${section.number}. ${section.title}`}>
      <span className="story-node" aria-hidden="true">{section.number}</span>
      <h3>{section.title}</h3>
      {(duration.length>0||wait.length>0)&&<dl className="story-timing">
       {duration.length>0&&<div><dt>Duration</dt>{duration.map(timing=><dd key={timing.key}><TimingText timing={timing}/></dd>)}</div>}
       {wait.length>0&&<div><dt>Next round</dt>{wait.map(timing=><dd key={timing.key}><TimingText timing={timing}/></dd>)}</div>}
      </dl>}
      {section.beats&&<div className="story-beats">
       <Beat title="What happens" findings={pick(section.beats.happens)} numbers={numbers} emptyText={waiting('Not reported for this round.')}/>
       <Beat title="What they ask" findings={pick(section.beats.asks)} numbers={numbers} emptyText={waiting('No questions reported for this round.')} variant="ask"
        predictions={sectionPredictions(section,'interview_questions')} predictionsTitle="Likely questions"/>
       <Beat title="How to prepare" findings={pick(section.beats.prepare)} numbers={numbers} emptyText={waiting('Nothing specific reported for this round.')}
        predictions={sectionPredictions(section,'preparation_topics')}/>
      </div>}
      {section.kind==='experience'&&<ul className="story-asks">{pick(resolved.experience).map(finding=>
       <FindingCard key={finding.finding_id} finding={finding} numbers={numbers} showRound={false} className="story-ask"/>)}</ul>}
      {section.kind==='sources'&&<SourceList sources={sources}/>}
     </section>;
    })}
   </div>
   <nav className="story-toc" aria-label="Sections">
    <p>Sections</p>
    <ol>{sections.map(section=><li key={section.id}><a href={`#${section.id}`} className={active===section.id?'is-active':undefined} aria-current={active===section.id?'location':undefined}>
     <span aria-hidden="true">{section.number}</span>{section.title}</a></li>)}</ol>
   </nav>
  </div>}
 </CitationProvider>;
}
