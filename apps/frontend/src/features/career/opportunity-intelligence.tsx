"use client";
import {useEffect,useState} from 'react';
import {useProfile} from '@/features/profile/profile-provider';
import {careerApi,type OpportunityView,type OpportunityAvailabilityIssue,type IntelligenceCategory} from '@/lib/api/career';
import {formatDayMonthYear} from '@/lib/format';
import {EstimatedTag} from './research-brief';
import {InterviewResearch,interviewSources} from './interview-research';
import {RoleResearch,roleCategories,roleSources,type GoalBasics} from './role-research';
import '@/styles/research-brief.css';

type Section='interview'|'role';
const availabilityMessages:Record<OpportunityAvailabilityIssue,string>={
 research_disabled:'Opportunity research is turned off on the server.',
 reasoning_disabled:'The research reasoning provider is disabled on the server.',
 model_not_configured:'The configured model is not connected to the Career service.',
 search_not_configured:'The configured search provider is not connected to the Career service.',
};
export function OpportunityIntelligence({goalId,section='interview',goal}:{goalId:string;section?:Section;goal?:GoalBasics}){
 const {token}=useProfile();const [data,setData]=useState<OpportunityView>(),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 const path=`/goals/${goalId}/opportunity-research`;
 useEffect(()=>{
  if(!token)return;const abort=new AbortController();let timer:ReturnType<typeof setTimeout>;
  let loaded=false,stamp:string|null|undefined;
  async function load(){try{
   const progress=await careerApi<{result_version:string|null;finished:boolean}>(path+'/progress',token!,{signal:abort.signal});
   if(!loaded||progress.result_version!==stamp){
    const value=await careerApi<OpportunityView>(path,token!,{signal:abort.signal});if(abort.signal.aborted)return;
    loaded=true;stamp=progress.result_version;setData(value);setError('');
   }
   if(!progress.finished)timer=setTimeout(()=>void load(),2000);
  }catch{if(!abort.signal.aborted)setError('Opportunity research could not be loaded. Your goal and available findings are preserved.');}}
  void load();return()=>{abort.abort();clearTimeout(timer);};
 },[token,path,attempt]);
 const keys:IntelligenceCategory[]=section==='interview'?['interview_intelligence']:[...roleCategories];
 const states=keys.map(key=>data?.categories?.[key]).filter((v):v is NonNullable<typeof v>=>!!v);
 const pending=states.some(v=>['pending','running'].includes(v.status));
 const interview=data?.categories.interview_intelligence;
 const sources=section==='interview'?interviewSources(interview,data?.sources||[],data?.interview_story):roleSources(data?.categories||{},data?.sources||[]);
 const notices:string[]=[];
 if(states.some(v=>v.status==='not_applicable'))notices.push('No company is specified, so employer-specific research was skipped.');
 const title=section==='interview'?'Interview preparation':'About the role';
 const sourceCount=sources.length;
 const researchedAt=states.flatMap(state=>state.researched_at?[state.researched_at]:[]).sort((a,b)=>Date.parse(b)-Date.parse(a))[0];
 const estimated=states.some(state=>state.findings.some(finding=>finding.evidence_type==='inferred'));
 return <section className="brief" id={section==='interview'?'interview-preparation':'about-role'} aria-labelledby={`${section}-research-heading`}>
  <h2 id={`${section}-research-heading`} className="brief-sr">{title}</h2>
  <header className="brief-head">
   <div className="brief-head-row">
    {section==='role'?<p className="brief-meta role-meta" role="note">
     {researchedAt?<><span>Researched {formatDayMonthYear(researchedAt)}</span><span>{sourceCount} public source{sourceCount===1?'':'s'}</span></>:<span>No completed research yet</span>}
     <span>Pip can get details wrong, so check the sources</span>
    </p>:<p className="brief-meta" role="note">
     {researchedAt?`Researched ${formatDayMonthYear(researchedAt)} from ${sourceCount} public source${sourceCount===1?'':'s'}. `:'No completed research yet. '}
     Pip can get details wrong, so check the sources before relying on them.
     {estimated&&<> Items tagged <EstimatedTag/> are AI suggestions, not from a source.</>}
    </p>}
   </div>
  </header>
  {!data&&!error&&<p role="status" className="small">Checking opportunity research…</p>}
  {data&&!data.available&&<div className="notice"><p>Opportunity research is unavailable on this server. Saved findings remain readable.</p>{!!data.availability_issues?.length&&<ul>{data.availability_issues.map(issue=><li key={issue}>{availabilityMessages[issue]}</li>)}</ul>}</div>}
  {error&&<div role="alert" className="notice"><p>{error}</p><button className="btn ghost sm" onClick={()=>setAttempt(v=>v+1)}>Retry loading research</button></div>}
  {pending&&<p role="status" className="notice">{states.some(v=>['rate_limited','source_rate_limited'].includes(v.error_code||''))?`Waiting for the AI allowance${data?.retry_after?`; resuming in about ${data.retry_after} seconds`:''}.`:'Researching…'} Available findings stay visible.</p>}
  {notices.map(notice=><p key={notice} className="notice">{notice}</p>)}
  {section==='interview'&&interview&&<InterviewResearch result={interview} sources={sources} story={data?.interview_story}/>}
  {section==='role'&&<RoleResearch categories={data?.categories||{}} sources={sources} goal={goal}/>}
 </section>;
}
