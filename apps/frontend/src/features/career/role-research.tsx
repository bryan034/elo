"use client";
import {Fragment,useState} from 'react';
import type {EmploymentType,IntelligenceFinding,OpportunityView,ResearchSource} from '@/lib/api/career';
import {CitationChips,CitationProvider,ConflictTag,PipTag,SourceList,Toggle} from './research-brief';
import {FindingText,findingCitations,findingQualifier,findingSources,type FindingSource} from './research-findings';
import {useActiveSection} from './interview-research';
import '@/styles/role-story.css';

type Categories=OpportunityView['categories'];
export const roleCategories=['internship_insights','career_progression','conversion_outcomes','company_intelligence'] as const;
type Category=typeof roleCategories[number];
export type GoalBasics={requirements:string[];duties:string[]};
type Topic={category:Category;field:string;title:string;internTitle?:string;internOnly?:boolean};
type Chapter={id:string;title:string;goal?:keyof GoalBasics;stats?:boolean;internColumns?:boolean;topics:Topic[]};
type Block={kind:'stat';topic:Topic;finding:IntelligenceFinding;figure:string}|{kind:'conflict'|'row';topic:Topic;findings:IntelligenceFinding[]};

const topic=(category:Category,field:string,title:string,internTitle?:string):Topic=>({category,field,title,internTitle});
const chapters:Chapter[]=[
 {id:'role-getting-in',title:'Getting in',goal:'requirements',topics:[]},
 {id:'role-day-to-day',title:'Your day-to-day',goal:'duties',topics:[topic('internship_insights','projects','Projects')]},
 {id:'role-people',title:'The people around you',topics:[
  topic('internship_insights','mentorship','Mentorship'),
  topic('company_intelligence','team_culture','Team culture'),
  topic('company_intelligence','management','Management'),
  topic('company_intelligence','company_culture','Company culture'),
 ]},
 {id:'role-pace',title:'The pace',topics:[
  topic('internship_insights','work_life_balance','Intern hours'),
  topic('company_intelligence','work_life_balance','Company hours'),
  topic('internship_insights','benefits','Benefits'),
 ]},
 {id:'role-pay',title:'What it pays',stats:true,internColumns:true,topics:[
  topic('internship_insights','compensation','Pay range','Intern pay'),
  {...topic('career_progression','conversion_salary','Full-time pay'),internOnly:true},
 ]},
 {id:'role-next',title:'What comes next',stats:true,topics:[
  topic('conversion_outcomes','conversion_rate','Conversion rate'),
  topic('conversion_outcomes','historical_cohort','Past cohorts'),
  topic('career_progression','full_time_role','Full-time route'),
  topic('career_progression','career_path','Career path'),
  topic('conversion_outcomes','offer_acceptance','Offer acceptance'),
 ]},
];
const VISIBLE_POINTS=3;
const figureOf=(value:string)=>{
 const figure=value.match(/\*\*([^*\n]+)\*\*/)?.[1]?.trim();
 return figure&&/\d/.test(figure)?figure:undefined;
};
const Title=({text}:{text:string})=>text.split(' ').map((word,index)=><Fragment key={index}>{index>0&&' '}{word.includes('-')?<span className="role-nowrap">{word}</span>:word}</Fragment>);

function topicFindings(categories:Categories,item:Topic){
 return categories[item.category]?.findings.filter(finding=>finding.field===item.field)||[];
}

function chapterBlocks(chapter:Chapter,categories:Categories,internship=false):Block[]{
 const stats:Block[]=[],rest:Block[]=[];
 for(const listed of chapter.topics){
  if(listed.internOnly&&!internship)continue;
  const item=internship&&listed.internTitle?{...listed,title:listed.internTitle}:listed;
  const findings=topicFindings(categories,item);
  const groups=new Map<string,IntelligenceFinding[]>();
  findings.forEach(finding=>{if(finding.conflict_group)groups.set(finding.conflict_group,[...groups.get(finding.conflict_group)||[],finding]);});
  const conflicted=[...groups.values()].filter(group=>group.length>1);
  const inConflict=new Set(conflicted.flat());
  const rows:IntelligenceFinding[]=[];
  for(const finding of findings.filter(finding=>!inConflict.has(finding))){
   const figure=chapter.stats?figureOf(finding.value):undefined;
   if(figure)stats.push({kind:'stat',topic:item,finding,figure});else rows.push(finding);
  }
  conflicted.forEach(group=>rest.push({kind:'conflict',topic:item,findings:group}));
  if(rows.length)rest.push({kind:'row',topic:item,findings:rows});
 }
 return [...stats,...rest];
}

const blockFindings=(block:Block)=>block.kind==='stat'?[block.finding]:block.findings;

export function roleSources(categories:Categories,available:ResearchSource[],employmentType?:EmploymentType):FindingSource[]{
 return findingSources(chapters.flatMap(chapter=>chapterBlocks(chapter,categories,employmentType==='internship').flatMap(blockFindings)),available);
}

function Finding({finding,numbers,inConflict=false}:{finding:IntelligenceFinding;numbers:Map<string,number>;inConflict?:boolean}){
 const qualifier=findingQualifier(finding);
 return <>
  <FindingText value={finding.value}/><CitationChips citations={findingCitations(finding,numbers)}/>
  {qualifier&&<span className="role-qual">{qualifier}</span>}
  {!inConflict&&finding.conflict_group&&<ConflictTag/>}
  {finding.found_via==='pip'&&<PipTag/>}
 </>;
}

