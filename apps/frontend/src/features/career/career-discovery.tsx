"use client";
import { BrandLogo } from '@/components/ui/brand-logo';
import {useEffect,useId,useRef,useState} from 'react';
import Link from 'next/link';
import {useProfile} from '@/features/profile/profile-provider';
import {careerApi,isGoalLimit,type CurrentGoal,type DiscoveryDirection,type DiscoverySession,type DiscoveryTopic,type DiscoveryUnderstanding,type DiscoveryView} from '@/lib/api/career';
import { isPremiumRequired } from '@/lib/api/premium';
import { announceInputsChanged } from '@/features/assessment/comparison';
import {AgentActivity,AgentMarkdown,AgentReply} from './agent-message';
import {ChatScrollControl,useChatScroll} from './use-chat-scroll';
import { ChatSkeleton } from '@/components/ui/workspace-ui';
import {ChatBubble} from './chat-bubble';
import {JD_ROUTE} from './goal-chooser';
import '@/styles/goal.css';
import '@/styles/career-routes.css';

const TOPICS:{label:string;keys:DiscoveryTopic[]}[]=[
 {label:'Field / role',keys:['field','role_family_or_work']},
 {label:'Interest',keys:['interest']},
 {label:'Other interests',keys:['other_interests']},
 {label:'Avoids',keys:['avoided_activities']},
 {label:'Career stage',keys:['career_stage']},
 {label:'Preferences',keys:['work_preferences']},
 {label:'Where to work',keys:['location']},
];
const RESEARCH_PHASES:{label:string;stages:string[]}[]=[
 {label:'Planning searches',stages:['plan_research']},
 {label:'Finding listings in each location',stages:['search_job_listings','assess_job_listings']},
 {label:'Extracting requirements',stages:['extract_requirements','aggregate_requirements']},
 {label:'Preparing your goal',stages:['generate_career_target']},
];
const ACTIVITY:Record<string,string>={plan_research:'Planning job-listing searches',search_job_listings:'Finding relevant job listings',assess_job_listings:'Checking listing relevance and employer coverage',extract_requirements:'Extracting supported requirements',aggregate_requirements:'Comparing requirements across listings',generate_career_target:'Preparing your career goal'};
const removed=(cause:unknown)=>!!cause&&typeof cause==='object'&&'status' in cause&&cause.status===404;
const conflict=(cause:unknown)=>!!cause&&typeof cause==='object'&&'status' in cause&&cause.status===409;
const researching=(session?:DiscoverySession|null)=>!!session&&['researching','waiting'].includes(session.status);
const researched=(session?:DiscoverySession|null)=>!!session?.selected_direction&&['review','confirmed'].includes(session.status);

