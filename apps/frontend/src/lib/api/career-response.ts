import type { ProgressTask } from '@/components/ui/processing-card';
type Check=(value:unknown)=>boolean;
type RecordValue=Record<string,unknown>;
export const record=(value:unknown):value is RecordValue=>typeof value==='object'&&value!==null&&!Array.isArray(value);
const text:Check=value=>typeof value==='string';
const nonempty:Check=value=>typeof value==='string'&&value.trim().length>0;
const boolean:Check=value=>typeof value==='boolean';
const integer:Check=value=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const positive:Check=value=>integer(value)&&Number(value)>0;
const nullable=(check:Check):Check=>value=>value===null||check(value);
const optional=(check:Check):Check=>value=>value===undefined||check(value);
const oneOf=(...values:unknown[]):Check=>value=>values.includes(value);
const array=(check:Check,max=1000):Check=>value=>Array.isArray(value)&&value.length<=max&&value.every(check);
const strings=array(text);
const shape=(fields:Record<string,Check>):Check=>value=>record(value)&&Object.entries(fields).every(([key,check])=>check(value[key]));
const priority=oneOf('required','preferred','unspecified','conflicting','suggested');
const origin=oneOf('employer','generated_guidance','user_declaration','market_research');
const group=oneOf('all','any');
const subSkill=shape({item_id:nonempty,name:nonempty,canonical_skill_id:nullable(nonempty),
 importance:oneOf('essential','important','supporting'),
 weight:optional(nullable(value=>typeof value==='number'&&value>=0&&value<=1)),
 competence_target:optional(nullable(shape({level:value=>positive(value)&&Number(value)<=10,explanation:optional(text)}))),
});
const skill=shape({name:nonempty,category:nonempty,priority,origin,
 importance_points:optional(nullable(oneOf(1,2,3))),
 item_id:optional(nullable(text)),skill_id:optional(nullable(text)),group_id:optional(nullable(text)),group_operator:optional(group),
 evidence:optional(nullable(text)),context:optional(nullable(text)),priority_evidence:optional(nullable(text)),priority_origin:optional(nullable(origin)),
 source_urls:optional(strings),required_proficiency:optional(nullable(oneOf('beginner','intermediate','advanced','expert'))),
 required_experience_months:optional(nullable(integer)),centrality:optional(nullable(oneOf('core','supporting','peripheral'))),sub_skills:optional(array(subSkill)),
});
const condition=shape({requirement_id:nonempty,category:oneOf('qualification','experience','eligibility','location','work_condition','other'),
 description:nonempty,priority,evidence:text,group_id:nullable(text),group_operator:group,
 origin:optional(origin),source_urls:optional(strings),minimum_months:optional(nullable(integer)),maximum_months:optional(nullable(integer)),
 completion_status:optional(oneOf('completed','in_progress','unspecified')),
});
const jobDate=shape({kind:oneOf('application_deadline','interview','job_start'),text:nonempty,evidence:nonempty,date:nullable(text)});
const employment=oneOf('internship','full_time','part_time','contract','unknown');
const goal=shape({_id:nonempty,version:positive,role:nonempty,field:nonempty,target_type:oneOf('specific_job','career_exploration'),
 company:nullable(text),location:nullable(text),seniority_level:nullable(text),job_url:nullable(text),
 employment_type:optional(employment),
 skills:array(skill,200),non_skill_requirements:optional(array(condition,100)),responsibilities:optional(array(text,20)),
 job_dates:optional(array(jobDate,8)),summary:optional(nullable(text)),interests:strings,preferences:strings,
 readiness:oneOf('pending','ready'),requirements_need_review:optional(boolean),
 exploration_draft_id:nullable(text),exploration_draft_version:nullable(positive),
});
const skillGroups:Check=value=>record(value)&&Object.values(value).every(text);
const allowance=shape({monthly_limit:positive,used:integer,resets_at:text});
const current=shape({goal:nullable(goal),selection_version:integer,dependent_results_need_review:boolean,skill_groups:optional(skillGroups),goal_allowance:optional(nullable(allowance))});
const phase=oneOf('empty','exploring','research_pending','researching','waiting_quota','research_failed','ready');
const retryAfter=optional(nullable(integer));
const errorFields={error:nullable(text),error_code:optional(nullable(text)),retry_after:retryAfter,
 limit_scope:optional(nullable(oneOf('user','provider'))),provider:optional(nullable(text))};