function GoalPoints({goal,items}:{goal:keyof GoalBasics;items:string[]}){
 const [open,setOpen]=useState(false);
 const extra=items.length-VISIBLE_POINTS;
 const [one,many]=goal==='duties'?['duty','duties']:['requirement','requirements'];
 const List=goal==='duties'?'ol':'ul';
 return <>
  <List className={goal==='duties'?'role-duties':'role-points role-checks'} id={`role-${goal}`}>{(open?items:items.slice(0,VISIBLE_POINTS)).map((item,index)=><li key={`${index}-${item}`}>{goal==='duties'?<span><FindingText value={item}/></span>:<FindingText value={item}/>}</li>)}</List>
  {extra>0&&<Toggle expanded={open} controls={`role-${goal}`} onClick={()=>setOpen(value=>!value)}>{open?`Show fewer ${many}`:`Show ${extra} more ${extra===1?one:many}`}</Toggle>}
 </>;
}

function Blocks({blocks,numbers}:{blocks:Block[];numbers:Map<string,number>}){
 const stats=blocks.filter(block=>block.kind==='stat');
 const rest=blocks.filter(block=>block.kind!=='stat');
 const rows=(items:Block[])=><dl className="role-rows">{items.map(block=>block.kind==='row'&&<div key={block.topic.title} className="role-row">
  <dt>{block.topic.title}</dt>
  <dd><ul className="role-points">{block.findings.map(finding=><li key={finding.finding_id}><Finding finding={finding} numbers={numbers}/></li>)}</ul></dd>
 </div>)}</dl>;
 const runs:Block[][]=[];
 rest.forEach(block=>{const last=runs[runs.length-1];if(block.kind==='row'&&last?.[0].kind==='row')last.push(block);else runs.push([block]);});
 return <>
  {stats.length>0&&<div className="role-stats">{stats.map(block=>block.kind==='stat'&&<div key={block.finding.finding_id} className="role-stat">
   <span className="role-stat-label">{block.topic.title}</span>
   <span className="role-stat-value" aria-hidden="true">{block.figure}</span>
   <p><Finding finding={block.finding} numbers={numbers}/></p>
  </div>)}</div>}
  {runs.map(run=>run[0].kind==='conflict'?<div key={run[0].findings[0].finding_id} className="role-voices">
   <p className="role-voices-head">{run[0].topic.title}<ConflictTag/></p>
   <div className="role-voice-pair">{run[0].findings.map((finding,index)=><div key={finding.finding_id}>
    <span className="role-voice-label">{index===0?'One report':'Another report'}</span>
    <p><Finding finding={finding} numbers={numbers} inConflict/></p>
   </div>)}</div>
  </div>:<div key={run.map(block=>block.topic.title).join()}>{rows(run)}</div>)}
 </>;
}

function Columns({topics,blocks,numbers}:{topics:Topic[];blocks:Block[];numbers:Map<string,number>}){
 return <div className="role-columns">{topics.map(item=>{
  const title=item.internTitle||item.title;
  const own=blocks.filter(block=>block.topic.field===item.field);
  return <div key={item.field} className="role-column">
   {own.length>0?<Blocks blocks={own} numbers={numbers}/>:<div className="role-missing">
    <span className="role-stat-label">{title}</span>
    <p>No {title.toLowerCase()} found.</p>
   </div>}
  </div>;
 })}</div>;
}

export function RoleResearch({categories,sources,goal,employmentType='unknown'}:{categories:Categories;sources:FindingSource[];goal?:GoalBasics;employmentType?:EmploymentType}){
 const numbers=new Map(sources.map(source=>[source.source_id,source.index]));
 const content=chapters.map(chapter=>({...chapter,blocks:chapterBlocks(chapter,categories,employmentType==='internship'),basics:chapter.goal?goal?.[chapter.goal]||[]:[]}))
  .filter(chapter=>chapter.blocks.length>0||chapter.basics.length>0);
 const active=useActiveSection(content.map(chapter=>chapter.id));
 return <CitationProvider prefix="role" sources={sources}>
  {content.length>0&&<div className="role-layout">
   <div className="role-story">
    {content.map(chapter=><section key={chapter.id} id={chapter.id} className="role-chapter" aria-labelledby={`${chapter.id}-title`}>
     <h3 id={`${chapter.id}-title`}><Title text={chapter.title}/></h3>
     <div className="role-chapter-body">
      {chapter.goal&&chapter.basics.length>0&&<GoalPoints goal={chapter.goal} items={chapter.basics}/>}
      {chapter.internColumns&&employmentType==='internship'?<Columns topics={chapter.topics} blocks={chapter.blocks} numbers={numbers}/>:<Blocks blocks={chapter.blocks} numbers={numbers}/>}
     </div>
    </section>)}
   </div>
   <nav className="role-toc" aria-label="Sections">
    <p>Sections</p>
    <ol>{content.map(chapter=><li key={chapter.id}><a href={`#${chapter.id}`} className={active===chapter.id?'is-active':undefined} aria-current={active===chapter.id?'location':undefined}>{chapter.title}</a></li>)}</ol>
   </nav>
  </div>}
  {sources.length>0&&<section className="role-box" aria-labelledby="role-sources-title"><h3 id="role-sources-title">Sources</h3><SourceList sources={sources}/></section>}
 </CitationProvider>;
}
