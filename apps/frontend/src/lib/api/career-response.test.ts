import {afterEach,expect,it,vi} from 'vitest';
import sample from '../../../tests/fixtures/career-workspace.json';
import {careerApi,CareerApiError,refreshWorkspace,type CareerWorkspace} from './career';
import {careerOperation} from './career-operation';
import {validCareerResponse} from './career-response';

afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
const workspace=()=>structuredClone(sample);

it('accepts the backend-validated canonical workspace and preserves unknown values',async()=>{
 const value=workspace();
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify(value))));
 const result=await careerApi<CareerWorkspace>('/workspace','synthetic');
 expect(result).toEqual(value);
 expect(result.current.goal?.company).toBeNull();
 expect(result.current.goal?.skills[0].required_proficiency).toBeNull();
});

it('preserves valid sub-skills and rejects malformed goal targets before rendering',async()=>{
 const value=workspace();
 const subSkill={item_id:'joins',name:'Joins',canonical_skill_id:null,importance:'essential',competence_target:{level:6}};
 Object.assign(value.current.goal.skills[0],{sub_skills:[subSkill]});
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify(value))));
 const result=await careerApi<CareerWorkspace>('/workspace','synthetic');
 expect(result.current.goal?.skills[0].sub_skills).toEqual([subSkill]);
 subSkill.competence_target.level=11;
 expect(validCareerResponse('/workspace',value)).toBe(false);
});

it.each(['skills','skill-priority','skill-origin','conditions','dates','goal','selection','phase','coverage','unretrieved','null'])('rejects malformed %s before rendering',async(defect)=>{
 const value=workspace();
 if(defect==='skills')Object.assign(value.current.goal,{skills:{name:'PRIVATE malformed'}});
 if(defect==='skill-priority')Object.assign(value.current.goal.skills[0],{priority:'PRIVATE malformed'});
 if(defect==='skill-origin')Object.assign(value.current.goal.skills[0],{origin:'PRIVATE malformed'});
 if(defect==='conditions')Object.assign(value.current.goal,{non_skill_requirements:[{description:'PRIVATE malformed'}]});
 if(defect==='dates')Object.assign(value.current.goal,{job_dates:[{kind:'PRIVATE malformed'}]});
 if(defect==='goal')Object.assign(value.current,{goal:{current:{goal:value.current.goal}}});
 if(defect==='selection')Object.assign(value.current,{selection_version:'1'});
 if(defect==='phase')Object.assign(value,{phase:'PRIVATE malformed'});
 if(defect==='coverage')Object.assign(value,{coverage:{}});
 if(defect==='unretrieved')Object.assign(value,{unretrieved:[{title:'Conversion rates',items:[42]}]});
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify(defect==='null'?null:value))));
 const error=await careerApi('/workspace','synthetic').catch(error=>error);
 if(!(error instanceof CareerApiError))throw new Error('Expected a CareerApiError');
 expect(error.code).toBe('invalid_response');
 expect(error.message).not.toContain('PRIVATE');
});

it('validates dates and AND/OR requirements without flattening their groups',async()=>{
 const value=workspace();
 const requirements=[{requirement_id:'education',category:'qualification',description:'Degree or equivalent experience',
  priority:'required',evidence:'Degree or equivalent experience',group_id:'alternative-1',group_operator:'any',
  minimum_months:null,maximum_months:null,completion_status:'unspecified'}];
 const dates=[{kind:'application_deadline',text:'31 December 2026',evidence:'Apply by 31 December 2026.',date:'2026-12-31'}];
 Object.assign(value.current.goal,{non_skill_requirements:requirements,job_dates:dates});
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify(value))));
 const parsed=await careerApi<CareerWorkspace>('/workspace','synthetic');
 expect(parsed.current?.goal).toMatchObject({non_skill_requirements:requirements,job_dates:dates});
});

it('rejects non-JSON successes and handles null error bodies safely',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(new Response('<html>Gateway</html>'))
  .mockResolvedValueOnce(new Response('null',{status:503})));
 await expect(careerApi('/workspace','synthetic')).rejects.toMatchObject({code:'invalid_response'});
 await expect(careerApi('/workspace','synthetic')).rejects.toBeInstanceOf(CareerApiError);
});