type TopicState={label:string;state:'covered'|'unsure'|'next'|'missing';value:string|null};
export function discoveryTopics(understanding?:DiscoveryUnderstanding):TopicState[]{
 let asked=false;
 return TOPICS.map(({label,keys})=>{
  const answers=keys.map(key=>understanding?.[key]);
  if(answers.some(answer=>!answer||answer.status==='unanswered')){
   const state=asked?'missing':'next';asked=true;
   return {label,state,value:null};
  }
  const known=[...new Set(answers.filter(answer=>answer!.status==='known'&&answer!.value).map(answer=>answer!.value!))];
  return known.length?{label,state:'covered',value:known.join(' · ')}:{label,state:'unsure',value:null};
 });
}
const coveredCount=(topics:TopicState[])=>topics.filter(topic=>topic.state==='covered'||topic.state==='unsure').length;
const plain=(text:string)=>text.replace(/[#*_`>]/g,'').replace(/\s+/g,' ').trim();

export function CareerDiscovery(){
 const {token}=useProfile();
 return <DiscoveryConversation key={token||''} token={token}/>;
}
function DiscoveryConversation({token}:{token:string|undefined}){
 const [introduction,setIntroduction]=useState('');
 const [view,setView]=useState<DiscoveryView>(),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0);
 const [pending,setPending]=useState(''),[failedMessage,setFailedMessage]=useState('');
 const [resuming,setResuming]=useState(false),[confirmRestart,setConfirmRestart]=useState(false),[restartError,setRestartError]=useState('');
 const {transcript,followReply,resumeFollow,showJump,jumpToLatest,scrollProps}=useChatScroll();
 const restored=useRef<{id:string;count:number;reply:string|null}|null>(null);
 const generation=useRef(0),firstLoad=useRef(true),restartTrigger=useRef<HTMLElement|null>(null);
 const sending=useRef(false),currentView=useRef<DiscoveryView|undefined>(undefined);
 const [seconds,setSeconds]=useState(0);
 const receipt=useRef<{signature:string;key:string}|null>(null);const active=useRef(true);const session=view?.session;
 function receive(value:DiscoveryView,restore=false){
  if(value.session&&currentView.current?.session?.id===value.session.id&&value.session.version<currentView.current.session.version)return;
  if(restore){
   restored.current=value.session?{id:value.session.id,count:value.session.messages?.length||0,reply:JSON.stringify(value.session.decision)}:null;
   setIntroduction(value.introduction||'');
  }else if(value.introduction)setIntroduction(value.introduction);
  currentView.current=value;setSeconds(value.session?.retry_after||0);setView(value);
 }
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 useEffect(()=>{if(!token)return;const abort=new AbortController();const requestGeneration=generation.current;const id=currentView.current?.session?.id;void load(id?`/discoveries/${id}`:'/discoveries/current',abort.signal).then(v=>{if(!abort.signal.aborted&&requestGeneration===generation.current){if(firstLoad.current){firstLoad.current=false;setResuming(!!v.session?.messages?.length);}receive(v,true);setError('');}}).catch(()=>{if(!abort.signal.aborted&&requestGeneration===generation.current)setError('Could not load your discovery. Retry to recover saved progress.');});return()=>abort.abort();},[token,reload]);
 useEffect(()=>{if(!token||!session||busy||!researching(session))return;const abort=new AbortController();const timer=setTimeout(()=>{void load(`/discoveries/${session.id}`,abort.signal).then(v=>{if(!abort.signal.aborted)receive(v,v.session?.id!==session.id);}).catch(()=>{if(!abort.signal.aborted)setError('Connection interrupted. Saved research can resume when you reload.');});},2000);return()=>{clearTimeout(timer);abort.abort();};},[token,session,busy]);
 useEffect(()=>{setSeconds(session?.retry_after||0);const timer=setInterval(()=>setSeconds(v=>Math.max(0,v-1)),1000);return()=>clearInterval(timer);},[session?.retry_after]);
 async function load(path:string,signal:AbortSignal){
  try{return await careerApi<DiscoveryView>(path,token!,{signal});}
  catch(cause){if(path==='/discoveries/current'||!removed(cause))throw cause;return careerApi<DiscoveryView>('/discoveries/current',token!,{signal});}
 }
 async function post<T>(path:string,body:unknown){
  const signature=path+JSON.stringify(body);if(receipt.current?.signature!==signature)receipt.current={signature,key:crypto.randomUUID()};
  return careerApi<T>(path,token!,{method:'POST',headers:{'Idempotency-Key':receipt.current.key},body:JSON.stringify(body)});
 }
 function forgetRemoved(){generation.current++;currentView.current=undefined;setReload(v=>v+1);}
 async function send(text=message,retry=false){
  const input=text.trim();
  if(input)resumeFollow();
  if(!token||!view?.available||!input||sending.current||busy)return;
  sending.current=true;setBusy(true);setError('');setPending(input);setFailedMessage('');
  if(!retry)setMessage('');
  try{let current=currentView.current?.session;
   if(!current){const started=await post<DiscoveryView>('/discoveries',{consent:true});current=started.session;receive(started);}
   const result=await post<DiscoveryView>(`/discoveries/${current!.id}/messages`,{expected_version:current!.version,message:input});
   if(active.current){receive(result);receipt.current=null;}
  }catch(c){if(active.current){if(isPremiumRequired(c)){if(!retry)setMessage(input);}else if(removed(c)){setMessage(input);forgetRemoved();}else{setFailedMessage(input);setError(c instanceof Error?c.message:'Your message could not be completed. Retry.');}}}
  finally{sending.current=false;if(active.current){setBusy(false);setPending('');}}
 }
 async function runAction(path:string,body:Record<string,unknown>,fallback:string){
  if(!token||!session||busy||sending.current)return;
  sending.current=true;setBusy(true);setError('');resumeFollow();
  try{const value=await post<DiscoveryView>(`/discoveries/${session.id}/${path}`,{expected_version:session.version,...body});if(active.current){receive(value);receipt.current=null;}}
  catch(c){if(active.current){if(isGoalLimit(c))setError(c.message);else if(removed(c))forgetRemoved();else if(conflict(c))setError('Your chat changed in another tab. Reload saved progress and try again.');else if(!isPremiumRequired(c))setError(c instanceof Error?c.message:fallback);}}
  finally{sending.current=false;if(active.current)setBusy(false);}
 }
 function askRestart(){restartTrigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;setRestartError('');setConfirmRestart(true);}
 function closeRestart(){setConfirmRestart(false);restartTrigger.current?.focus();restartTrigger.current=null;}
 async function restart(){
  if(!token||busy||sending.current)return;
  generation.current++;sending.current=true;setBusy(true);setRestartError('');
  try{
   const current=await careerApi<CurrentGoal>('/goals/current',token);
   const value=await post<DiscoveryView>('/discoveries/restart',{confirmed:true,goal_id:current.goal?._id??null,expected_selection_version:current.goal?current.selection_version:null});
   if(!active.current)return;
   receipt.current=null;currentView.current=undefined;
   setMessage('');setPending('');setFailedMessage('');setError('');setSeconds(0);
   receive(value,true);setResuming(false);setConfirmRestart(false);restartTrigger.current=null;
   announceInputsChanged();
  }catch(c){if(active.current&&!isPremiumRequired(c))setRestartError(conflict(c)?'Your career goal changed in another tab. Try again to start over with the latest version.':c instanceof Error?c.message:'Could not start over. Try again.');}
  finally{sending.current=false;if(active.current)setBusy(false);}
 }
 const topics=discoveryTopics(session?.decision?.understanding);
 const covered=coveredCount(topics);
 const directions=session?.directions??[];
 const showResume=resuming&&!!session?.messages?.length;
 return <section className="page on career-agent-page career-discovery-page goal-chat-screen">
  <header className="goal-chat-header">
   <div className="goal-chat-title"><span className="goal-chat-logo"><BrandLogo decorative/></span><span className="goal-chat-divider" aria-hidden="true"/><div><p className="route-crumb"><Link href="/career-goal">← Change route</Link><span aria-hidden="true">·</span><span>Exploring</span></p><h1>Find your direction</h1></div></div>
   <div className="goal-chat-actions">{!showResume&&<button type="button" className="btn ghost sm" disabled={busy||!session} onClick={askRestart}>Start over</button>}<Link className="btn ghost sm" href={JD_ROUTE}>I have a job opening<span aria-hidden="true"> →</span></Link></div>
  </header>
  {showResume?<ResumeCard session={session!} covered={covered} busy={busy} onContinue={()=>setResuming(false)} onRestart={askRestart}/>:<div className="discovery-layout">
   <div className="agent-workspace">
    <div className="agent-transcript" ref={transcript} {...scrollProps} role="log" aria-label="Career agent conversation" aria-live="polite">
     {introduction&&<ChatBubble role="assistant"><AgentMarkdown>{introduction}</AgentMarkdown></ChatBubble>}
     {!view&&<ChatSkeleton label="Opening career discovery…"/>}
     {view&&!view.available&&<p role="alert">Discovery needs the configured AI model and web search. Saved progress remains available.</p>}
     {session?.messages?.map((turn,index)=><ChatBubble role={turn.role} key={`${session.id}-${index}`}>{turn.role==='user'?<p>{turn.content}</p>:<AgentReply animate={restored.current?.id!==session.id||index>=restored.current.count} onProgress={followReply}>{turn.content}</AgentReply>}</ChatBubble>)}
     {!session?.messages?.length&&session?.decision&&<ChatBubble role="assistant"><AgentReply animate={restored.current?.id!==session.id||restored.current.reply!==JSON.stringify(session.decision)} onProgress={followReply}>{[session.decision.reply,session.decision.question].filter(Boolean).join('\n\n')}</AgentReply></ChatBubble>}
     {pending&&<ChatBubble role="user"><p>{pending}</p></ChatBubble>}
     {busy&&pending&&<ChatBubble role="assistant"><AgentActivity label="Considering your message…"/></ChatBubble>}
     {directions.length>0&&session&&<Directions directions={directions} session={session} busy={busy} onConfirm={area=>void runAction('directions/confirm',{area},'Research could not start. Try again.')} onMore={()=>void runAction('directions/more',{},'Pip could not suggest more directions. Try again.')}/>}
     {researching(session)&&<ChatBubble role="assistant"><AgentActivity label={session!.status==='waiting'?(session!.limit_scope==='user'?'Waiting for the AI service to resume':`${session!.provider==='compatible'?'The AI service':session!.provider||'Research provider'} is rate limiting requests`):ACTIVITY[session!.stage||'']||'Researching your career direction'} detail={session!.status==='waiting'?`Resuming in ${seconds} seconds. You can keep chatting.`:`${session!.sources.length} source excerpts retrieved. You can keep chatting, or leave and return.`}/></ChatBubble>}
     {session?.status==='failed'&&<div role="alert" className="goal-error"><p>Research could not finish. Choose a direction again to retry.</p></div>}
     {error&&<div role="alert" className="goal-error"><p>{error}</p>{failedMessage&&<><p>Message not sent: {failedMessage}</p><button className="btn ghost sm" disabled={busy} onClick={()=>void send(failedMessage,true)}>Retry message</button></>}<button className="btn ghost sm" disabled={busy} onClick={()=>setReload(v=>v+1)}>Reload saved progress</button></div>}
    </div>
    <ChatScrollControl visible={showJump} onClick={jumpToLatest}/>
    <form className="agent-composer" onSubmit={e=>{e.preventDefault();void send();}}>
     <div className="agent-compose-row"><textarea id="discovery-message" aria-label="Message Pip" maxLength={600} placeholder="Tell Pip more, or ask about a direction…" value={message} onChange={e=>setMessage(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send();}}}/><button className="btn pri" aria-label="Send message" disabled={busy||!message.trim()||!view?.available}>↑</button></div>
     <p className="small">Enter to send · Shift+Enter for a new line</p>
    </form>
   </div>
   <KnowledgeRail topics={topics} covered={covered} session={session??null}/>
  </div>}
  {confirmRestart&&<RestartDialog busy={busy} error={restartError} onCancel={closeRestart} onConfirm={()=>void restart()}/>}
 </section>;
}

