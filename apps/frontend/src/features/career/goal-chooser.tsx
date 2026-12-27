"use client";
import {usePhoneLayout} from '@/components/ui/use-phone-layout';
import Link from 'next/link';
import {useId,type ReactNode} from 'react';
import {PipAvatar} from '@/components/ui/pip-chat';
import {upgradeInstead,useGoalLimited} from './goal-limit';
import '@/styles/career-routes.css';

export const JD_ROUTE='/career-goal/job-description';
export const DISCOVERY_ROUTE='/career-goal/discovery';

function RouteCard({href,title,text,preview,mint=false,limited}:{href:string;title:string;text:string;preview:ReactNode;mint?:boolean;limited:boolean}){
 const id=useId();
 return <Link className="route-card" href={href} onClick={upgradeInstead(limited)} aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`}>
  <span className="route-card-copy"><span id={`${id}-title`} className="route-card-title">{title}</span><span id={`${id}-text`} className="route-card-text">{text}</span></span>
  <span className={`route-card-stage${mint?' mint':''}`} aria-hidden="true">{preview}</span>
 </Link>;
}

const jdPreview=<span className="route-mini">
 <span className="route-mini-tabs"><span className="on">Paste description</span><span>Job URL</span><span>Upload</span></span>
 <span className="route-mini-lines"><i style={{width:'82%'}}/><i style={{width:'64%'}}/><i style={{width:'90%'}}/><i style={{width:'48%'}}/></span>
</span>;

const chatPreview=<span className="route-minichat">
 <span className="route-minichat-row"><span className="route-minichat-pip"><PipAvatar/></span><span className="route-minichat-bubble">What kind of work do you enjoy most?</span></span>
 <span className="route-minichat-row user"><span className="route-minichat-bubble">Building things people actually use</span></span>
 <span className="route-minichat-row"><span className="route-minichat-pip"><PipAvatar/></span><span className="route-minichat-bubble">Nice. Do you prefer the building or deciding what to build?</span></span>
</span>;

export function GoalChooser({replacing=false}:{replacing?:boolean}){
 const limited=useGoalLimited();
 const phone=usePhoneLayout();
 return <section className="page on goal-chooser" aria-labelledby="goal-chooser-title">
  {replacing&&<div className="goal-return"><Link href="/career-goal">← Back to saved goal</Link><p className="small">Your current goal stays saved until a new one replaces it.</p></div>}
  <header className="goal-chooser-head">
   <h1 id="goal-chooser-title">Where are you headed?</h1>
   <p>Your goal shapes your evaluation, roadmap and job matches. Start from a real opening or work it out with Pip.</p>
  </header>
  <div className="route-cards" data-tour="career-goal">
   <RouteCard href={replacing?`${JD_ROUTE}?new=1`:JD_ROUTE} title="I have a specific job to apply for" text={phone?"Paste a job description, link or file.":"Bring one job description. Pip extracts the role and its requirements so we can measure your gap against it."} preview={jdPreview} limited={limited}/>
   <RouteCard href={DISCOVERY_ROUTE} mint title="I’m still exploring" text={phone?"Find a role with Pip.":"Not sure yet? Chat with Pip about what you enjoy. We’ll narrow it to one direction together."} preview={chatPreview} limited={limited}/>
  </div>
 </section>;
}
