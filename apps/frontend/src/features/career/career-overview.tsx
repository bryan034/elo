"use client";
import { researchPending } from './research-pending';
import { CareerResearchNotice } from './career-research-notice';
import { PipLauncher } from '@/components/ui/pip-chat';

import {useEffect,useId,useMemo,useRef,useState} from 'react';
import Link from 'next/link';
import {useRouter,useSearchParams} from 'next/navigation';
import {useProfile} from '@/features/profile/profile-provider';
import {careerApi,deleteCareerGoal,refreshWorkspace,type CareerWorkspace,type ReviewSkill} from '@/lib/api/career';
import {useCareerSession} from './career-session';
import {CareerGoal} from './career-goal';
import {pendingExtraction} from './pending-extraction';
import {GoalChooser,JD_ROUTE} from './goal-chooser';
import {useGoalLimited} from './goal-limit';
import {openPremium} from '@/lib/api/premium';
import {OpportunityIntelligence} from './opportunity-intelligence';
import {sourceLink} from './source-links';
import {OTHER_SKILLS,groupSkills,type SkillGroupMap} from '@/lib/skill-groups';
import '@/styles/goal.css';
import '@/styles/workspace-pages.css';
import { announceInputsChanged, goalEvaluationPending, useComparison, withSavedEvaluation } from '@/features/assessment/comparison';
import {RoadmapReadyBanner} from '@/features/assessment/roadmap-ready-banner';
import {EvaluationReadyBanner} from '@/features/assessment/ready-banner';
import {NotRatedHint} from '@/features/assessment/not-rated-hint';
import { EvaluationHandoff, EvaluationLeftOutNotice, evaluationHandoffFailed } from '@/features/assessment/evaluation-progress';
import { LEVEL_COLORS, LEVEL_LABELS, formatLevel, levelStatus, rolledLevel, namesSkill, ratingExplanation, skillLevelOf, type LevelStatus } from '@/features/assessment/levels';
import { NextStepNote } from '@/features/assessment/next-step';
import { TalkItThrough, type TalkSkill } from '@/features/assessment/talk-it-through';
import type { NextStep, Requirement, SkillLevel } from '@/lib/api/assessment';
import { goalRatingKey, goalSubSkills, linkedProfileSkills, skillParts, subSkillRatingKey, type ProfileSkillRef } from '@/features/assessment/goal-breakdown';
import { PageFlow } from '@/components/ui/page-flow';
import { loadRoadmap, loadSkills, useSection, type ProfileLevel } from '@/lib/api/workspace-summary';
import { CareerSetupProgress } from './career-setup-progress';
import { hasFailedTask } from '@/components/ui/processing-card';
import { formatDayMonthYear } from '@/lib/format';
import { PageSkeleton } from '@/components/ui/workspace-ui';
import { usePhoneLayout } from '@/components/ui/use-phone-layout';
import { useConfirm } from '@/components/ui/confirm-dialog';