it('validates a completed operation against its originating endpoint without replaying writes',async()=>{
 const fetch=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({operation_id:'a'.repeat(32),status:'running',result:null,retry_after:null})))
  .mockResolvedValueOnce(new Response(JSON.stringify({operation_id:'a'.repeat(32),status:'succeeded',result:{reply:{text:'PRIVATE malformed'}}})));
 vi.stubGlobal('fetch',fetch);vi.useFakeTimers();
 const failure=expect(careerOperation('/workspace/summary','synthetic',{method:'POST'},()=>{})).rejects.toMatchObject({code:'invalid_response'});
 await vi.runAllTimersAsync();await failure;
 expect(fetch).toHaveBeenCalledTimes(2);
 expect(fetch.mock.calls[0][1].method).toBe('POST');expect(fetch.mock.calls[1][1].method).toBeUndefined();
});

it('does not repeatedly reload an unchanged empty workspace',async()=>{
 const previous={...workspace(),session_id:null,revision:0,kind:null,phase:'empty',current:{goal:null,selection_version:0,dependent_results_need_review:false}} as CareerWorkspace;
 const progress={session_id:null,revision:0,goal_id:null,selection_version:0,phase:'empty',research_id:null,activities:[],result_version:null,error:null,retry_after:null};
 const fetch=vi.fn().mockResolvedValue(new Response(JSON.stringify(progress)));vi.stubGlobal('fetch',fetch);
 expect((await refreshWorkspace(previous,'synthetic',new AbortController().signal)).current.goal).toBeNull();
 expect(fetch).toHaveBeenCalledTimes(1);
});

it('validates compact research polling and lazy evidence separately from reports',()=>{
 const path='/goals/goal/opportunity-research';
 expect(validCareerResponse(path+'/progress',{status:'partial',finished:true,result_version:'v1',categories:{interview_intelligence:{status:'failed',error_code:'unavailable'}}})).toBe(true);
 expect(validCareerResponse(path+'/progress',{finished:'true',result_version:'v1',categories:{}})).toBe(false);
 expect(validCareerResponse(path+'/findings/f1/evidence',{finding_id:'f1',quotes:['Synthetic quote'],sources:[]})).toBe(true);
 expect(validCareerResponse(path+'/findings/f1/evidence',{finding_id:'f1',quotes:{text:'PRIVATE malformed'},sources:[]})).toBe(false);
});


it('accepts the full research source catalogue and validates round labels before display',()=>{
 const path='/goals/goal/opportunity-research';
 const finding={finding_id:'f0000000000000001',field:'interview_questions',value:'Explain a transaction.',confidence:'medium',
  evidence_type:'candidate_reported',source_ids:['s1'],scope:'exact',conflict_group:null,last_verified_at:'2026-11-21T08:00:00Z',round_number:2,round_name:'Technical interview'};
 const value={available:true,job_id:'job',career_target_id:'goal',status:'completed',error_code:null,
  sources:Array.from({length:100},(_,i)=>({source_id:`s${i+1}`,platform:'other',url:`https://example.test/${i+1}`,title:'Report'})),
  categories:{interview_intelligence:{status:'completed',findings:[finding],missing_fields:[],warnings:[],error_code:null}}};
 expect(validCareerResponse(path,value)).toBe(true);
 finding.round_number=11;
 expect(validCareerResponse(path,value)).toBe(false);
 finding.round_number=2;
 value.sources[0].url='javascript:alert(1)';
 expect(validCareerResponse(path,value)).toBe(false);
});

it('accepts only one-to-three-word round display titles keyed by reported round number',()=>{
 const path='/goals/goal/opportunity-research';
 const value={available:true,job_id:'job',career_target_id:'goal',status:'completed',error_code:null,categories:{},round_titles:{'2':'Technical interview'}};
 expect(validCareerResponse(path,value)).toBe(true);
 value.round_titles['2']='A long interview round title';
 expect(validCareerResponse(path,value)).toBe(false);
 expect(validCareerResponse(path,{...value,round_titles:{'11':'Interview'}})).toBe(false);
 expect(validCareerResponse(path,{...value,round_titles:{'2':''}})).toBe(false);
});

