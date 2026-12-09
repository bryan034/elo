import {ProcessingCard,type ProgressTask,type ProgressTaskStatus} from '@/components/ui/processing-card';
import type {DiscoverySession} from '@/lib/api/career';

const STAGE_STEP:Record<string,number>={plan_research:0,search_job_listings:1,assess_job_listings:2,extract_requirements:3,aggregate_requirements:4,generate_career_target:5,career_goal_updated:6};
const STEPS:{id:string;label:string;subtasks:string[]}[]=[
 {id:'plan',label:'Plan the research',subtasks:['Choose search queries','Pick related roles']},
 {id:'find',label:'Find job listings',subtasks:['Search employer job boards']},
 {id:'check',label:'Check listings',subtasks:['Filter relevant listings','Match listings to your direction']},
 {id:'read',label:'Read requirements',subtasks:['Extract skills','Extract responsibilities']},
 {id:'combine',label:'Combine findings',subtasks:['Count skills across listings','Rank the most common skills']},
 {id:'build',label:'Build your career goal',subtasks:['Recommend skills to build','Save your career goal']},
];

export const researchUnderway=(session:DiscoverySession)=>['researching','waiting'].includes(session.status)&&(!!session.selected_direction||(session.stage??'') in STAGE_STEP);

const listings=(count:number)=>`${count} ${count===1?'listing':'listings'} analysed`;
const stepSubtasks=(labels:string[],active:boolean,done:boolean):ProgressTask[]=>labels.map((label,index)=>({id:label,label,status:done?'done':active&&index===0?'running':'pending'}));

export function researchTasks(session:DiscoverySession,pausedDetail?:string):ProgressTask[]{
 const finished=['review','confirmed'].includes(session.status);
 const current=finished?STEPS.length:STAGE_STEP[session.stage??'']??0;
 return STEPS.map((step,index)=>{
  const status:ProgressTaskStatus=index<current?'done':index===current?'running':'pending';
  const coverage=step.id==='find'?session.location_coverage??[]:[];
  const subtasks:ProgressTask[]=coverage.length
   ?coverage.map(item=>({id:item.location,label:`Search ${item.location}`,detail:listings(item.listings_analysed),status:status==='done'||item.listings_analysed>0?'done':status==='running'?'running':'pending'}))
   :stepSubtasks(step.subtasks,status==='running',status==='done');
  return {id:step.id,label:step.label,status,subtasks,detail:status==='running'?pausedDetail:undefined};
 });
}

export function DiscoveryResearchProgress({session,seconds}:{session:DiscoverySession;seconds:number}){
 const paused=session.status==='waiting';
 const area=session.selected_direction||session.scope?.area||'your direction';
 const pausedDetail=paused?`${session.limit_scope==='user'?'Waiting for the AI service to resume':`${session.provider==='compatible'?'The AI service':session.provider||'Research provider'} is rate limiting requests`}. Resuming in ${seconds} seconds.`:undefined;
 return <div className="discovery-progress-card">
  <ProcessingCard dark title={`Researching · ${area}`} tasks={researchTasks(session,pausedDetail)} estimateMinutes={5}
   footer={<p>{paused?'You can leave this page. Pip will resume research automatically.':'You can leave this page while Pip keeps researching. Your goal saves when research finishes.'}</p>}>
   {session.research_round===2&&<p className="discovery-round">Pip is fixing issues from the first pass.</p>}
  </ProcessingCard>
 </div>;
}
