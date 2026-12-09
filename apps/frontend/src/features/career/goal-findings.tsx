"use client";
import Link from 'next/link';
import {Fragment,useEffect,useState,type ReactNode} from 'react';
import type {IntelligenceCategory,IntelligenceFinding,OpportunityView,ResearchSource,SavedGoal} from '@/lib/api/career';
import {FindingText} from './research-findings';
import {sourceLink} from './source-links';

export const FINDINGS_CLOSING='Here’s what I found! If you have any questions, ask me anything! All details have been saved in the Career Goal page.';
const MAX_DUTIES=5,MAX_POINTS=3;
const SKILLS_PAGE='/career-goal',INTERVIEW_PAGE='/career-goal/interview',ROLE_PAGE='/career-goal/role';
const scopeTags:Record<string,string>={related_role:'Related role',related_location:'Related location',related_employment:'Related employment',general:'Not verified for this role'};
const STAGE_FIELDS=['recruitment_stages','round_format','round_gap','application_timeline'];
const SENTIMENT_FIELDS=['candidate_experience','difficulty'];
const HIDDEN_FIELDS=['work_life_balance'];

type Pick={finding:IntelligenceFinding;tag?:string};
type Row=Pick&{refs:number[]};
type Pay={label:string;finding?:IntelligenceFinding;estimate:boolean};
type PayRow=Pay&{refs:number[]};
type Citation={number:number;url:string;domain:string};
type Section={id:string;title:string;body:ReactNode;action?:{label:string;href:string};wide?:boolean};

const plain=(value:string)=>value.replace(/\*\*/g,'');
const keyTerm=(finding?:IntelligenceFinding)=>finding?.value.match(/\*\*([^*\n]{1,24})\*\*/)?.[1];

function findingsOf(research:OpportunityView,category:IntelligenceCategory,fields?:string[]){
 const result=research.categories[category];
 if(!result||result.status==='not_applicable')return [];
 return result.findings.filter(finding=>finding.value.trim()&&!HIDDEN_FIELDS.includes(finding.field)&&(!fields||fields.includes(finding.field)));
}

function pick<T extends {finding:IntelligenceFinding}>(rows:T[],limit=MAX_POINTS){
 const byField=new Map<string,T[]>();
 for(const row of rows)byField.set(row.finding.field,[...byField.get(row.finding.field)||[],row]);
 const queues=[...byField.values()],picked:T[]=[];
 while(picked.length<limit&&queues.some(queue=>queue.length))for(const queue of queues){const row=queue.shift();if(row&&picked.length<limit)picked.push(row);}
 return rows.filter(row=>picked.includes(row));
}

const certain=(finding:IntelligenceFinding)=>finding.scope==='exact'&&finding.confidence==='high';
const bestOf=(findings:IntelligenceFinding[])=>findings.find(certain)||findings[0];

function payFigures(goal:SavedGoal,research:OpportunityView):Pay[]{
 const internship=(research.employment_type||goal.employment_type)==='internship';
 const compensation=bestOf(findingsOf(research,'internship_insights',['compensation']));
 const fullTime=internship?bestOf(findingsOf(research,'career_progression',['conversion_salary'])):compensation;
 const figures:[string,IntelligenceFinding|undefined][]=internship?[['Intern pay',compensation],['Full-time pay',fullTime]]:[['Pay',fullTime]];
 return figures.some(([,finding])=>finding)?figures.map(([label,finding])=>({label,finding,estimate:!!finding&&!certain(finding)})):[];
}

export function stagesOf(findings:IntelligenceFinding[]){
 const rounds=new Map<number,{name:string;details:string[];finding:IntelligenceFinding}>();
 for(const finding of findings){
  if(finding.round_number==null||finding.field==='round_gap')continue;
  const round=rounds.get(finding.round_number);
  const name=finding.round_name||(finding.field==='recruitment_stages'?plain(finding.value):`Round ${finding.round_number}`);
  if(!round)rounds.set(finding.round_number,{name,details:finding.field==='recruitment_stages'&&!finding.round_name?[]:[finding.value],finding});
  else round.details.push(finding.value);
 }
 return [...rounds.entries()].sort(([a],[b])=>a-b).map(([number,round])=>({number,...round}));
}

function citations(sources:ResearchSource[]){
 const numbers=new Map<string,number>(),list:Citation[]=[];
 const cite=(finding:IntelligenceFinding)=>[...new Set(finding.source_ids.flatMap(id=>{
  const source=sources.find(item=>item.source_id===id),link=source&&sourceLink(source.url);
  if(!link)return [];
  let number=numbers.get(link.url);
  if(!number){number=list.length+1;numbers.set(link.url,number);list.push({number,...link});}
  return [number];
 }))];
 return {cite,list};
}