it('accepts the interview story grouping and rejects malformed rounds',()=>{
 const path='/goals/goal/opportunity-research';
 const story={rounds:[{number:1,title:'Online assessment',summary:'Two coding tasks',happens:['f1'],asks:[],prepare:[]}],general:{happens:[],asks:[],prepare:['f2']},experience:['f3']};
 const value={available:true,job_id:'job',career_target_id:'goal',status:'completed',error_code:null,categories:{},interview_story:story};
 expect(validCareerResponse(path,value)).toBe(true);
 story.rounds[0].number=11;
 expect(validCareerResponse(path,value)).toBe(false);
 story.rounds[0].number=1;
 story.rounds[0].title='';
 expect(validCareerResponse(path,value)).toBe(false);
 story.rounds[0].title='Online assessment';
 const summed={...value,interview_story:{...story,overview:'Four stages · 3-5 weeks',overview_ids:['f2'],rounds:[{...story.rounds[0],tags:['Online','60 min']}]}};
 expect(validCareerResponse(path,summed)).toBe(true);
 expect(validCareerResponse(path,{...summed,interview_story:{...summed.interview_story,rounds:[{...story.rounds[0],tags:['Online','60 min','Video']}]}})).toBe(false);
 expect(validCareerResponse(path,{...summed,interview_story:{...summed.interview_story,overview:''}})).toBe(false);
});

it('accepts round timing, Pip findings and employment type on the opportunity view',()=>{
 const path='/goals/goal/opportunity-research';
 const finding={finding_id:'f1',field:'round_gap',value:'One week',confidence:'medium',evidence_type:'candidate_reported',source_ids:[],scope:'exact',conflict_group:null,last_verified_at:'2026-11-21T08:00:00Z',found_via:'pip'};
 const interview={status:'completed',findings:[finding],missing_fields:[],warnings:[],error_code:null};
 const story={rounds:[{number:1,title:'HR call',summary:null,happens:[],asks:[],prepare:[],duration:'45 minutes',wait:['f1']}],general:{happens:[],asks:[],prepare:[]},experience:[]};
 const value={employment_type:'internship',available:true,job_id:'job',career_target_id:'goal',status:'completed',error_code:null,categories:{interview_intelligence:interview},interview_story:story};
 expect(validCareerResponse(path,value)).toBe(true);
 expect(validCareerResponse(path,{...value,employment_type:'temporary'})).toBe(false);
 expect(validCareerResponse(path,{...value,categories:{interview_intelligence:{...interview,findings:[{...finding,found_via:'chat'}]}}})).toBe(false);
 expect(validCareerResponse(path,{...value,interview_story:{...story,rounds:[{...story.rounds[0],wait:['']}]}})).toBe(false);
});

it('validates interview prep suggestions before display',()=>{
 const path='/goals/goal/interview-prep';
 const item={round_number:1,field:'interview_questions',value:'Why **this team**?',prep:'Read the JD.',basis:'jd_duty',ref_label:'Reporting',source_ids:[]};
 const suggestions={goal_id:'goal',goal_version:3,research_id:null,generated_at:'2026-11-22T08:00:00Z',gaps:[{round_number:null,round_name:null,field:'difficulty',needed:1}],items:[item]};
 expect(validCareerResponse(path,{status:'ready',suggestions})).toBe(true);
 expect(validCareerResponse(path,{status:'missing',suggestions:null})).toBe(true);
 expect(validCareerResponse(path,{status:'pending',suggestions:null})).toBe(false);
 expect(validCareerResponse(path,{status:'ready',suggestions:{...suggestions,items:[{...item,field:'salary'}]}})).toBe(false);
 expect(validCareerResponse(path,{status:'ready',suggestions:{...suggestions,items:[{...item,basis:'guess'}]}})).toBe(false);
});

it('accepts a planned task among Pip action results and rejects unknown kinds',()=>{
 const chat={id:'chat-1',kind:'helper',href:null,title:'Help',created_at:'2026-12-11T08:00:00Z',updated_at:'2026-12-11T08:00:00Z'};
 const answer=(kind:string)=>({reply:'Planned.',destination:null,offer:null,chat,actions:[{kind,status:'done',summary:'Planned SQL practice on Fri 12 Dec.',service:'roadmap'}]});
 expect(validCareerResponse('/pip/route',answer('plan_task'))).toBe(true);
 expect(validCareerResponse('/pip/route',answer('curate_everything'))).toBe(false);
});
