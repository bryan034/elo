import type { UnretrievedSection } from '@/components/ui/unretrieved-dialog';
import type { ProgressTask } from '@/components/ui/processing-card';
import type { WorkspaceService } from '@/lib/workspace-events';
import { browserRequest } from './browser-request';
import { ApiError } from './profile';
import {careerPreview,progressTasks,record,validCareerResponse} from './career-response';
import {promptUpgrade,type MonthlyAllowance} from './premium';
export type CareerPreview = { kind: 'url' | 'document'; text: string; source_name: string; source_url?: string | null; notices: string[] };
export async function importCareer(path: 'url' | 'document', body: string | FormData, token: string, signal: AbortSignal): Promise<CareerPreview> {
 const response = await fetch(`/api/v1/career/imports/${path}`, browserRequest({
  method: 'POST', body, signal, cache: 'no-store',
  headers: { ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}) },
 }, token));
 const result = await response.json().catch(() => ({}));
 if (!response.ok) {
  if (response.status === 401) window.dispatchEvent(new CustomEvent('elo:expired', { detail: token }));
  const error = new CareerApiError(record(result)&&typeof result.detail === 'string' ? result.detail : response.status === 413 ? 'This file is too big. Choose one under 2 MB.' : 'Oops! URL does not work, try pasting the job description or uploading it as a document!', response.status, record(result)&&typeof result.code === 'string' ? result.code : undefined);
  promptUpgrade(error,'career');
  throw error;
 }
 if (!careerPreview(result))
  throw new Error('Oops! URL does not work, try pasting the job description or uploading it as a document!');
 return result;
}

export type RoleSuggestion = { role: string; field: string; rationale: string; uncertainty: string };
export type GoalDraft = {
 _id: string; version: number; answers: Record<string,{status:string;value:string|null}>;
 turns: { question: string; answer: {status:string;value:string|null}; reply: string }[];
 interests: string[]; preferences: string[]; suggestions: RoleSuggestion[];
 total_turns?:number;focus?:string|null;agent_question?:string|null;
 next_question: string | null; question_text: string | null; context_complete: boolean;
 cv: {mode:'none'|'temporary'|'saved';filename:string|null;cv_id:string|null;version:number|null;extraction_version:string|null};
};
export type DiscoveryEvidence={research_id:string;selected_area:string;related_roles:string[];specificity:'field'|'role_area'|'specialisation';listings_analysed:number;employers_analysed:number;coverage:'good'|'limited'|'insufficient';source_ids:string[];researched_at:string};
export type SkillChange={item_id?:string|null;name:string;change:'added'|'edited'|'removed';fields:string[];from_version?:number|null;to_version?:number|null};
export type GoalChange={version:number;target_revision:number;at:string;kind:'new_target'|'refinement'|'research'|'migration';source:'jd'|'review'|'chat'|'direction'|'discovery'|'research'|'migration'|'sample';fields:string[];skills:SkillChange[];skills_omitted:number};
export type SavedGoal = {job_dates?:JobDate[];discovery?:DiscoveryEvidence|null; _id:string; version:number; target_revision?:number; changes?:GoalChange[]; target_type:'specific_job'|'career_exploration';role:string;field:string;
 employment_type?:'internship'|'full_time'|'part_time'|'contract'|'unknown';company:string|null;location:string|null;seniority_level:string|null;job_url:string|null;
 summary?:string|null;responsibilities?:string[];non_skill_requirements?:ReviewCondition[];
 skills:ReviewSkill[];interests:string[];preferences:string[];readiness:'pending'|'ready';
 source_review_id?:string|null;source_review_version?:number|null;requirements_need_review?:boolean; exploration_draft_id:string|null;exploration_draft_version:number|null };