export type GoalView='skills'|'interview'|'role';
export function CareerGoalHome({view='skills'}:{view?:GoalView}={}){
 const {token,account}=useProfile(),params=useSearchParams(),router=useRouter();
 const [workspace,setWorkspace]=useState<CareerWorkspace>(),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 const [extracting]=useState(()=>typeof window!=='undefined'&&Boolean(pendingExtraction(account?.id||'')));
 const replacingGoal=params.get('new')==='1';
 const redirect=params.has('job_url')?`${JD_ROUTE}?${params}`:params.get('explore')==='1'?'/career-goal/chat':null;
 const creating=replacingGoal||extracting||Boolean(redirect);
 useEffect(()=>{if(redirect&&!extracting)router.replace(redirect);},[redirect,extracting,router]);
 useEffect(()=>{
  if(creating)return;
  const refresh=()=>{if(document.visibilityState==='visible')setAttempt(value=>value+1);};
  window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
  return()=>{window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
 },[creating]);
 useEffect(()=>{
  if(!token||creating)return;
  const abort=new AbortController();let timer:ReturnType<typeof setTimeout>;
  let previous:CareerWorkspace|undefined;
  async function load(){
   if(document.visibilityState==='hidden'){timer=setTimeout(()=>void load(),5000);return;}
   try{
   const value=previous?await refreshWorkspace(previous,token!,abort.signal):await careerApi<CareerWorkspace>('/workspace',token!,{signal:abort.signal});
   if(abort.signal.aborted)return;previous=value;setWorkspace(value);setError('');
   timer=setTimeout(()=>void load(),researchPending(value)?2000:5000);
  }catch{if(!abort.signal.aborted)setError('We couldn’t load your career goal. Try again.');}}
  void load();return()=>{abort.abort();clearTimeout(timer);};
 },[token,creating,attempt]);
 if(extracting)return <CareerGoal replacing={replacingGoal}/>;
 if(redirect)return <PageSkeleton label="Opening your career goal…"/>;
 if(replacingGoal)return <GoalChooser replacing/>;
 if(!workspace)return <section className="page on ws-page"><h1>Career Goal</h1>{error?<><p role="alert">{error}</p><button className="btn pri" onClick={()=>setAttempt(v=>v+1)}>Retry loading goal</button></>:<PageSkeleton label="Opening your career goal…"/>}</section>;
 if(!workspace.current?.goal)return <GoalChooser/>;
 return <CareerGoalOverview view={view} workspace={workspace} loadError={error} onDeleted={()=>{setWorkspace(undefined);setAttempt(v=>v+1);}} onReload={()=>setAttempt(v=>v+1)}/>;
}
function originLabel(item:{correction?:string;origin?:string}){
 return item.correction==='user'||item.origin==='user_declaration'?'Your refinement':item.origin==='generated_guidance'?'AI planning suggestion':item.origin==='market_research'?'From sampled job listings':'From the job description';
}
const priorityRank:Record<ReviewSkill['priority'],number>={required:0,preferred:0,unspecified:1,conflicting:2,suggested:3};
function RequirementSources({urls=[]}:{urls?:string[]}){
 const links=urls.map(sourceLink).filter(link=>link!==null);
 return links.length?<p>{links.map((link,i)=><a key={i} href={link.url} target="_blank" rel="noopener noreferrer">{link.domain} ↗ </a>)}</p>:null;
}
const sentence=(value:string)=>value.charAt(0).toUpperCase()+value.slice(1);

type Importance='essential'|'nice'|'unclear';
const importanceLabels:Record<Importance,string>={essential:'Essential',nice:'Nice to have',unclear:'Conflicting requirements'};
export const skillImportance=(skill:ReviewSkill):Importance=>skill.priority==='required'||skill.priority==='preferred'?'essential':skill.priority==='conflicting'?'unclear':'nice';
const inferredImportance=(skill:ReviewSkill)=>(skill.priority_origin??skill.origin)==='generated_guidance';
const tidy=(value:number)=>Math.round(value*10)/10;

type GoalLevel={level:number|null;target:number|null;nextStep?:NextStep|null;practicePoints?:number;assessedLevel?:number|null};
export function goalSkillLevel(skill:ReviewSkill,outcome?:Requirement,profileLevels:ProfileLevel[]=[],skillLevels?:SkillLevel[]|null):GoalLevel{
 const target=outcome?.required_score??skill.competence_target?.level??null;
 if(outcome?.sub_skills?.length||skill.sub_skills?.length){
  return {level:outcome?.demonstrated_score??rolledLevel(goalSubSkills(skill,outcome)),target,nextStep:outcome?.next_step,practicePoints:outcome?.practice_points,assessedLevel:outcome?.assessed_score};
 }
 const evaluated=outcome?.demonstrated_score??(outcome?.competence_score!=null&&target!=null?tidy(outcome.competence_score*target/10):outcome?.competence_score??null);
 if(evaluated!=null)return {level:evaluated,target,nextStep:outcome?.next_step,practicePoints:outcome?.practice_points,assessedLevel:outcome?.assessed_score};
 const identity={name:skill.name,canonicalId:skill.canonical_skill_id},live=skillLevelOf(skillLevels,identity);
 if(live?.level!=null)return {level:live.level,target,nextStep:live.next_step,practicePoints:live.practice_points,assessedLevel:live.assessed_level};
 const profile=profileLevels.find(item=>namesSkill([item],identity));
 return {level:profile?.level??null,target,nextStep:profile?.nextStep};
}
type Row=GoalLevel&{subSkills:ReturnType<typeof goalSubSkills>;skill:ReviewSkill;outcome?:Requirement;status:LevelStatus;key:string;pending:boolean;linked:ProfileSkillRef[];parts:{name:string;reason:string;has:boolean}[]};

function Evidence({row,evidence}:{row:Row;evidence?:Record<string,{name?:string;text:string}>}){
 const {skill,outcome}=row,importance=skillImportance(skill),inferred=inferredImportance(skill);
 const refs=[...new Set((outcome?.components??[]).flatMap(component=>component.evidence_refs))].map(ref=>evidence?.[ref]).filter((item):item is {name?:string;text:string}=>!!item).slice(0,4);
 const linked=outcome?.profile_skills??[];
 return <div className="ws-evidence">
  <div>
   <h4>Your evidence</h4>
   {!outcome?.score_explanation?.trim()&&<p>{outcome?'Pip found no evidence for this skill in your CV and review.':'Evaluate your skills to see the evidence Pip used.'}</p>}
   {refs.map((item,index)=><blockquote key={index}>{item.name?<><b>{item.name}.</b> </>:null}{item.text}</blockquote>)}
   {outcome&&<><h4>From your Skills Profile</h4>{linked.length?<ul>{linked.map(item=><li key={item.canonical_skill_id||item.name}><Link href="/cv">{item.name}</Link>{item.competence_score!=null?` · ${formatLevel(item.competence_score)} / 10`:''}</li>)}</ul>:<p>No skill in your Skills Profile covers this yet.</p>}</>}
  </div>
  <div>
   <h4>What the role expects</h4>
   {skill.context&&<p>{skill.context}</p>}
   <p>{importanceLabels[importance]}. {inferred?'The job description doesn’t say, so Pip inferred this from the description and research.':skill.origin==='market_research'?'From sampled job listings.':skill.origin==='user_declaration'||skill.correction==='user'?'Set in your refinement.':'Stated in the job description.'}</p>
   {(skill.required_proficiency||skill.required_experience_months!=null)&&<p>{[skill.required_proficiency?`${sentence(skill.required_proficiency)} level expected`:null,skill.required_experience_months!=null?`${skill.required_experience_months} months’ experience`:null].filter(Boolean).join(' · ')}</p>}
   {skill.competence_target&&<RequirementSources urls={skill.competence_target.source_urls}/>}
   {skill.group_id&&<p>{skill.group_operator==='any'?'Alternative requirement: one of the linked skills is needed.':'Part of a combined requirement.'}</p>}
   {skill.evidence&&skill.origin!=='employer'&&<blockquote>{skill.evidence}</blockquote>}
   <p>{originLabel(skill)}</p><RequirementSources urls={skill.source_urls}/>
   {!!skill.learning_items?.length&&<><h4>What to learn</h4><ul>{skill.learning_items.map(item=><li key={item.item_id}><b>{item.name}.</b> {item.reason}</li>)}</ul></>}
  </div>
 </div>;
}
const TARGET_BASIS:Record<NonNullable<ReviewSkill['competence_target']>['basis'],string>={job_description:'From the job description',research:'From role research',inferred:'Estimated by Pip'};
function TargetReasons({target}:{target:NonNullable<ReviewSkill['competence_target']>}){
 const examples=(target.reported_examples??[]).filter(item=>item.text.trim());
 return <>
  {target.employer_demand?.trim()&&<p><b>What the employer expects.</b> {target.employer_demand}</p>}
  <p><b>Why Pip rated it {target.level}.</b> {target.rating_reason?.trim()||target.explanation.replace('elo weighed it from the role', 'Pip weighed it from the role')} <small>{TARGET_BASIS[target.basis]}</small></p>
  {examples.length>0&&<><p><b>What people report.</b></p><ul className="ws-target-reports">{examples.map((item,index)=>{const link=item.source_url?sourceLink(item.source_url):null;
   return <li key={index}>{item.text}{link&&<> <a href={link.url} target="_blank" rel="noopener noreferrer">{link.domain} ↗</a></>}</li>;})}</ul></>}
 </>;
}
function ExpectedDepth({expectation}:{expectation:NonNullable<ReviewSkill['expectation']>}){
 return <ul>
  <li>{expectation.depth}</li>
  {expectation.examples.slice(0,2).map((item,index)=>{const link=item.source_url?sourceLink(item.source_url):null;
   return <li key={index}>{link?<a href={link.url} target="_blank" rel="noopener noreferrer">{item.name} ↗</a>:item.name}</li>;})}
 </ul>;
}
function RatingReasons({row}:{row:Row}){
 const {skill,outcome,level,target,status}=row,goal=skill.competence_target;
 const expectation=skill.expectation?.depth.trim()?skill.expectation:null;
 const targetReason=goal&&target===goal.level&&goal.explanation.trim()?goal:null;
 const levelReason=status!=='unrated'&&level!=null?outcome?.score_explanation?.trim():null;
 const context=row.subSkills.length?skill.context?.trim():null;
 if(!expectation&&!context&&!targetReason&&!levelReason)return null;
 return <dl className="ws-why">
  {expectation
   ?<div><dt>What the role expects you to understand</dt><dd><ExpectedDepth expectation={expectation}/></dd></div>
   :context&&<div><dt>What the role expects</dt><dd>{context}</dd></div>}
  {targetReason&&<div><dt>Why the target is <strong>{formatLevel(targetReason.level)} / 10</strong></dt><dd><TargetReasons target={targetReason}/></dd></div>}
  {levelReason&&level!=null&&<div className="ws-why-rated"><dt>{row.assessedLevel!=null&&row.assessedLevel!==level?`Assessed at ${formatLevel(row.assessedLevel)} / 10`:`Why you’re at ${formatLevel(level)} / 10`}</dt><dd>{ratingExplanation(levelReason)}</dd></div>}
 </dl>;
}
function LevelBar({level,target,status}:{level:number|null;target:number|null;status:LevelStatus}){
 return <span className={`ws-lvlbar ${status}`} role={level==null?undefined:'img'} aria-hidden={level==null?true:undefined} aria-label={level==null?undefined:`${formatLevel(level)} out of 10${target!=null?`, target ${target}`:''}`}>
  {level!=null&&<span className="fill" style={{width:`${level*10}%`,background:LEVEL_COLORS[status]}}/>}
  {target!=null&&<span className="target" style={{left:`${target*10}%`}}/>}
 </span>;
}

const weightPercent=new Intl.NumberFormat('en',{style:'percent',maximumFractionDigits:2});
const importanceSegments={essential:3,important:2,supporting:1} satisfies Record<Row['subSkills'][number]['importance'],number>;

function SubSkillTable({row}:{row:Row}){
 return <div className="ws-subskills-detail">
  <table aria-label={`${row.skill.name} sub-skill levels`}>
   <thead><tr><th scope="col">Sub-skill</th><th scope="col">Level vs target</th><th scope="col">Level / target</th><th scope="col">Importance to goal</th></tr></thead>
   <tbody>{row.subSkills.map(item=><tr key={item.id}>
    <th scope="row">{item.name}</th>
    <td><LevelBar level={item.level} target={item.target} status={levelStatus(item.level,item.target)}/></td>
    <td>{item.level==null
     ?<>Not rated<NotRatedHint skill={item.name} ratingKey={subSkillRatingKey(row.skill,item.id)}/>{item.target!=null&&` / ${formatLevel(item.target)}`}</>
     :`${formatLevel(item.level)} / ${item.target==null?'–':formatLevel(item.target)}`}</td>
    <td><span className="ws-subskill-importance">
     <span className="ws-importance-meter" aria-hidden="true">{[1,2,3].map(segment=><i key={segment} className={segment<=importanceSegments[item.importance]?'on':undefined}/>)}</span>
     <span>{sentence(item.importance)}{item.weight!=null&&<> · {weightPercent.format(item.weight)}</>}</span>
    </span></td>
   </tr>)}</tbody>
  </table>
 </div>;
}

function SkillRow({row,group,groupPoints,evidence,talk,awaitingProfile}:{row:Row;group:string;groupPoints:number;awaitingProfile:boolean;evidence?:Record<string,{name?:string;text:string}>;talk:(row:Row,mode:'talk'|'build')=>void}){
 const [open,setOpen]=useState(false),[showEvidence,setShowEvidence]=useState(false),id=useId();
 const {skill,level,target,status}=row,importance=importanceLabels[skillImportance(skill)];
 const importancePoints=row.outcome?.importance_points??skill.importance_points;
 const short=level!=null&&target!=null?formatLevel(target-level):null;
 return <li className={`ws-skill${open?' open':''}${status==='unrated'?' unrated':''}`}>
  <div className="ws-sk-row">
   <button className="ws-sk-name" type="button" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(value=>!value)}><b>{skill.name}{row.pending&&<span className="ws-pending">In roadmap</span>}</b></button>
   <LevelBar level={level} target={target} status={status}/>
   <span className="ws-score">
    {level==null?<>Not rated<NotRatedHint skill={skill.name} ratingKey={goalRatingKey(skill)}/>{target!=null&&<small> / {target}</small>}</>:<>{formatLevel(level)} <small>/ {target??10}</small></>}
    {importancePoints!=null&&groupPoints>0&&<span className="ws-score-share">{Math.round(importancePoints/groupPoints*100)}% of {group}</span>}
   </span>
   <svg className="ws-chev" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
  </div>
  <div className="ws-sk-more" id={id} hidden={!open}>
   {open&&row.subSkills.length>0&&<SubSkillTable row={row}/>}
   {status==='unrated'
    ?row.outcome||awaitingProfile?<p className="ws-skill-comparison">{row.outcome?'Pip didn’t find enough in your CV to rate this yet. Explain what you know about it and it will be rated.':'This skill hasn’t been compared with your Skills Profile yet.'}</p>:null
    :<p className="ws-skill-comparison"><b>{LEVEL_LABELS[status]}.</b> {status==='ready'?'You’ve met the target for this role.':short!=null?`${short} more to reach the target of ${target} for this ${importance.toLowerCase()} skill.`:'The role’s target for this skill isn’t set yet.'}</p>}
   <RatingReasons row={row}/>
   <NextStepNote step={row.nextStep} points={row.practicePoints}/>
   {row.subSkills.length===0&&<>
    <PipLauncher className="ws-mini solid" aria-haspopup="dialog" onClick={()=>talk(row,'talk')}>{status==='unrated'?'Rate with Pip':'Chat with Pip'}</PipLauncher>
    <button className="ws-mini" type="button" aria-expanded={showEvidence} onClick={()=>setShowEvidence(value=>!value)}>{showEvidence?'Hide evidence':'See evidence'}</button>
    {status!=='ready'&&!row.pending&&<PipLauncher className="ws-mini" aria-haspopup="dialog" onClick={()=>talk(row,'build')}>Plan practice with Pip</PipLauncher>}
    {showEvidence&&<Evidence row={row} evidence={evidence}/>}
   </>}
  </div>
  {row.subSkills.length>0
   ?!open&&<ul className="ws-subskill-chips" aria-label={`${skill.name} sub-skills`}>{row.subSkills.map(item=>{
    const status=levelStatus(item.level,item.target);
    return <li key={item.id} className={`ws-part ${status}`} style={{borderColor:status==='unrated'?undefined:LEVEL_COLORS[status]}}>
     {item.name}{item.level!=null&&<span>{formatLevel(item.level)}<small>/{formatLevel(item.target??10)}</small></span>}
    </li>;
   })}</ul>
   :<SkillBreakdown row={row}/>}
 </li>;
}
function SkillBreakdown({row}:{row:Row}){
 const same=(name:string)=>name.trim().toLowerCase()===row.skill.name.trim().toLowerCase();
 const linked=row.linked.some(item=>!same(item.name))?row.linked:[];
 if(!linked.length&&!row.parts.length)return null;
 return <div className="ws-sk-parts">
  {linked.length>0&&<div><span className="ws-parts-t">Your skills that count</span><ul aria-label={`Your skills that count towards ${row.skill.name}`}>{linked.map(item=><li key={item.canonicalId||item.name} className="ws-part have">{item.name}{item.level!=null&&<small>{formatLevel(item.level)}/10</small>}</li>)}</ul></div>}
  {row.parts.length>0&&<div><span className="ws-parts-t">Breaks down into</span><ul aria-label={`${row.skill.name} breaks down into`}>{row.parts.map(part=><li key={part.name} className={`ws-part${part.has?' have':''}`} title={part.reason}>{part.has&&<span className="visually-hidden">In your skills: </span>}{part.name}</li>)}</ul></div>}
 </div>;
}
const ratedStatuses=['ready','getting','build'] satisfies LevelStatus[];
const statuses:LevelStatus[]=[...ratedStatuses,'unrated'];
const filters:{key:'all'|LevelStatus;label:string}[]=[{key:'all',label:'All'},...statuses.map(key=>({key,label:LEVEL_LABELS[key]}))];
export function SkillsNeeded({skills,categories,outcomes,profileLevels,skillLevels,profileSkills=profileLevels??[],evidence,pending=()=>false,talk=()=>{},awaitingProfile=false}:{skills:ReviewSkill[];categories?:SkillGroupMap;outcomes?:Record<string,Requirement>|null;profileLevels?:ProfileLevel[];skillLevels?:SkillLevel[]|null;profileSkills?:ProfileSkillRef[];awaitingProfile?:boolean;evidence?:Record<string,{name?:string;text:string}>;pending?:(skill:ReviewSkill)=>boolean;talk?:(row:Row,mode:'talk'|'build')=>void}){
 const [filter,setFilter]=useState<'all'|LevelStatus>('all');
 const rows=skills.map((skill):Row=>{
  const outcome=skill.item_id?outcomes?.[skill.item_id]:undefined,shown=goalSkillLevel(skill,outcome,profileLevels,skillLevels);
  const subSkills=goalSubSkills(skill,outcome);
  const linked=subSkills.length?[]:linkedProfileSkills(skill,outcome,profileSkills).map(item=>({...item,level:skillLevelOf(skillLevels,item)?.level??item.level??outcome?.profile_skills?.find(other=>namesSkill([other],item))?.competence_score??null}));
  const parts=subSkills.length?[]:skillParts(skill,skills).map(item=>({name:item.name,reason:item.reason,has:profileSkills.some(own=>namesSkill([item],{name:own.name}))}));
  return {...shown,skill,outcome,subSkills,status:levelStatus(shown.level,shown.target),key:skill.item_id||skill.name,pending:pending(skill),linked,parts};
 });
 const count=(key:'all'|LevelStatus)=>key==='all'?rows.length:rows.filter(row=>row.status===key).length;
 const ordered=rows.filter(row=>filter==='all'||row.status===filter).sort((a,b)=>priorityRank[a.skill.priority]-priorityRank[b.skill.priority]);
 const best=(items:Row[])=>Math.min(...items.map(row=>priorityRank[row.skill.priority]));
 const groups=groupSkills(ordered,row=>row.skill.name,categories).sort((a,b)=>Number(a.name===OTHER_SKILLS)-Number(b.name===OTHER_SKILLS)||best(a.items)-best(b.items));
 const hasComparison=rows.some(row=>row.outcome||row.level!=null);
 const groupPoints=new Map(groupSkills(rows,row=>row.skill.name,categories).map(group=>[group.name,group.items.reduce((sum,row)=>sum+(row.outcome?.importance_points??row.skill.importance_points??0),0)]));
 return <section id="priorities" className="ws-panel" aria-labelledby="priorities-title" data-tour="skills-needed">
  <h2 id="priorities-title">Skills needed</h2>
  <p className="ws-lead goal-guide">Where you stand on each skill for this role. The tick marks the level the role needs. Open a skill and chat with <b>Pip</b> to update your level or get a task that raises it.</p>
  {skills.length>0&&<>
   <div className="ws-filters" role="group" aria-label="Filter skills">{filters.map(item=><button key={item.key} className="ws-f" type="button" aria-pressed={filter===item.key} onClick={()=>setFilter(item.key)}>{item.key!=='all'&&<i style={{background:LEVEL_COLORS[item.key],border:item.key==='unrated'?'1.5px dashed var(--ws-muted)':undefined}} aria-hidden="true"/>}<b>{count(item.key)}</b> {item.label}</button>)}</div>
   <div className="ws-key" aria-hidden="true">
    <span><i className="ws-tick"/>Target for this role</span>
    {hasComparison&&ratedStatuses.map(status=><span key={status}><i className="ws-level-key" style={{background:LEVEL_COLORS[status]}}/>{LEVEL_LABELS[status]}</span>)}
    <span><i className="ws-level-key unrated"/>Not rated</span>
   </div>
   {groups.map(group=><section key={group.name} aria-label={group.name}><h3 className="ws-cat">{group.name}</h3><ul>{group.items.map(row=><SkillRow key={row.key} row={row} group={group.name} groupPoints={groupPoints.get(group.name)??0} evidence={evidence} talk={talk} awaitingProfile={awaitingProfile}/>)}</ul></section>)}
   {!groups.length&&<p className="ws-empty">No skills here yet. Keep working through your roadmap.</p>}
  </>}
  {!skills.length&&<p className="ws-empty">No skills are listed for this goal yet. Refine your goal to add or clarify them.</p>}
 </section>;
}
function PriorityRing({skills}:{skills:ReviewSkill[]}){
 const essential=skills.filter(skill=>skill.priority==='required'||skill.priority==='preferred').length;
 const slices=[{label:'Essential',count:essential,color:'#34D399'},{label:'Nice to have or not stated',count:skills.length-essential,color:'#64748B'}].filter(slice=>slice.count>0);
 if(!skills.length)return null;
 let start=0;
 return <div className="ws-ring-box">
  <svg width="132" height="132" viewBox="0 0 132 132" role="img" aria-label={`${skills.length} ${skills.length===1?'skill':'skills'}: ${slices.map(slice=>`${slice.count} ${slice.label.toLowerCase()}`).join(', ')}`}>
   <circle cx="66" cy="66" r="54" fill="none" stroke="rgba(255,255,255,.12)" strokeWidth="12"/>
   {slices.map(slice=>{const length=slice.count/skills.length*100,offset=start;start+=length;const shown=slices.length>1?Math.max(length-1.2,.5):100;return <circle key={slice.label} cx="66" cy="66" r="54" fill="none" stroke={slice.color} strokeWidth="12" pathLength={100} strokeDasharray={`${shown} ${100-shown}`} strokeDashoffset={-offset} transform="rotate(-90 66 66)"/>;})}
   <text x="66" y="66" textAnchor="middle" fontSize="34" fontWeight="700" fill="#fff">{skills.length}</text>
   <text x="66" y="88" textAnchor="middle" fontSize="13" fill="#CBD5E1">{skills.length===1?'skill':'skills'}</text>
  </svg>
  <div className="ws-ring-legend">{slices.map(slice=><span key={slice.label}><i style={{background:slice.color}} aria-hidden="true"/><b>{slice.count}</b>{slice.label}</span>)}</div>
 </div>;
}
const phoneLabels = { skills: 'Skills needed', interview: 'Interview', role: 'Role' };
const tabs:{view:GoalView;href:string;label:string}[]=[{view:'skills',href:'/career-goal',label:'Skills needed'},{view:'interview',href:'/career-goal/interview',label:'Interview preparation'},{view:'role',href:'/career-goal/role',label:'About the role'}];
export function CareerGoalOverview({workspace,loadError='',onReload,onDeleted=onReload,view='skills'}:{workspace:CareerWorkspace;loadError?:string;onReload:()=>void;onDeleted?:()=>void;view?:GoalView}){
 const {confirm,dialog}=useConfirm();
 const phone = usePhoneLayout();
 const {token,account}=useProfile(),router=useRouter(),session=useCareerSession(),goalLimited=useGoalLimited();
 const [deleting,setDeleting]=useState(false),[deleteError,setDeleteError]=useState('');
 const deletionKey=useRef<string>(null);
 const [talking,setTalking]=useState<{key:string;mode:'talk'|'build'}|null>(null);
 const saved=workspace.current.goal!;
 const evaluation=useComparison(token, `${saved._id}:${saved.version}:${workspace.phase}:${workspace.research_version}`);
 const evaluating=goalEvaluationPending(evaluation)||evaluationHandoffFailed(evaluation),comparison=evaluating?evaluation:withSavedEvaluation(evaluation);
 const roadmap=useSection(loadRoadmap,token),profile=useSection(loadSkills,token);
 const savedRevision=useRef(`${saved._id}:${saved.version}`);
 useEffect(()=>{const revision=`${saved._id}:${saved.version}`;if(savedRevision.current!==revision){savedRevision.current=revision;announceInputsChanged();}},[saved._id,saved.version]);
 const current=!(comparison.result?.inputs && (comparison.result.inputs.goal_id!==saved._id || comparison.result.inputs.goal_version!==saved.version));
 const outcomes=current?comparison.outcomes:null;
 const goal={...saved,summary:saved.summary||null,responsibilities:saved.responsibilities||[],non_skill_requirements:saved.non_skill_requirements||[]};
 const working=researchPending(workspace);
 const tasks=workspace.tasks||[];
 const setupFailed=workspace.phase==='research_failed'&&hasFailedTask(tasks);
 const showSetup=working||setupFailed;
 const showEvaluation=!showSetup&&evaluating&&(view==='skills'||evaluation.startedHere);
 const showSkills=view==='skills'&&!showSetup&&!evaluating;
 const [retrying,setRetrying]=useState(false),[retryError,setRetryError]=useState('');
 async function retrySetup(){
  if(!token||retrying)return;
  setRetrying(true);setRetryError('');
  try{await careerApi<CareerWorkspace>('/workspace/retry',token,{method:'POST'});onReload();}
  catch{setRetryError('Could not retry career goal setup.');}
  finally{setRetrying(false);}
 }
 const waitingText=workspace.phase==='waiting_quota'?`Research is waiting for the service allowance and will resume automatically${workspace.retry_after?` in about ${workspace.retry_after} seconds`:''}.`:'Researching opportunity information. Your extracted goal is already saved.';
 const facts=[
  goal.company,
  goal.employment_type&&goal.employment_type!=='unknown'?sentence(goal.employment_type.replaceAll('_',' ')):null,
 ].filter((fact):fact is string=>Boolean(fact));
 const planner=roadmap.state.status==='ready'?roadmap.state.data.planner:null;
 const jobStart=goal.job_dates?.find(item=>item.kind==='job_start'&&item.date)?.date,roadmapEnd=planner?.config.target_date;
 const lateRoadmap=jobStart&&roadmapEnd&&roadmapEnd>jobStart?roadmapEnd:null;
 const scheduled=useMemo(()=>(planner?.active_sessions??[]).filter(item=>item.status==='scheduled'),[planner]);
 const pending=(skill:ReviewSkill)=>scheduled.some(item=>item.origin==='user'&&namesSkill(item.skills,{name:skill.name,canonicalId:skill.canonical_skill_id}));
 const profileLevels=profile.state.status==='ready'?profile.state.data.levels:undefined,profileSkills=profile.state.status==='ready'?profile.state.data.skills:undefined;
 const skillLevels=comparison.context?.skill_levels;
 const talkSkill=useMemo(():TalkSkill|null=>{
  const skill=talking&&goal.skills.find(item=>(item.item_id||item.name)===talking.key);
  if(!skill)return null;
  const shown=goalSkillLevel(skill,skill.item_id?outcomes?.[skill.item_id]:undefined,profileLevels,skillLevels);
  return {key:`${talking!.key}:${talking!.mode}`,name:skill.name,canonicalId:skill.canonical_skill_id,...shown,meaning:skill.competence_target?.explanation,tasks:(skill.learning_items??[]).map(item=>({name:item.name,reason:item.reason}))};
 },[talking,goal.skills,outcomes,profileLevels,skillLevels]);
 const research=(section:'interview'|'role')=><OpportunityIntelligence key={`${goal._id}:${section}`} section={section} goalId={goal._id} goalVersion={goal.version} goal={section==='role'?{requirements:goal.non_skill_requirements.map(item=>item.description),duties:goal.responsibilities}:undefined}/>;
 async function removeGoal(){
  if(!token||deleting)return;
  const allowance=account?.account_type==='premium'?'':' If you already set a goal this month, you’ll need to wait until next month to set another.';
  if(!await confirm({title:'Delete your career goal?',body:`Your goal and its chat will be removed.${allowance}`,confirmLabel:'Delete goal',cancelLabel:'Keep goal',tone:'danger'}))return;
  setDeleting(true);setDeleteError('');
  try{
   deletionKey.current??=crypto.randomUUID();
   await deleteCareerGoal(token,saved._id,workspace.current.selection_version,deletionKey.current);
   session.chooseJD(null);announceInputsChanged();onDeleted();
  }catch(cause){setDeleteError(cause instanceof Error?cause.message:'Could not delete your career goal. Try again.');}
  finally{setDeleting(false);}
 }
 return <section className={`page on ws-page goal-overview career-briefing${view==='skills'?'':' is-wide'}`}>
  {dialog}
  <CareerResearchNotice workspace={workspace}/>
  {!showSetup&&!showEvaluation&&<EvaluationReadyBanner comparison={comparison}/>}
  {(view!=='skills'||showSkills)&&<RoadmapReadyBanner token={token} comparison={comparison}/>}
  <section className="ws-hero ws-goal" id="target" aria-label="Your target role">
   <div>
    <div className="ws-eyebrow">Working towards</div>
    <h1>{goal.role}</h1>
    {(facts.length>0||lateRoadmap)&&<ul className="ws-meta">{facts.map(fact=><li key={fact} className="ws-chip">{fact}</li>)}{lateRoadmap&&<li><Link className="ws-chip warn" href="/roadmap">Your roadmap ends {formatDayMonthYear(lateRoadmap)}. Match the dates</Link></li>}</ul>}
    <div className="ws-actions"><Link className="ws-btn ghost primary" href="/career-goal/chat?refine=1">Refine goal</Link>
     {phone && <button className="phone-manage" type="button" popoverTarget="goal-actions" aria-label="Manage goal">•••</button>}
     <div className="phone-actions" id="goal-actions" popover={phone ? 'auto' : undefined}>
      <button popoverTarget={phone ? 'goal-actions' : undefined} popoverTargetAction="hide" type="button" className="ws-btn ghost" onClick={()=>{if(goalLimited){openPremium('career');return;}session.chooseJD(null);router.push('/career-goal?new=1');}}>Set a new goal</button>
      <button popoverTarget={phone ? 'goal-actions' : undefined} popoverTargetAction="hide" type="button" className="ws-btn ghost quiet" disabled={deleting} onClick={()=>void removeGoal()}>Delete goal</button>
     </div>
    </div>
   </div>
   {showSkills&&<PriorityRing skills={goal.skills}/>}
  </section>
  <PageFlow current="/career-goal">Your goal decides which skills matter and what level to aim for. Change it, and your Skills Profile targets and Roadmap update to match.</PageFlow>
  <div className="ws-row"><nav className="ws-tabs" aria-label="Career goal pages">{tabs.map(tab=><Link key={tab.view} href={tab.href} className={tab.view===view?'on':undefined} aria-current={tab.view===view?'page':undefined} aria-label={tab.label}>{phone ? phoneLabels[tab.view] : tab.label}</Link>)}</nav><span className="ws-saved">Saved automatically</span></div>
  {deleteError&&<div className="notice" role="alert">{deleteError}</div>}
  {loadError&&<div className="notice" role="alert">{loadError} <button className="btn ghost sm" onClick={onReload}>Retry loading goal</button></div>}
  {evaluation.error&&!showEvaluation&&<div className="notice" role="alert">{evaluation.error} <button className="btn ghost sm" onClick={evaluation.retry}>Reload evaluation</button></div>}
  {goal.requirements_need_review&&<p className="notice">Your role context changed. Refine your goal to review which requirements still apply.</p>}
  {working&&view!=='skills'&&<p className="notice" role="status">{waitingText}</p>}
  {view==='skills'&&showSetup&&<CareerSetupProgress tasks={tasks} error={retryError}
   retry={{onRetry:retrySetup,disabled:working||retrying}}
   message="You can leave this page while Pip keeps working. Your skills will be here when it’s done."/>}
  {view==='skills'&&<EvaluationLeftOutNotice comparison={evaluation}/>}
  {showEvaluation&&<EvaluationHandoff dark comparison={comparison} title="Pip is evaluating your skills" footer={<p>You can leave this page while Pip works. Your skill levels will be here when it’s done.</p>}/>}
  {showSkills&&<>
   <SkillsNeeded key={`${goal._id}:${goal.version}`} skills={goal.skills} categories={workspace.current.skill_groups} outcomes={outcomes} profileLevels={profileLevels} skillLevels={skillLevels} profileSkills={profileSkills} evidence={current?comparison.result?.evidence:undefined} pending={pending} awaitingProfile={evaluation.phase==='empty'||(evaluation.phase==='blocked'&&evaluation.current?.blocked_by==='cv_review_required')} talk={(row,mode)=>setTalking({key:row.key,mode})}/>
   <TalkItThrough skill={talkSkill} mode={talking?.mode} onClose={()=>setTalking(null)} token={token} comparison={comparison} onRoadmapChanged={roadmap.retry}/>
  </>}
  {view!=='skills'&&!showEvaluation&&research(view)}
 </section>;
}