function ResumeCard({session,covered,busy,onContinue,onRestart}:{session:DiscoverySession;covered:number;busy:boolean;onContinue:()=>void;onRestart:()=>void}){
 const messages=session.messages??[];
 const last=messages.at(-1)!,asked=messages.findLastIndex(turn=>turn.role==='user');
 const exchange=asked>=0&&asked<messages.length-1?[messages[asked],last]:[last];
 const suggested=(session.directions?.length??0)>0;
 return <div className="discovery-resume-wrap"><section className="discovery-resume" aria-labelledby="discovery-resume-title">
  <span className="route-chip"><i aria-hidden="true"/>Saved chat</span>
  <h2 id="discovery-resume-title">Pick up where you left off?</h2>
  <p className="discovery-resume-lede">{session.selected_direction?`You chose ${session.selected_direction}. `:''}Pip still remembers your answers.</p>
  <div className="discovery-resume-preview" aria-label="Last exchange">
   {exchange.map((turn,index)=><p key={index} className={`discovery-resume-turn ${turn.role}`}><span className="visually-hidden">{turn.role==='user'?'You: ':'Pip: '}</span>{plain(turn.content)}</p>)}
  </div>
  <ul className="discovery-resume-meta" aria-label="Chat progress">
   <li className="route-chip">{covered} of {TOPICS.length} topics</li>
   <li className="route-chip">{suggested?'Directions suggested':'No directions suggested yet'}</li>
  </ul>
  <div className="discovery-resume-actions"><button type="button" className="btn pri" autoFocus onClick={onContinue}>Continue chat<span aria-hidden="true"> →</span></button><button type="button" className="btn ghost" disabled={busy} onClick={onRestart}>Start over</button></div>
  <p className="small">Starting over deletes this chat and your saved career goal. You can keep one chat at a time.</p>
 </section></div>;
}