export type CurrentGoal = {skill_groups?:Record<string,string>;review_selection?:{id:string;version:number}|null;selection_version:number;goal:SavedGoal|null;dependent_results_need_review:boolean;goal_allowance?:MonthlyAllowance|null};
export type CareerContext = {cvs:{id:string;filename:string;status:string;version:number;extraction_version:string}[];cv_service_available:boolean;ai_available:boolean};
export class CareerApiError extends ApiError {
 retryAt:number|null;
 constructor(message:string,status:number,public code?:string,retryAfter?:number,public operationId?:string,public tasks?:ProgressTask[]){
  super(message,status);this.retryAt=typeof retryAfter==='number'&&Number.isFinite(retryAfter)&&retryAfter>0?Date.now()+retryAfter*1000:null;
 }
}
export async function careerApi<T>(path:string,token:string, options:RequestInit={}):Promise<T>{
 const response=await fetch(`/api/v1/career${path}`,browserRequest({
  ...options,cache:'no-store',headers:{...(typeof options.body==='string'?{'Content-Type':'application/json'}:{}),...options.headers},
 }, token));
 if(response.status===204)return undefined as T;
 const body:unknown=await response.json().catch(()=>null);
 if(!response.ok){
  if(response.status===401)window.dispatchEvent(new CustomEvent('elo:expired',{detail:token}));
  const error=record(body)?body:{};
  const failure=new CareerApiError(typeof error.detail==='string'?error.detail:'We couldn’t load your career goal. Try again.',response.status,typeof error.code==='string'?error.code:undefined,typeof error.retry_after==='number'?error.retry_after:undefined,typeof error.operation_id==='string'?error.operation_id:undefined,progressTasks(error.tasks)?error.tasks:undefined);
  promptUpgrade(failure,'career');
  throw failure;
 }
 assertCareerResponse(path,body);
 return body as T;
}
export function assertCareerResponse(path:string,body:unknown):void{
 if(!validCareerResponse(path,body))throw new CareerApiError('Something went wrong loading this. Try again.',502,'invalid_response');
}
export async function importExplorationCV(file:File,token:string,signal:AbortSignal):Promise<CareerPreview>{
 const body=new FormData();body.set('file',file);
 return careerApi<CareerPreview>('/explorations/cv/document',token,{method:'POST',body,signal});
}

export type LearningItem={item_id:string;name:string;importance:'high'|'medium'|'low';importance_origin:'stated'|'inferred';reason:string;evidence?:string|null;source_urls:string[]};
export type TargetExample={text:string;source_url?:string|null};
export type ExpectationExample={name:string;source_url?:string|null};
export type SkillExpectation={depth:string;examples:ExpectationExample[];research_id:string;written_at:string};
export type CompetenceTarget={level:number;tier?:'core'|'supporting'|'peripheral'|null;basis:'job_description'|'research'|'inferred';explanation:string;employer_demand?:string|null;reported_examples?:TargetExample[];rating_reason?:string|null;source_urls:string[]};
export type SubSkillImportance='essential'|'important'|'supporting';
export type GoalSubSkill={
 item_id:string; name:string; canonical_skill_id:string|null; importance:SubSkillImportance; weight?:number|null;
 competence_target?:(Pick<CompetenceTarget,'level'>&Partial<Omit<CompetenceTarget,'level'>>)|null;
};
export type ReviewSkill={sub_skills?:GoalSubSkill[];version?:number|null;competence_target?:CompetenceTarget|null;expectation?:SkillExpectation|null;learning_items?:LearningItem[];canonical_skill_id?:string|null;skill_registry_version?:string;item_id?:string|null;skill_id?:string|null;group_id?:string|null;group_operator?:'all'|'any';correction?:'extracted'|'user';source_urls?:string[];name:string;category:string;priority:'required'|'preferred'|'unspecified'|'conflicting'|'suggested';importance_points?:number|null;priority_evidence?:string|null;priority_origin?:'employer'|'generated_guidance'|'user_declaration'|'market_research'|null;required_proficiency?:string|null;required_experience_months?:number|null;centrality?:'core'|'supporting'|'peripheral'|null;context?:string|null;evidence?:string|null;origin:'employer'|'generated_guidance'|'user_declaration'|'market_research'};
export type ReviewCondition={requirement_id:string;category:string;description:string;priority:string;priority_evidence?:string|null;priority_origin?:'employer'|'generated_guidance'|'user_declaration'|'market_research'|null;evidence:string;group_id:string|null;group_operator:'all'|'any';origin?:'employer'|'generated_guidance'|'user_declaration'|'market_research';correction?:'extracted'|'user';source_urls?:string[];minimum_months?:number|null;maximum_months?:number|null;completion_status?:'completed'|'in_progress'|'unspecified'};
export type JobDate={kind:'application_deadline'|'interview'|'job_start';text:string;evidence:string;date:string|null};
export type JDExtraction={job_dates?:JobDate[];role:string|null;field:string|null;employment_type?:'internship'|'full_time'|'part_time'|'contract'|'unknown';company:string|null;location:string|null;seniority_level:string|null;job_url:string|null;
 summary:string|null;responsibilities:string[];non_skill_requirements:ReviewCondition[];skills:ReviewSkill[]};