const coverage=shape({platform:text,status:text,useful_sources:optional(nullable(integer)),target_sources:optional(nullable(integer))});
const taskStatus=oneOf('pending','running','done','failed');
const taskDetail=optional(nullable(text));
function progressTask(value:unknown,depth:number):value is ProgressTask{
 return depth<=4&&record(value)&&nonempty(value.id)&&nonempty(value.label)&&taskStatus(value.status)&&
  taskDetail(value.detail)&&(value.subtasks===undefined||array(task=>progressTask(task,depth+1),200)(value.subtasks));
}
export function progressTasks(value:unknown):value is ProgressTask[]{
 return array(task=>progressTask(task,0),200)(value);
}
const tasks=optional(progressTasks);
const unretrieved=optional(array(shape({title:value=>typeof value==='string'&&value.length<=120,items:array(text,200)}),12));
const workspace=shape({tasks,unretrieved,session_id:nullable(text),revision:integer,kind:nullable(oneOf('jd','exploration')),phase,current,
 research_id:nullable(text),research_version:nullable(positive),coverage:array(coverage,6),activities:optional(strings),
 exploration_id:nullable(text),edit_question:optional(nullable(text)),...errorFields});
const progress=shape({tasks,unretrieved,session_id:nullable(text),revision:integer,goal_id:nullable(text),selection_version:integer,phase,
 research_id:nullable(text),activities:strings,result_version:nullable(text),edit_question:optional(nullable(text)),...errorFields});
const operation=shape({tasks,operation_id:value=>typeof value==='string'&&/^[0-9a-f]{32}$/.test(value),
 status:oneOf('running','repairing','waiting_quota','succeeded'),activities:optional(strings),retry_after:retryAfter,
 result:nullable(value=>record(value)),
});
const reply=shape({reply:nonempty});
const chat:Check=value=>reply(value)&&record(value)&&
 (value.workspace===undefined||value.workspace===null||workspace(value.workspace))&&
 (value.proposed_skills===undefined||value.proposed_skills===null||array(skill,60)(value.proposed_skills));
const finding=shape({finding_id:nonempty,field:nonempty,value:nonempty,confidence:oneOf('high','medium','low','insufficient_evidence'),
 evidence_type:oneOf('official','candidate_reported','third_party','inferred'),source_ids:strings,scope:text,conflict_group:nullable(text),last_verified_at:text,
 round_number:optional(nullable(value=>positive(value)&&Number(value)<=10)),round_name:optional(nullable(nonempty)),found_via:optional(oneOf('research','pip'))});
const category=shape({status:oneOf('pending','running','completed','partial','failed','not_applicable'),findings:array(finding,20),
 missing_fields:strings,warnings:strings,error_code:nullable(text)});
const categories:Check=value=>record(value)&&Object.entries(value).every(([key,item])=>
 ['interview_intelligence','internship_insights','career_progression','conversion_outcomes','company_intelligence'].includes(key)&&category(item));
const httpUrl:Check=value=>{
 if(typeof value!=='string')return false;
 try{return ['http:','https:'].includes(new URL(value).protocol);}catch{return false;}
};
const source=shape({source_id:nonempty,platform:nonempty,url:httpUrl,title:nullable(text)});
const researchProgress=shape({status:text,finished:boolean,result_version:nullable(text),categories:value=>record(value)&&
 Object.values(value).every(shape({status:text,error_code:nullable(text)}))});
const beats={happens:array(nonempty,20),asks:array(nonempty,20),prepare:array(nonempty,20)};
const story=shape({overview:optional(nullable(nonempty)),overview_ids:optional(array(nonempty,20)),rounds:array(shape({...beats,number:value=>positive(value)&&Number(value)<=10,title:nonempty,summary:nullable(nonempty),tags:optional(array(nonempty,2)),duration:optional(nullable(text)),wait:optional(array(nonempty,20))}),10),
 general:shape(beats),experience:array(nonempty,20)});
const evidence=shape({finding_id:nonempty,quotes:strings,sources:array(source,30)});
const research=shape({employment_type:optional(employment),available:boolean,job_id:nullable(text),career_target_id:nonempty,status:oneOf('pending','running','partial','completed','failed'),
 finished:optional(boolean),research_id:optional(nullable(text)),categories,sources:optional(array(source,100)),error_code:nullable(text),
 round_titles:optional(value=>record(value)&&Object.entries(value).every(([key,title])=>/^(?:[1-9]|10)$/.test(key)&&typeof title==='string'&&title.trim().length>0&&title.length<=80&&title.trim().split(/\s+/).length<=3)),
 interview_story:optional(story),
 summary:optional(shape({overview_refs:strings,key_takeaway_refs:strings,consideration_refs:strings})),retry_after:retryAfter});