function Directions({directions,session,busy,onConfirm,onMore}:{directions:DiscoveryDirection[];session:DiscoverySession;busy:boolean;onConfirm:(area:string)=>void;onMore:()=>void}){
 const retry=session.status==='failed';
 const selected=retry?null:session.selected_direction?.trim().toLowerCase()??null;
 const choosing=session.stage==='awaiting_direction'||retry;
 const id=useId();
 return <section className={`discovery-directions${selected?' is-chosen':''}`} aria-label="Suggested directions">
  <ul>{directions.map((direction,index)=>{
   const chosen=selected===direction.area.trim().toLowerCase();
   const titleId=`${id}-${index}`;
   return <li key={direction.area} className={`discovery-direction${chosen?' is-selected':selected?' is-dimmed':''}`}>
    <h3 id={titleId}>{direction.area}</h3>
    <p>{direction.explanation}</p>
    <p className="discovery-direction-work"><span>Typical work:</span> {direction.typical_work}</p>
    {chosen?<span className="discovery-direction-tag">Selected</span>:!selected&&choosing&&<button type="button" className="btn sm" disabled={busy} aria-describedby={titleId} onClick={()=>onConfirm(direction.area)}>Research this</button>}
   </li>;
  })}</ul>
  {session.stage==='awaiting_direction'&&!selected&&<button type="button" className="discovery-more" disabled={busy} onClick={onMore}>None of these fit. Suggest 3 more</button>}
 </section>;
}