export type SavedReview={current:{goal:SavedGoal}};
export type JDReview=SavedReview&{turns:{message:string;reply:string}[];proposals:ReviewSkill[]|null};

export type ResearchSource={source_id:string;platform:string;url:string;title:string|null;evidence?:string|null;retrieved_at?:string|null;published_date:string|null;reported_date:string|null;role_match:string;reliability:string;report_group:string|null};
export type InterviewTopic={canonical_skill_id?:string|null;skill_registry_version?:string;evidence_origin?:'source_excerpt'|'attributed_summary';summary_id?:string|null;skill_id:string|null;name:string;category:string;interview_stage:string|null;assessment_type:string|null;difficulty:string;question_patterns:string[];independent_report_count:number;source_ids:string[]};
export type ResearchCoverage={platform:string;status:string;round?:number;useful_sources?:number|null;target_sources?:number|null;limit_reached?:boolean};

export type CareerWorkspace={unretrieved?:UnretrievedSection[];tasks?:ProgressTask[];activities?:string[];session_id:string|null;revision:number;kind:'jd'|'exploration'|null;phase:string;current:CurrentGoal;research_id:string|null;research_version:number|null;coverage:ResearchCoverage[];edit_question?:string|null;error_code?:string|null;error:string|null;limit_scope?:'user'|'provider'|null;provider?:string|null;retry_after:number|null;exploration_id:string|null};

export type AssessmentStatus={status:'no_cv'|'not_evaluated'|'evaluated'|'unavailable';cv_uploaded:boolean|null;skills_evaluated:boolean|null};

export type IntelligenceCategory='interview_intelligence'|'internship_insights'|'career_progression'|'conversion_outcomes'|'company_intelligence';
export type IntelligenceFinding={finding_id:string;field:string;value:string;confidence:'high'|'medium'|'low'|'insufficient_evidence';evidence_type:'official'|'candidate_reported'|'third_party'|'inferred';source_ids:string[];quotes?:string[];scope:string;conflict_group:string|null;last_verified_at:string;round_number?:number|null;round_name?:string|null;found_via?:'research'|'pip'};
export type ResearchOutcome='findings_found'|'no_relevant_sources'|'information_not_found'|'validation_failed'|'provider_failed';
export type IntelligenceResult={source_ids?:string[];outcome?:ResearchOutcome|null;status:'pending'|'running'|'completed'|'partial'|'failed'|'not_applicable';findings:IntelligenceFinding[];missing_fields:string[];warnings:string[];error_code:string|null;researched_at:string|null;expires_at:string|null;searches:number;model_calls:number;latency_ms:number;estimated_cost_usd:number|null};
export type IntelligenceSummary={overview_refs:string[];key_takeaway_refs:string[];consideration_refs:string[]};
export type OpportunityAvailabilityIssue='research_disabled'|'reasoning_disabled'|'model_not_configured'|'search_not_configured';
export type SavedQuestionResearch={research_id:string;research_version:number;focus:string;findings:IntelligenceFinding[];sources:ResearchSource[];updated_at:string};
export type StoryBeats={happens:string[];asks:string[];prepare:string[]};
export type StoryRound=StoryBeats&{number:number;title:string;summary:string|null;tags?:string[];duration?:string|null;wait?:string[]};
export type InterviewStory={overview?:string|null;overview_ids?:string[];rounds:StoryRound[];general:StoryBeats;experience:string[]};
export type EmploymentType='internship'|'full_time'|'part_time'|'contract'|'unknown';
export type OpportunityView={employment_type?:EmploymentType;available:boolean;availability_issues?:OpportunityAvailabilityIssue[];job_id:string|null;career_target_id:string;status:'pending'|'running'|'partial'|'completed'|'failed';finished?:boolean;historical?:boolean;question_research?:SavedQuestionResearch[];categories:Partial<Record<IntelligenceCategory,IntelligenceResult>>;sources?:ResearchSource[];round_titles?:Record<string,string>;interview_story?:InterviewStory;summary?:IntelligenceSummary;research_id?:string|null;research_version?:number|null;updated_at?:string|null;error_code:string|null;retry_after?:number|null};
export type GapField='interview_questions'|'preparation_topics'|'recruitment_stages'|'application_timeline'|'difficulty'|'round_duration'|'round_gap';
export type InterviewGap={round_number:number|null;round_name:string|null;field:GapField;needed:number};
export type InterviewSuggestion={round_number:number|null;field:GapField;value:string;prep:string|null;basis:'jd_skill'|'jd_duty'|'similar_interview'|null;ref_label:string|null;source_ids:string[]};
export type InterviewSuggestions={goal_id:string;goal_version:number;research_id:string|null;generated_at:string;gaps:InterviewGap[];items:InterviewSuggestion[]};
export type RoleSummaryView={status:'ready'|'missing';summary:{goal_version:number;cards:{card_id:'eligibility'|'work';bullets:{text:string;refs:string[]}[]}[]}|null};
export type InterviewPrepView={status:'ready'|'researching'|'missing';suggestions:InterviewSuggestions|null};