function Refs({refs}:{refs:number[]}){
 if(!refs.length)return null;
 return <sup className="findings-cite">{refs.map((number,index)=><Fragment key={number}>{index>0&&','}<a href={`#findings-source-${number}`} aria-label={`Source ${number}`}>{number}</a></Fragment>)}</sup>;
}

const tagOf=(finding:IntelligenceFinding,tag?:string)=>tag??scopeTags[finding.scope];

function Note({finding,tag,refs}:{finding:IntelligenceFinding;tag?:string;refs:number[]}){
 const label=tagOf(finding,tag);
 return <><span className="findings-text"><FindingText value={finding.value}/></span><Refs refs={refs}/>{label&&<span className="findings-tag">{label}</span>}</>;
}

function Rows({rows}:{rows:Row[]}){
 return <ul className="findings-rows">{rows.map(({finding,tag,refs})=><li key={finding.finding_id}><p><Note finding={finding} tag={tag} refs={refs}/></p></li>)}</ul>;
}

function Duties({duties}:{duties:string[]}){
 return <ol className="findings-duties">{duties.map((duty,index)=><li key={index}><span className="findings-index" aria-hidden="true">{index+1}</span><p>{duty}</p></li>)}</ol>;
}

function PayRows({pay}:{pay:PayRow[]}){
 return <ul className="findings-rows">{pay.map(({label,finding,estimate,refs})=><li key={label}>
  <span className="findings-label">{estimate?`${label} (estimate)`:label}</span>
  {finding?<p><Note finding={finding} refs={refs}/></p>:<p>No {label.toLowerCase()} found.</p>}
 </li>)}</ul>;
}

type Stage=ReturnType<typeof stagesOf>[number]&{refs:number[]};

function Stages({stages,others}:{stages:Stage[];others:Row[]}){
 return <>
  <ol className="findings-stages" aria-label="Interview stages">{stages.map(stage=>{const label=tagOf(stage.finding);return <li key={stage.number}>
   <span className="findings-index" aria-hidden="true">{stage.number}</span>
   <div><strong className="findings-stage-name">{stage.name}</strong>{stage.details.map((detail,index)=><p key={index}><FindingText value={detail}/></p>)}
    <span className="findings-meta"><Refs refs={stage.refs}/>{label&&<span className="findings-tag">{label}</span>}</span></div>
  </li>;})}</ol>
  {others.length>0&&<Rows rows={others}/>}
 </>;
}

export function findingSections(goal:SavedGoal,research:OpportunityView){
 const {cite,list}=citations(research.sources||[]);
 const withRefs=(rows:Pick[]):Row[]=>rows.map(row=>({...row,refs:cite(row.finding)}));
 const points=(findings:IntelligenceFinding[])=>withRefs(pick(findings.map(finding=>({finding}))));
 const duties=(goal.responsibilities||[]).filter(duty=>duty.trim()).slice(0,MAX_DUTIES);
 const interview=findingsOf(research,'interview_intelligence',STAGE_FIELDS);
 const internship=findingsOf(research,'internship_insights');
 const culture=[...findingsOf(research,'company_intelligence'),...internship.filter(finding=>finding.field!=='compensation'&&finding.field!=='benefits')];
 const progression=findingsOf(research,'career_progression').filter(finding=>finding.field!=='conversion_salary');
 const conversion=findingsOf(research,'conversion_outcomes');
 const pay=payFigures(goal,research);
 const sentiment=findingsOf(research,'interview_intelligence',SENTIMENT_FIELDS);
 const interviewBody=()=>{
  const stages=stagesOf(interview).map(stage=>({...stage,refs:cite(stage.finding)}));
  if(!stages.length)return <Rows rows={points(interview)}/>;
  return <Stages stages={stages} others={points(interview.filter(finding=>finding.round_number==null||finding.field==='round_gap'))}/>;
 };
 const conversionRows=()=>{
  const exact=conversion.filter(finding=>finding.scope==='exact');
  return withRefs(pick(exact.length?exact.map(finding=>({finding,tag:''})):conversion.map(finding=>({finding,tag:'Company-wide'}))));
 };
 const sections:(Section|false)[]=[
  duties.length>0&&{id:'duties',title:'What you’ll do',body:<Duties duties={duties}/>,wide:true},
  interview.length>0&&{id:'interview',title:'Interview process',body:interviewBody(),action:{label:'Interview preparation',href:INTERVIEW_PAGE},wide:true},
  culture.length>0&&{id:'culture',title:'Company culture',body:<Rows rows={points(culture)}/>,action:{label:'About the role',href:ROLE_PAGE}},
  progression.length>0&&{id:'progression',title:'Career progression',body:<Rows rows={points(progression)}/>,action:{label:'About the role',href:ROLE_PAGE}},
  conversion.length>0&&{id:'conversion',title:'Intake & conversion',body:<Rows rows={conversionRows()}/>,action:{label:'About the role',href:ROLE_PAGE}},
  pay.length>0&&{id:'pay',title:'Pay',body:<PayRows pay={pay.map(figure=>({...figure,refs:figure.finding?cite(figure.finding):[]}))}/>,action:{label:'About the role',href:ROLE_PAGE}},
  sentiment.length>0&&{id:'sentiment',title:'General sentiment',body:<Rows rows={points(sentiment)}/>,action:{label:'Interview preparation',href:INTERVIEW_PAGE}},
 ];
 return {sections:sections.filter((section):section is Section=>!!section),citations:list};
}