function KnowledgeRail({topics,covered,session}:{topics:TopicState[];covered:number;session:DiscoverySession|null}){
 const id=useId();
 return <aside className="discovery-rail" aria-labelledby={`${id}-title`}>
  <h2 id={`${id}-title`}>What Pip knows</h2>
  <div className="discovery-progress" role="progressbar" aria-label="Topics covered" aria-valuemin={0} aria-valuemax={TOPICS.length} aria-valuenow={covered}><i style={{width:`${covered/TOPICS.length*100}%`}}/></div>
  <p className="small">{covered} of {TOPICS.length} topics</p>
  <dl className="discovery-topics">{topics.map(topic=><div key={topic.label} className={`discovery-topic ${topic.state}`}>
   <dt><span className="discovery-topic-mark" aria-hidden="true">{topic.state==='covered'||topic.state==='unsure'?'✓':''}</span>{topic.label}</dt>
   <dd>{topic.state==='covered'?topic.value:topic.state==='unsure'?'unsure':topic.state==='next'?'asking next':'—'}</dd>
  </div>)}</dl>
  <ResearchCard session={session}/>
 </aside>;
}

function ResearchCard({session}:{session:DiscoverySession|null}){
 if(researched(session))return <section className="discovery-research done" aria-label="Research">
  <strong>Saved as your goal</strong>
  <p>{session!.selected_direction} is now your Career Goal.</p>
  <Link className="btn sm" href="/career-goal">Open Career Goal</Link>
 </section>;
 if(researching(session)){
  const current=RESEARCH_PHASES.findIndex(phase=>phase.stages.includes(session!.stage||''));
  const coverage=session!.location_coverage??[];
  return <section className="discovery-research running" aria-label="Research">
   <strong>Researching · {session!.selected_direction||session!.scope?.area||'your direction'}</strong>
   <p>{session!.status==='waiting'?'Waiting for the service to resume. Research continues automatically.':'Listings are pooled from every place you named. Your goal saves when research finishes.'}</p>
   {coverage.length>0&&<ul className="discovery-coverage" aria-label="Listings analysed by place">{coverage.map(item=><li key={item.location}>{item.location} · <b>{item.listings_analysed}</b></li>)}</ul>}
   <ol className="discovery-phases">{RESEARCH_PHASES.map((phase,index)=><li key={phase.label} className={index<current?'done':index===current||(current<0&&index===0)?'now':undefined} aria-current={index===current?'step':undefined}><i aria-hidden="true"/>{phase.label}</li>)}</ol>
  </section>;
 }
 if(session?.status==='failed')return <section className="discovery-research idle" aria-label="Research"><strong>Research could not finish</strong><p>Choose a direction again to retry. Your answers are kept.</p></section>;
 if(session?.stage==='awaiting_direction')return <section className="discovery-research idle" aria-label="Research"><strong>No research yet</strong><p>Choose a direction to start full research. Pip only did a quick scan to suggest these three.</p></section>;
 return <section className="discovery-research idle" aria-label="Research"><strong>Research starts later</strong><p>Once all seven topics are covered, Pip suggests three directions. Research starts when you choose one.</p></section>;
}

function RestartDialog({busy,error,onCancel,onConfirm}:{busy:boolean;error:string;onCancel:()=>void;onConfirm:()=>void}){
 const id=useId();
 return <div className="discovery-dialog-veil" onKeyDown={event=>{if(event.key==='Escape'&&!busy){event.stopPropagation();onCancel();}}}>
  <div className="discovery-dialog" role="alertdialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`}>
   <h2 id={`${id}-title`}>Start over?</h2>
   <p id={`${id}-text`}>This deletes your chat with Pip and your current saved career goal. You can’t undo this.</p>
   {error&&<p role="alert" className="goal-error">{error}</p>}
   <div className="discovery-dialog-actions"><button type="button" className="btn ghost" autoFocus disabled={busy} onClick={onCancel}>Cancel</button><button type="button" className="btn pri" disabled={busy} onClick={onConfirm}>{busy?'Starting over…':'Delete and start over'}</button></div>
  </div>
 </div>;
}