export type Citations=number[];
export type BriefReport={text:string;citations:Citations};
export type BriefSource={index:number;title:string;domain:string;url:string};
type BriefBase={researchedAt:string;sourceCount:number;summary:string;notFound:string[];sources:BriefSource[]};
export type Tone='positive'|'mixed'|'negative';
export type RoleBrief=BriefBase&{
 facts:{label:string;value:string;note:string|null;citations:Citations}[];
 duties:string[];
 topics:{id:string;title:string;tone:Tone;takeaway:string;estimated:boolean;conflicting:boolean;reports:BriefReport[]}[];
 pay:{label:string;value:string;caveat:string|null;citations:Citations}[]};
export type InterviewBrief=BriefBase&{
 process:{step:number;title:string;when:string|null;detail:string|null;citations:Citations}[];
 difficulty:{level:'easy'|'average'|'difficult';estimated:boolean;reason:string}|null;
 questions:{question:string;prep:string;estimated:boolean}[];
 candidateReports:{askedAbout:{label:string;citations:Citations}[];situational:BriefReport|null;tone:BriefReport|null;reports:BriefReport[]}};
export type BriefView<T>={status:'ready'|'missing'|'researching';brief:T|null};

export type WorkspaceProgress=Pick<CareerWorkspace,'session_id'|'phase'|'revision'|'tasks'|'activities'|'error'|'error_code'|'retry_after'|'limit_scope'|'provider'|'research_id'|'edit_question'|'unretrieved'>&{goal_id:string|null;selection_version:number;result_version:string|null;categories?:Partial<Record<IntelligenceCategory,{status:IntelligenceResult['status'];error_code:string|null}>>};
export async function refreshWorkspace(previous:CareerWorkspace,token:string,signal:AbortSignal):Promise<CareerWorkspace>{
 const progress=await careerApi<WorkspaceProgress>('/workspace/progress',token,{signal});
 if(progress.session_id!==previous.session_id||progress.goal_id!==(previous.current.goal?._id??null)||progress.revision!==(previous.current.goal?.version??0)||progress.selection_version!==previous.current.selection_version||progress.research_id!==previous.research_id)
  return careerApi<CareerWorkspace>('/workspace',token,{signal});
 return {...previous,...progress,unretrieved:progress.unretrieved??[]};
}

export function deleteCareerGoal(token: string, goalId: string, selectionVersion: number, key: string) {
 return careerApi<CurrentGoal>('/goals/current', token, {method: 'DELETE', headers: {'Idempotency-Key': key},
  body: JSON.stringify({goal_id: goalId, expected_selection_version: selectionVersion})});
}