export function hasResearchFindings(research:OpportunityView){
 if(research.status==='failed')return false;
 return (['internship_insights','career_progression','conversion_outcomes','company_intelligence'] as IntelligenceCategory[]).some(name=>findingsOf(research,name).length>0)
  ||findingsOf(research,'interview_intelligence',[...STAGE_FIELDS,...SENTIMENT_FIELDS]).length>0;
}

function layout(sections:Section[]){
 const rows:Section[][]=[];let pending:Section[]=[];
 const flush=()=>{if(pending.length){rows.push(pending);pending=[];}};
 for(const section of sections){
  if(section.wide){flush();rows.push([section]);continue;}
  pending.push(section);if(pending.length===2)flush();
 }
 flush();
 return rows;
}

const OPEN_BY_DEFAULT=['duties','interview'];

export function GoalFindings({goal,research,onReady}:{goal:SavedGoal;research:OpportunityView;onReady?:()=>void}){
 const {sections,citations:sources}=findingSections(goal,research);
 const [open,setOpen]=useState(()=>new Set(OPEN_BY_DEFAULT));
 useEffect(()=>{onReady?.();},[onReady]);
 const tiles=[
  ...payFigures(goal,research).map(({label,finding,estimate}):[string,string|undefined,boolean]=>[`${label} / month`,keyTerm(finding),estimate]),
  ['Interview stages',stagesOf(findingsOf(research,'interview_intelligence',STAGE_FIELDS)).length||undefined,false],
 ].filter(([,value])=>value) as [string,string|number,boolean][];
 function toggle(row:Section[]){
  setOpen(current=>{const next=new Set(current),expand=!row.every(section=>current.has(section.id));
   for(const section of row){if(expand)next.add(section.id);else next.delete(section.id);}return next;});
 }
 const where=[goal.company,goal.field,goal.location].filter(Boolean).join(' · ');
 return <div className="goal-findings">
  <header className="findings-header"><h2>{goal.role}</h2>{where&&<p>{where}</p>}</header>
  {goal.requirements_need_review&&<p className="findings-review" role="note">The role context changed. Review this goal’s saved requirements on the <Link href={SKILLS_PAGE}>Career Goal</Link> page.</p>}
  {tiles.length>0&&<dl className="findings-tiles">{tiles.map(([label,value,estimate])=><div key={label}><dt>{label}</dt><dd>{value}{estimate&&<span className="findings-estimate">Estimate</span>}</dd></div>)}</dl>}
  {layout(sections).map(row=><div key={row.map(section=>section.id).join('-')} className={`findings-row${row.length===1?' single':''}`}>
   {row.map(section=>{const expanded=open.has(section.id);return <section key={section.id} className="findings-card" aria-labelledby={`findings-${section.id}`}>
    <h3><button type="button" id={`findings-${section.id}`} aria-expanded={expanded} aria-controls={`findings-${section.id}-body`} onClick={()=>toggle(row)}>
     <span>{section.title}</span><span className="findings-chevron" aria-hidden="true"/>
    </button></h3>
    <div id={`findings-${section.id}-body`} className="findings-body" hidden={!expanded}>
     {section.body}
     {section.action&&<Link className="findings-action" href={section.action.href}>{section.action.label} →</Link>}
    </div>
   </section>;})}
  </div>)}
  {sources.length>0&&<details className="findings-sources" open>
   <summary>Sources</summary>
   <ol>{sources.map(source=><li key={source.number} id={`findings-source-${source.number}`}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.domain}</a></li>)}</ol>
  </details>}
 </div>;
}

export function FindingsClosing(){
 return <div className="findings-closing"><p>{FINDINGS_CLOSING}</p><Link className="btn ghost sm" href="/career-goal">Open Career Goal →</Link></div>;
}