const gapField=oneOf('interview_questions','preparation_topics','recruitment_stages','application_timeline','difficulty','round_duration','round_gap');
const prepRound=nullable(positive);
const suggestion=shape({round_number:prepRound,field:gapField,value:nonempty,prep:nullable(text),basis:nullable(oneOf('jd_skill','jd_duty','similar_interview')),ref_label:nullable(text),source_ids:strings});
const gap=shape({round_number:prepRound,round_name:nullable(text),field:gapField,needed:integer});
const interviewPrep=shape({status:oneOf('ready','researching','missing'),suggestions:nullable(shape({goal_id:nonempty,goal_version:positive,research_id:nullable(text),
 generated_at:text,gaps:array(gap,200),items:array(suggestion,200)}))});

export const careerPreview=shape({kind:oneOf('url','document'),text:value=>nonempty(value)&&Array.from(value as string).length<=20_000,
 source_name:nonempty,source_url:optional(nullable(text)),notices:strings});

const pipTarget=oneOf('dashboard','career_goal','interview_preparation','about_the_role','skills_profile','roadmap','jobs','chats_socials','expert_matches','expert_connections','expert_messages','expert_coffee','expert_saved','expert_application','expert_inbox','network_premium','calendar','profile','settings','billing','upgrade_premium','career_goal_chat','career_discovery_chat','roadmap_adviser_chat','job_description','getting_started','profile_edit','buy_week','roadmap_settings','reviews');
const localHref:Check=value=>typeof value==='string'&&value.startsWith('/')&&!value.startsWith('//');
const pipPlace=shape({kind:oneOf('chat','page'),target:pipTarget,href:localHref,label:nonempty});
const pipDestination=nullable(pipPlace);
const pipOffer=shape({text:nonempty,action:shape({label:nonempty,destination:pipPlace,handoff:nullable(nonempty)})});
const timestamp:Check=value=>typeof value==='string'&&!Number.isNaN(Date.parse(value));
const pipChatFields={id:nonempty,kind:oneOf('helper','skill','roadmap','goal','goal_refine','discovery','cv_review','quiz','task'),href:nullable(localHref),title:nonempty,created_at:timestamp,updated_at:timestamp};
const pipChatSummary=shape(pipChatFields);
const pipActionResultFields={
 kind:oneOf('add_task','plan_task','move_task','remove_task','complete_task','skip_task','application_status'),
 status:oneOf('done','failed'),summary:text,service:oneOf('roadmap','jobs'),
};
const pipActionResultShape=shape(pipActionResultFields);
const pipActionResult:Check=value=>record(value)&&Object.keys(value).length===Object.keys(pipActionResultFields).length&&pipActionResultShape(value);
const pipRoute=shape({reply:nonempty,destination:pipDestination,offer:nullable(pipOffer),chat:pipChatSummary,actions:optional(array(pipActionResult))});
const pipChats=shape({chats:array(pipChatSummary,50)});
const pipChat=shape({...pipChatFields,messages:array(shape({id:nonempty,role:oneOf('user','pip'),content:text,destination:pipDestination,created_at:timestamp}))});
export function validCareerResponse(path:string,value:unknown):boolean{
 const route=path.split('?')[0];
 if(route.startsWith('/workspace/operations/'))return operation(value);
 const asyncRoute=['/workspace/jd','/workspace/summary','/workspace/messages','/workspace/direction'].includes(route);
 if(asyncRoute&&record(value)&&'operation_id' in value)return operation(value);
 if(['/workspace','/workspace/jd','/workspace/retry','/workspace/direction','/workspace/review'].includes(route))return workspace(value);
 if(route==='/workspace/progress')return progress(value);
 if(route==='/workspace/summary')return reply(value);
 if(route==='/workspace/messages')return chat(value);
 if(route==='/goals/current')return current(value);
 if(/^\/goals\/[^/]+\/opportunity-research$/.test(route))return research(value);
 if(/^\/goals\/[^/]+\/interview-prep$/.test(route))return interviewPrep(value);
 if(/^\/goals\/[^/]+\/opportunity-research\/progress$/.test(route))return researchProgress(value);
 if(/^\/goals\/[^/]+\/opportunity-research\/findings\/[^/]+\/evidence$/.test(route))return evidence(value);
 if(route==='/explorations/cv/document')return careerPreview(value);
 if(route==='/pip/route')return pipRoute(value);
 if(route==='/pip/chats')return pipChats(value);
 if(route==='/pip/records')return pipChatSummary(value);
 if(/^\/pip\/chats\/[^/]+$/.test(route))return pipChat(value);
 return true;
}