export type DiscoveryAnswer={status:'unanswered'|'known'|'unsure'|'skipped';value:string|null;evidence:string|null};
export type DiscoveryTopic='field'|'role_family_or_work'|'interest'|'other_interests'|'career_stage'|'location'|'avoided_activities'|'work_preferences'|'skill_ambiguity';
export type DiscoveryUnderstanding=Record<DiscoveryTopic,DiscoveryAnswer>;
export type DiscoveryScope={field:string;area:string;specificity:'field'|'role_area'|'specialisation';career_stage:'internship'|'entry_level'|'experienced'|'unspecified';location:string|null;locations?:string[]};
export type DiscoveryDirection={area:string;explanation:string;typical_work:string;difference:string};
export type DiscoveryDecision={understanding?:DiscoveryUnderstanding;action:string;scope:DiscoveryScope|null;question:string|null;reply:string;recommendations:DiscoveryDirection[]};
export type LocationCoverage={location:string;listings_analysed:number};
export type DiscoverySession={id:string;version:number;status:'conversation'|'researching'|'waiting'|'failed'|'review'|'confirmed';stage:string|null;
 decision:DiscoveryDecision|null;scope:DiscoveryScope|null;messages?:{role:'user'|'assistant';content:string}[];
 directions?:DiscoveryDirection[];directions_message_index?:number|null;selected_direction?:string|null;location_coverage?:LocationCoverage[];research_round?:number;
 related_roles:string[];sources:ResearchSource[];warnings:string[];listings_analysed:number;employers_analysed:number;coverage:string|null;
 error_code:string|null;limit_scope:string|null;provider:string|null;retry_after:number|null};
export type DiscoveryView={available:boolean;session:DiscoverySession|null;introduction?:string};

export type PipTarget='dashboard'|'career_goal'|'interview_preparation'|'about_the_role'|'skills_profile'|'roadmap'|'jobs'|'chats_socials'|'expert_matches'|'expert_connections'|'expert_messages'|'expert_coffee'|'expert_saved'|'expert_application'|'expert_inbox'|'network_premium'|'calendar'|'profile'|'settings'|'billing'|'upgrade_premium'|'career_goal_chat'|'career_discovery_chat'|'roadmap_adviser_chat'|'job_description'|'profile_edit'|'buy_week'|'roadmap_settings'|'reviews';
export type PipDestination={kind:'chat'|'page';target:PipTarget;href:string;label:string};
export type PipChatKind='helper'|'skill'|'roadmap'|'goal'|'goal_refine'|'discovery'|'cv_review'|'quiz'|'task';
export type PipChatRecord={kind:Exclude<PipChatKind,'helper'>;subject?:string|null;title:string;messages?:{role:'user'|'pip';content:string}[]};
export type PipChatSummary={id:string;kind:PipChatKind;href:string|null;title:string;created_at:string;updated_at:string};
export type PipChatMessage={id:string;role:'user'|'pip';content:string;destination:PipDestination|null;created_at:string};
export type PipChat=PipChatSummary&{messages:PipChatMessage[]};
export type PipAction={label:string;destination:PipDestination;handoff:string|null};
export type PipOffer={text:string;action:PipAction};
export type PipActionResult={
 kind:'add_task'|'plan_task'|'move_task'|'remove_task'|'complete_task'|'skip_task'|'application_status';
 status:'done'|'failed';summary:string;service:WorkspaceService;
};
export type PipRoute={reply:string;destination:PipDestination|null;offer:PipOffer|null;chat:PipChatSummary;actions:PipActionResult[]};
export type PipPage={path?:string;time_zone?:string;turn_id?:string};
export async function routePipMessage(message:string,token:string,signal?:AbortSignal,chatId?:string,page?:PipPage):Promise<PipRoute>{
 const answer=await careerApi<Omit<PipRoute,'actions'>&Partial<Pick<PipRoute,'actions'>>>('/pip/route',token,{method:'POST',body:JSON.stringify({message,chat_id:chatId??null,...page}),signal});
 return {...answer,actions:answer.actions??[]};
}
export function savePipChatRecord(record:PipChatRecord,token:string):Promise<PipChatSummary>{
 return careerApi<PipChatSummary>('/pip/records',token,{method:'PUT',body:JSON.stringify(record)});
}
export async function listPipChats(token:string,signal?:AbortSignal):Promise<PipChatSummary[]>{
 return (await careerApi<{chats:PipChatSummary[]}>('/pip/chats',token,{signal})).chats;
}
export function readPipChat(chatId:string,token:string,signal?:AbortSignal):Promise<PipChat>{
 return careerApi<PipChat>(`/pip/chats/${encodeURIComponent(chatId)}`,token,{signal});
}
export async function deletePipChat(chatId:string,token:string):Promise<void>{
 await careerApi<void>(`/pip/chats/${encodeURIComponent(chatId)}`,token,{method:'DELETE'});
}
export function isGoalLimit(cause: unknown): cause is CareerApiError {
 return cause instanceof CareerApiError && cause.code === 'career_monthly_allowance';
}
