"use client";
import {useEffect,useRef,useState} from 'react';
import type {IntelligenceFinding,IntelligenceResult,InterviewStory,ResearchSource,StoryBeats} from '@/lib/api/career';
import {CitationChips,CitationProvider,SourceList} from './research-brief';
import {FindingCard,FindingText,findingCitations,findingSources,type FindingSource} from './research-findings';
import {StoryVine} from './story-vine';
import '@/styles/interview-story.css';

const topics=[
 ['recruitment_stages','Interview process'],
 ['application_timeline','Application timeline'],
 ['difficulty','Difficulty'],
 ['round_format','Interview format'],
 ['interview_questions','Questions reported'],
 ['preparation_topics','How to prepare'],
 ['candidate_experience','What candidates reported'],
] as const;
const beatFields={happens:['round_format','recruitment_stages','difficulty','application_timeline'],asks:['interview_questions'],prepare:['preparation_topics']};
const empty:StoryBeats={happens:[],asks:[],prepare:[]};

function fallbackStory(findings:IntelligenceFinding[]):InterviewStory{
 const ids=(fields:string[])=>findings.filter(finding=>fields.includes(finding.field)).map(finding=>finding.finding_id);
 return {rounds:[],general:{happens:ids(beatFields.happens),asks:ids(beatFields.asks),prepare:ids(beatFields.prepare)},experience:ids(['candidate_experience'])};
}

type Section={id:string;number:number;title:string;kind:'round'|'process'|'experience'|'sources';beats?:StoryBeats;summary?:string|null;tags?:string[]};

function storySections(story:InterviewStory,hasSources:boolean):Section[]{
 const general=story.general||empty;
 const beats:Omit<Section,'number'>[]=story.rounds.length
  ?story.rounds.map(round=>({id:`interview-round-${round.number}`,title:round.title,kind:'round',beats:round,summary:round.summary,tags:round.tags||[]}))
  :[general.happens,general.asks,general.prepare].some(ids=>ids.length)?[{id:'interview-process',title:'Interview process',kind:'process',beats:general}]:[];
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
 const shown=resolved.rounds.length?resolved.rounds:[resolved.general||empty];
 return {resolved,pick,ordered:[...pick(resolved.overview_ids||[]),...shown.flatMap(beats=>pick([...beats.happens,...beats.asks,...beats.prepare])),...pick(resolved.experience)]};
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

function Beat({title,findings,numbers,emptyText,variant='point'}:{title:string;findings:IntelligenceFinding[];numbers:Map<string,number>;emptyText:string;variant?:'point'|'ask'}){
 return <div className="story-beat">
  <h4>{title}</h4>
  {findings.length?<ul className={variant==='ask'?'story-asks':'story-points'}>{findings.map(finding=>
   <FindingCard key={finding.finding_id} finding={finding} numbers={numbers} showRound={false} className={variant==='ask'?'story-ask':'story-point'}/>)}</ul>
   :<p className="story-empty">{emptyText}</p>}
 </div>;
}

export function InterviewResearch({result,sources,story}:{result:IntelligenceResult;sources:FindingSource[];story?:InterviewStory}){
 const numbers=new Map(sources.map(source=>[source.source_id,source.index]));
 const {resolved,pick}=storyFindings(result,story);
 const sections=storySections(resolved,sources.length>0);
 const rounds=sections.filter(section=>section.kind==='round');
 const active=useActiveSection(sections.map(section=>section.id));
 const path=useRef<HTMLDivElement>(null);
 const running=['pending','running'].includes(result.status);
 const missing=topics.filter(([field])=>!result.findings.some(finding=>finding.field===field)).map(([,title])=>title);
 const waiting=(text:string)=>running?'Research is still in progress.':text;
 const overviewCitations=[...new Set(pick(resolved.overview_ids||[]).flatMap(finding=>findingCitations(finding,numbers)))].sort((x,y)=>x-y);
 return <CitationProvider prefix="interview" sources={sources}>
  <div className="story-expect">
   <h3>What to expect</h3>
   <p><strong>{rounds.length?`${rounds.length} reported interview round${rounds.length===1?'':'s'}`:running?'Researching interview rounds…':'Number of interview rounds not reported'}</strong>
    {resolved.overview&&<> · {resolved.overview}<CitationChips citations={overviewCitations}/></>}</p>
  </div>
  {rounds.length>0&&<nav aria-label="Interview rounds"><ol className="story-rounds">{rounds.map(round=>{
   const lead=round.beats&&pick(round.beats.happens)[0];
   return <li key={round.id}><a href={`#${round.id}`} className={active===round.id?'is-active':undefined} aria-current={active===round.id?'location':undefined}>
    <span className="story-round-number" aria-hidden="true">{round.number}</span>
    <strong className="story-round-title">{round.title}</strong>
    {round.tags&&round.tags.length>0&&<span className="story-round-tags">{round.tags.map(tag=><span key={tag}>{tag}</span>)}</span>}
    <span className="story-round-summary">{round.summary||(lead?<FindingText value={lead.value}/>:waiting('No description reported.'))}</span>
   </a></li>;
  })}</ol></nav>}
  {sections.length>0&&<div className="story-layout">
   <div className="story-path" ref={path}>
    <StoryVine container={path}/>
    {sections.map(section=><section key={section.id} id={section.id} className={`story-section${active===section.id?' is-active':''}`} aria-label={`${section.number}. ${section.title}`}>
     <span className="story-node" aria-hidden="true">{section.number}</span>
     <h3>{section.title}</h3>
     {section.beats&&<div className="story-beats">
      <Beat title="What happens" findings={pick(section.beats.happens)} numbers={numbers} emptyText={waiting('Not reported for this round.')}/>
      <Beat title="What they ask" findings={pick(section.beats.asks)} numbers={numbers} emptyText={waiting('No questions reported for this round.')} variant="ask"/>
      <Beat title="How to prepare" findings={pick(section.beats.prepare)} numbers={numbers} emptyText={waiting('Nothing specific reported for this round.')}/>
     </div>}
     {section.kind==='experience'&&<ul className="story-asks">{pick(resolved.experience).map(finding=>
      <FindingCard key={finding.finding_id} finding={finding} numbers={numbers} showRound={false} className="story-ask"/>)}</ul>}
     {section.kind==='sources'&&<SourceList sources={sources}/>}
    </section>)}
   </div>
   <nav className="story-toc" aria-label="Sections">
    <p>Sections</p>
    <ol>{sections.map(section=><li key={section.id}><a href={`#${section.id}`} className={active===section.id?'is-active':undefined} aria-current={active===section.id?'location':undefined}>
     <span aria-hidden="true">{section.number}</span>{section.title}</a></li>)}</ol>
   </nav>
  </div>}
  {!running&&missing.length>0&&<div className="story-gaps"><p>Not found yet</p><ul className="brief-gaps">{missing.map(title=><li key={title}>{title}</li>)}</ul></div>}
 </CitationProvider>;
}
