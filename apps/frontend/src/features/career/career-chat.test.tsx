import {useState} from 'react';
import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {beforeEach,describe,expect,it,vi} from 'vitest';
import {CareerChat} from './career-chat';
import {CareerSessionProvider,useCareerSession} from './career-session';
import type {ProgressTask} from '@/components/ui/processing-card';
import {ApiError} from '@/lib/api/profile';
import {careerApi,refreshWorkspace,importExplorationCV,type CareerWorkspace,type GoalDraft,type OpportunityView} from '@/lib/api/career';
import {storePipHandoff,takePipHandoff} from '@/lib/pip-handoff';
import {assessmentApi} from '@/lib/api/assessment';
import {recordPipChat} from '@/components/layout/pip-chat-events';
vi.mock('@/components/layout/pip-chat-events',()=>({recordPipChat:vi.fn()}));
const push=vi.fn(),replace=vi.fn(),search=new URLSearchParams();
vi.mock('next/navigation',()=>({useRouter:()=>({push,replace}),useSearchParams:()=>search}));
vi.mock('@/features/profile/profile-provider',()=>({useProfile:()=>({token:'synthetic-session'})}));
vi.mock('@/lib/api/career',async importOriginal=>({...await importOriginal<typeof import('@/lib/api/career')>(),careerApi:vi.fn(),importExplorationCV:vi.fn(),refreshWorkspace:vi.fn(async()=>active)}));
vi.mock('@/lib/api/assessment',async importOriginal=>({...await importOriginal<typeof import('@/lib/api/assessment')>(),assessmentApi:vi.fn()}));
const draft:GoalDraft={_id:'000000000000000000000001',version:1,answers:{},turns:[],interests:[],preferences:[],suggestions:[],next_question:'aspirations',question_text:'What would you like to achieve?',context_complete:false,cv:{mode:'none',filename:null,cv_id:null,version:null,extraction_version:null}};
const goal={_id:'000000000000000000000081',version:1,target_type:'specific_job' as const,role:'Engineer',field:'Software',company:null,location:'Singapore',seniority_level:'Junior',job_url:null,summary:'Build backend services.',responsibilities:['Build APIs'],non_skill_requirements:[],skills:[{item_id:'python',name:'Python',category:'Technical',priority:'required' as const,origin:'employer' as const,evidence:'Python required.'}],interests:[],preferences:[],readiness:'pending' as const,exploration_draft_id:null,exploration_draft_version:null};
function setupTask(id:string,label:string,status:ProgressTask['status']='running',detail?:string):ProgressTask[]{
 return [{id,label,status,detail}];
}
const extractionTasks=setupTask('read_jd','Read the job description');
const researchTasks=setupTask('research','Research the role');
const summaryTasks=setupTask('summary','Prepare your summary');
function initial():CareerWorkspace{return {session_id:'000000000000000000000071',revision:1,kind:'jd',phase:'ready',tasks:summaryTasks,current:{selection_version:1,goal:{...goal},dependent_results_need_review:false},research_id:'000000000000000000000091',research_version:1,coverage:[],error:null,retry_after:null,exploration_id:null};}
function report():OpportunityView{return {available:true,job_id:'job',career_target_id:goal._id,research_id:'000000000000000000000091',status:'completed',finished:true,error_code:null,categories:{interview_intelligence:{status:'completed',findings:[{finding_id:'f0000000000000001',field:'recruitment_stages',value:'Technical interview and Coding exercise',confidence:'medium',evidence_type:'candidate_reported',source_ids:['s1'],scope:'exact',conflict_group:null,last_verified_at:'2026-01-01T00:00:00Z'}],missing_fields:[],warnings:[],error_code:null,researched_at:null,expires_at:null,searches:1,model_calls:1,latency_ms:1,estimated_cost_usd:null}},sources:[{source_id:'s1',platform:'other',url:'https://example.test/interview',title:'Interview report',published_date:null,reported_date:null,role_match:'unknown',reliability:'anecdotal',report_group:null}]};}
function withoutFindings():OpportunityView{const value=report();value.categories.interview_intelligence!.findings=[];return value;}
const closing='Here’s what I found! If you have any questions, ask me anything! All details have been saved in the Career Goal page.';
let research:OpportunityView;
let active:CareerWorkspace,empty:CareerWorkspace,failChat=false;
beforeEach(()=>{
 vi.resetAllMocks();Object.defineProperty(window,'matchMedia',{configurable:true,value:()=>({matches:true,addEventListener(){},removeEventListener(){}})});search.forEach((_,key)=>search.delete(key));active=initial();research=report();empty={...active,session_id:null,kind:null,phase:'empty',current:{...active.current,goal:null},research_id:null};failChat=false;
 vi.mocked(assessmentApi).mockImplementation(async path=>path==='/context'?{ready:false,model_available:true}:{version:0,stale:false,result:null,operation:null,ready:false,issues:[]});
 vi.mocked(careerApi).mockImplementation(async path=>{
  if(path.includes('/opportunity-research'))return research as never;
  if(path==='/workspace/jd')return active as never;
  if(path==='/workspace/summary'){
   const g=active.current.goal!;
   const labels={interview_intelligence:'Interview findings',internship_insights:'Internship experience',career_progression:'Career progression and conversion salary',conversion_outcomes:'Historical full-time conversion rates',company_intelligence:'Company and team culture'};
   const reach=[...active.coverage].reverse().find(v=>v.target_sources!=null);
   return {reply:[
    '## Your career goal',`Let’s look at ${g.role}.`,g.location,g.summary,
    g.requirements_need_review?'The role context changed; please review the requirements.':'',
    ...g.responsibilities||[], '### Skills for this role', ...g.skills.map(v=>`- **${v.name}** — ${v.priority}`),
    reach?`${reach.useful_sources||0} distinct sources. ${(reach.useful_sources||0)<(reach.target_sources||3)?'Findings remain limited.':''}`:'',
    ...Object.entries(research.categories).flatMap(([key,c])=>['### '+labels[key as keyof typeof labels],...(c?.findings||[]).map(f=>f.value+' '+(research.sources||[]).filter(v=>f.source_ids.includes(v.source_id)).map(v=>`[Source](${v.url})`).join(' '))]),
    'Ask me anything about this goal set!',
   ].filter(Boolean).join('\n\n')} as never;
  }
  if(path==='/workspace/messages'){
   if(failChat)throw new Error('Provider unavailable');
   return {reply:'Practise Python for the reported coding exercise.',proposed_skills:null} as never;
  }
  if(path==='/workspace')return active as never;
  if(path==='/context')return {cvs:[],cv_service_available:true,ai_available:true} as never;
  if(path==='/goals/current')return active.current as never;
  if(path==='/explorations')return draft as never;
  if(path.endsWith('/messages'))return {...draft,version:2,turns:[{question:'aspirations',answer:{value:'I enjoy data'},reply:'What appeals to you about data?'}]} as never;
  return draft as never;
 });
});
function Import(){const session=useCareerSession(),[show,setShow]=useState(false);return show?<CareerChat/>:<button onClick={()=>{session.chooseJD({text:'Private synthetic Python JD',kind:'text',name:'Pasted description'});setShow(true);}}>Import test JD</button>;}
function mount(){return render(<CareerSessionProvider><CareerChat/></CareerSessionProvider>);}
it('keeps processing after the career agent finishes until Evaluation uses the reviewed CV and saved goal',async()=>{
 search.set('source','jd');
 let evaluated=false;
 const tasks=setupTask('score','Score your skills');
 vi.mocked(assessmentApi).mockImplementation(async path=>{
  if(path==='/context')return {ready:true,model_available:true,cv_reviewed:true,research_pending:false,input_hash:'finished-sources'};
  return {version:1,stale:false,ready:true,issues:[],tasks,updating:!evaluated,
   result:evaluated?{input_hash:'finished-sources',groups:[],job_skill_gaps:[]}:null,operation:null};
 });
 mount();
 const progress=await screen.findByRole('region',{name:'Updating your skills evaluation'});
 await within(progress).findByText('Score your skills');
 expect(screen.queryByRole('log',{name:'Career agent conversation'})).not.toBeInTheDocument();
 evaluated=true;
 fireEvent(window,new Event('focus'));
 expect(await screen.findByRole('log',{name:'Career agent conversation'})).toBeVisible();
 expect(screen.queryByRole('region',{name:'Updating your skills evaluation'})).not.toBeInTheDocument();
});
it('shows summary progress and automatically replaces it with the completed answer',async()=>{
 search.set('source','jd');
 active={...active,unretrieved:[{title:'Conversion rates',items:['Return offer rate']}]};
 research=withoutFindings();vi.useFakeTimers();let view:ReturnType<typeof render>|undefined;
 try{
  const api=vi.mocked(careerApi),original=api.getMockImplementation()!;let polls=0;
  api.mockImplementation(async(path,token,options)=>{
   if(path==='/workspace/summary')return {operation_id:'a'.repeat(32),status:'running',tasks:summaryTasks,activities:['preparing_summary'],result:null} as never;
   if(path.startsWith('/workspace/operations/'))return ++polls===1?
    {operation_id:'a'.repeat(32),status:'repairing',tasks:setupTask('summary','Prepare your summary','running','Refining the response…'),activities:['preparing_summary'],result:null} as never:
    {operation_id:'a'.repeat(32),status:'succeeded',result:{reply:'Your automatic career summary.'}} as never;
   return original(path,token,options);
  });
  await act(async()=>{view=mount();});
  expect(screen.getByRole('region',{name:'Skills needed'})).toHaveTextContent('Prepare your summary');
  expect(screen.getByRole('list',{name:'Skills needed tasks'})).toHaveTextContent('Prepare your summary, in progress');
  expect(screen.queryByRole('textbox',{name:'Message Pip'})).toBeNull();
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});
  expect(screen.getByRole('region',{name:'Skills needed'})).toHaveTextContent('Refining the response');
  expect(screen.queryByRole('dialog',{name:'Pip missed out these fields!'})).toBeNull();
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});
  expect(screen.getByRole('log')).toHaveTextContent('Your automatic career summary.');
  expect(screen.getByRole('dialog',{name:'Pip missed out these fields!'})).toHaveTextContent('Return offer rate');
  expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
  expect(screen.queryByText('Current step')).toBeNull();
  expect(api.mock.calls.filter(([path])=>path==='/workspace/summary')).toHaveLength(1);
 }finally{view?.unmount();vi.useRealTimers();}
});
it('reloads an early research snapshot when the workspace completes with the same research ID',async()=>{
 vi.useFakeTimers();let view:ReturnType<typeof render>|undefined;
 try{
  active={...initial(),phase:'researching'};
  research={...report(),finished:true,status:'partial',categories:{interview_intelligence:{...report().categories.interview_intelligence!,status:'pending',findings:[]}}};
  await act(async()=>{view=mount();});
  expect(screen.queryByRole('textbox',{name:'Message Pip'})).toBeNull();
  active=initial();research=report();
  await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
  expect(screen.getByRole('log')).toHaveTextContent(closing);
  expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
  expect(vi.mocked(careerApi).mock.calls.filter(([path])=>path==='/workspace/summary')).toHaveLength(1);
 }finally{view?.unmount();vi.useRealTimers();}
});

it('keeps the imported JD chat mounted when an older workspace read returns empty',async()=>{
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 let finishRead!:(value:never)=>void;
 api.mockImplementation((path,token,options)=>path==='/workspace'?new Promise(resolve=>{finishRead=resolve;}):original(path,token,options));
 render(<CareerSessionProvider><Import/></CareerSessionProvider>);
 fireEvent.click(screen.getByRole('button',{name:'Import test JD'}));
 await screen.findByText(closing);
 await act(async()=>finishRead(empty as never));
 expect(screen.getByRole('log')).toHaveTextContent(closing);
 expect(screen.queryByText(/Hi, I’m Pip, your career coach/)).toBeNull();
});
async function chat(){mount();await screen.findByText(closing);}
it.each(['saved', 'jd'])('opens a %s goal with a single workspace read and reads again on a new visit', async source => {
 if (source === 'jd') search.set('source', 'jd');
 const reads = () => vi.mocked(careerApi).mock.calls.filter(([path]) => path === '/workspace');
 const first = mount();
 await screen.findByText(closing);
 expect(reads()).toHaveLength(1);
 first.unmount();
 mount();
 await screen.findByText(closing);
 expect(reads()).toHaveLength(2);
});

it('labels the career assistant as Pip and never as elo',async()=>{
 await chat();
 expect(screen.getAllByText('Pip',{selector:'.agent-message-label'}).length).toBeGreaterThan(0);
 expect(screen.queryByText('elo',{exact:true})).toBeNull();
});

it('reloads research JSON after an answer',async()=>{
 await chat();
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation(async(path,token,options)=>{
  if(path==='/workspace/messages'){
   research={...research,question_research:[{research_id:'b'.repeat(24),research_version:1,focus:'compensation',updated_at:'2026-11-01T00:00:00Z',
    findings:[{...research.categories.interview_intelligence!.findings[0],field:'compensation',value:'Synthetic salary is SGD 1500 monthly.',scope:'general'}],sources:research.sources!}]};
   return {reply:'Salary information has been saved.'} as never;
  }
  return original(path,token,options);
 });
 fireEvent.change(screen.getByRole('textbox',{name:'Message Pip'}),{target:{value:'What is the salary?'}});
 fireEvent.click(screen.getByRole('button',{name:'Send message'}));
 await screen.findByText('Salary information has been saved.');
 await waitFor(()=>expect(api.mock.calls.filter(([path])=>path.includes('/opportunity-research')).length).toBeGreaterThanOrEqual(2));
 expect(api.mock.calls.filter(([path])=>path.includes('/opportunity-research')).length).toBeGreaterThanOrEqual(2);
});
describe('single career conversation',()=>{
 it('extracts a new JD into the only workspace and opens research-backed explanation',async()=>{
  research.categories.interview_intelligence!.findings[0].value='**Technical interview** and Coding exercise';
  render(<CareerSessionProvider><Import/></CareerSessionProvider>);fireEvent.click(screen.getByRole('button',{name:'Import test JD'}));
  await screen.findByText(closing);
  const call=vi.mocked(careerApi).mock.calls.find(v=>v[0]==='/workspace/jd')!;
  expect(JSON.parse(call[2]!.body as string)).toMatchObject({text:'Private synthetic Python JD'});
  expect(screen.getByRole('log')).toHaveTextContent('Build APIs');expect(screen.getByRole('log')).toHaveTextContent('Technical interview');
  expect(screen.queryByRole('button',{name:/Confirm.*goal/})).toBeNull();
  expect(replace).not.toHaveBeenCalledWith('/career-goal');
  for(const name of ['Engineer',/Interview process/])expect(within(screen.getByRole('log')).getByRole('heading',{name})).toBeInTheDocument();
  expect(screen.getByText('Technical interview',{selector:'strong'})).toBeVisible();
  const cards=screen.getByRole('heading',{name:'Engineer'}).closest('.agent-message')!;
  expect(cards.compareDocumentPosition(screen.getByText(closing))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(screen.getByRole('link',{name:'Open Career Goal →'})).toHaveAttribute('href','/career-goal');
 });
 it('loads the latest workspace regardless of an old review query parameter',async()=>{
  search.set('review','old-review');await chat();
  expect(vi.mocked(careerApi).mock.calls.some(v=>v[0].includes('old-review'))).toBe(false);
  expect(screen.queryByText('Previous conversations')).toBeNull();
 });
 it('sends session/version and bounded turns without resending raw JD',async()=>{
  await chat();fireEvent.change(screen.getByRole('textbox',{name:'Message Pip'}),{target:{value:'How should I prepare?'}});fireEvent.click(screen.getByRole('button',{name:'Send message'}));
  await screen.findByText('Practise Python for the reported coding exercise.');
  const body=JSON.parse(vi.mocked(careerApi).mock.calls.find(v=>v[0]==='/workspace/messages')![2]!.body as string);
  expect(body).toMatchObject({session_id:active.session_id,expected_version:1});expect(body).not.toHaveProperty('context');expect(body).not.toHaveProperty('text');
 });
 it('shows the processing screen instead of the composer while interview research waits',async()=>{
  active={...active,phase:'waiting_quota',tasks:researchTasks,research_id:null,retry_after:60};mount();
  expect(await screen.findByRole('list',{name:'Skills needed tasks'})).not.toHaveTextContent(/Waiting for|Resuming/);
  expect(screen.queryByRole('textbox',{name:'Message Pip'})).toBeNull();
  expect(screen.queryByText(closing)).toBeNull();
  expect(screen.queryByRole('heading',{name:/Interview process/})).toBeNull();
 });
 it('edits the career goal through guided chat and refreshes the saved summary without an edit form',async()=>{
  await chat();expect(screen.queryByRole('button',{name:'Edit career goal'})).toBeNull();
  const api=vi.mocked(careerApi),original=api.getMockImplementation()!;let followup=false;
  api.mockImplementation(async(path,token,options)=>{
   if(path==='/workspace/messages'){
    if(!followup)return {reply:'Which detail would you like to change: role, location or a skill?',edit_status:'clarifying'} as never;
    active={...active,revision:2,current:{...active.current,goal:{...active.current.goal!,version:2,location:'London'}}};
    return {reply:'Updated your goal location to London.',edit_status:'saved',workspace:active} as never;
   }
   return original(path,token,options);
  });
  const box=screen.getByRole('textbox',{name:'Message Pip'});
  fireEvent.change(box,{target:{value:'Change my goal'}});fireEvent.click(screen.getByRole('button',{name:'Send message'}));
  await screen.findByText('Which detail would you like to change: role, location or a skill?');
  followup=true;fireEvent.change(box,{target:{value:'Change the location to London'}});fireEvent.click(screen.getByRole('button',{name:'Send message'}));
  await screen.findByText('Updated your goal location to London.');
  expect(await screen.findByText('Software · London')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Apply skill changes'})).toBeNull();
  expect(api.mock.calls.filter(c=>c[0]==='/workspace/review')).toHaveLength(0);
 });
 it('reuses the same message key after a failed conversational edit',async()=>{
  failChat=true;await chat();const box=screen.getByRole('textbox',{name:'Message Pip'});
  fireEvent.change(box,{target:{value:'Change my company to Example'}});fireEvent.click(screen.getByRole('button',{name:'Send message'}));
  await screen.findByRole('button',{name:'Retry'});
  expect(box).toHaveValue('Change my company to Example');
  expect(screen.getByRole('alert')).toHaveTextContent('Pip couldn’t finish this. Try again.');expect(screen.queryByText('Provider unavailable')).toBeNull();
  const first=vi.mocked(careerApi).mock.calls.filter(c=>c[0]==='/workspace/messages')[0][2]?.headers;
  failChat=false;fireEvent.click(screen.getByRole('button',{name:'Send message'}));await screen.findByText('Practise Python for the reported coding exercise.');
  expect(vi.mocked(careerApi).mock.calls.filter(c=>c[0]==='/workspace/messages')[1][2]?.headers).toEqual(first);
 });
 it('shows an explicit empty JD state instead of silently changing to exploration',async()=>{
  active=empty;search.set('source','jd');mount();await screen.findByText(/No job description is available/);expect(screen.getByRole('button',{name:'Send message'})).toBeDisabled();
 });
 it('starts separate exploration without a session chooser or goal confirmation', async () => {
  active = empty;
  mount();
  await screen.findByText(/Hi, I’m Pip, your career coach/);
  const composer = screen.getByRole('textbox', {name:'Message Pip'});
  await waitFor(() => expect(composer).toBeEnabled());
  fireEvent.click(screen.getByRole('checkbox', {name:/Allow Pip/}));
  fireEvent.change(composer, {target: {value: 'I enjoy data'}});
  await waitFor(() => expect(screen.getByRole('button', {name: 'Send message'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button', {name: 'Send message'}));
  await screen.findByText('What appeals to you about data?');
  expect(screen.queryByText('Previous conversations')).toBeNull();
 });
 it('keeps a pending-context goal current and explains that its requirements need review',async()=>{
  active.current.goal!.requirements_need_review=true;await chat();
  expect(screen.getByRole('log')).toHaveTextContent('The role context changed');
  fireEvent.change(screen.getByRole('textbox',{name:'Message Pip'}),{target:{value:'Which requirements need review?'}});
  expect(screen.getByRole('button',{name:'Send message'})).toBeEnabled();
  expect(screen.queryByRole('button',{name:/Confirm.*goal/})).toBeNull();
 });
 it('waits for the conversation to load and keeps temporary CV content out of browser storage', async () => {
  active = empty;
  const api = vi.mocked(careerApi);
  const original = api.getMockImplementation()!;
  let finishContext!: () => void;
  const pendingContext = new Promise<void>(resolve => { finishContext = resolve; });
  api.mockImplementation(async (path, token, options) => {
   if (path === '/context') await pendingContext;
   return original(path, token, options);
  });
  vi.mocked(importExplorationCV).mockResolvedValue({kind: 'document', source_name: 'cv.txt', text: 'Synthetic private CV', notices: []});
  const storage = vi.spyOn(Storage.prototype, 'setItem');
  try {
   mount();
   fireEvent.click(await screen.findByText('CV optional · add or choose a CV'));
   const input = screen.getByLabelText('Temporary CV attachment');
   expect(input).toBeDisabled();

   await act(async () => { finishContext(); });
   expect(input).toBeEnabled();
   const file = new File(['Synthetic private CV'], 'cv.txt', {type: 'text/plain'});
   fireEvent.change(input, {target: {files: [file]}});
   await screen.findByText('Temporary CV: cv.txt');
   expect(storage).not.toHaveBeenCalled();
  } finally {
   storage.mockRestore();
  }
 });
});


it('waits for the quota retry time instead of polling every two seconds',async()=>{
 vi.useFakeTimers();let view:ReturnType<typeof render>|undefined;
 try{
  active={...active,phase:'waiting_quota',tasks:researchTasks,research_id:null,retry_after:60};
  await act(async()=>{view=mount();});
  const calls=()=>vi.mocked(careerApi).mock.calls.filter(v=>v[0]==='/workspace').length+vi.mocked(refreshWorkspace).mock.calls.length;
  const initialCalls=calls();expect(initialCalls).toBeGreaterThan(0);
  await act(async()=>{await vi.advanceTimersByTimeAsync(59_000);});
  expect(calls()).toBe(initialCalls);
  active=initial();
  await act(async()=>{await vi.advanceTimersByTimeAsync(1_000);});
  expect(calls()).toBe(initialCalls+1);
  expect(screen.getByRole('log')).toHaveTextContent(closing);
  await act(async()=>{await vi.advanceTimersByTimeAsync(60_000);});
  expect(calls()).toBe(initialCalls+1);
 }finally{view?.unmount();vi.useRealTimers();}
});


it('counts down a per-user token wait and retains the unsent message',async()=>{
 await chat();
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation(async(path,token,options)=>{
  if(path==='/workspace/messages')throw Object.assign(new Error('The AI provider quota was reached. Retry after 3 seconds.'),{code:'rate_limited',retryAt:Date.now()+3000});
  return original(path,token,options);
 });
 const box=screen.getByRole('textbox',{name:'Message Pip'});
 fireEvent.change(box,{target:{value:'Explain Python'}});
 vi.useFakeTimers();
 try{
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Send message'}));});
  expect(box).toHaveValue('Explain Python');
  expect(screen.getByRole('alert')).toHaveTextContent('Try again in 3 seconds.');
  expect(screen.getByRole('button',{name:'Retry'})).toBeDisabled();
  await act(async()=>{await vi.advanceTimersByTimeAsync(3000);});
  expect(screen.getByRole('alert')).toHaveTextContent('You can retry now.');
  expect(screen.getByRole('button',{name:'Send message'})).toBeEnabled();
 }finally{vi.useRealTimers();}
});


it('presents category summaries with source links without duplicate interview structures',async()=>{
 await chat();
 expect(screen.getAllByText(/Technical interview/)).toHaveLength(1);
 expect(screen.getByRole('link',{name:'example.test'})).toHaveAttribute('href','https://example.test/interview');
 expect(screen.getByRole('log')).not.toHaveTextContent('OpenRouter');
 expect(active).not.toHaveProperty('research');
});

it('shows Pip thinking inside the pending reply and replaces it with formatted output',async()=>{
 await chat();
 let resolve!:(value:never)=>void;
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation((path,token,options)=>path==='/workspace/messages'?new Promise(done=>{resolve=done;}):original(path,token,options));
 fireEvent.change(screen.getByRole('textbox',{name:'Message Pip'}),{target:{value:'Explain SQL'}});
 fireEvent.click(screen.getByRole('button',{name:'Send message'}));
 const status=screen.getByRole('status',{name:'Pip is thinking'});
 expect(screen.getByRole('log')).toContainElement(status);
 expect(status).toHaveTextContent('Thinking…');
 expect(screen.getByText('Explain SQL',{selector:'p'})).toBeInTheDocument();
 await act(async()=>resolve({reply:'Learn **SQL**.\n\n- Practise joins',proposed_skills:null} as never));
 expect(screen.queryByRole('status',{name:'Pip is thinking'})).toBeNull();
 expect(screen.getByText('SQL',{selector:'strong'})).toBeInTheDocument();
 expect(screen.getByText('Practise joins',{selector:'li'})).toBeInTheDocument();
 expect(screen.getAllByText('Explain SQL')).toHaveLength(1);
});

it('shows initial research activity in the chat and replaces it when research is ready',async()=>{
 vi.useFakeTimers();let view:ReturnType<typeof render>|undefined;
 try{
  active={...active,phase:'researching',tasks:researchTasks,research_id:null};
  await act(async()=>{view=mount();});
  const card=screen.getByRole('region',{name:'Skills needed'});
  expect(card).toHaveTextContent('Research the role');
  expect(card).not.toHaveTextContent('OpenRouter');
  expect(screen.getByRole('heading',{name:'Engineer'})).toBeVisible();
  expect(screen.queryByRole('log')).toBeNull();
  expect(screen.queryByRole('textbox',{name:'Message Pip'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Resume research'})).toBeNull();
  active=initial();
  await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
  expect(screen.getByRole('log')).toHaveTextContent(closing);
  expect(screen.queryByRole('region',{name:'Skills needed'})).toBeNull();
 }finally{view?.unmount();vi.useRealTimers();}
});

it('requests an AI overview after research completes',async()=>{
 research.categories.interview_intelligence!.findings[0].value='Recruiter screen and 3 reported interview rounds';
 await chat();
 expect(screen.getByRole('log')).toHaveTextContent('3 reported interview rounds');
 expect(vi.mocked(careerApi).mock.calls.filter(v=>v[0]==='/workspace/summary')).toHaveLength(1);
 expect(vi.mocked(careerApi).mock.calls.some(v=>v[0]==='/workspace/messages')).toBe(false);
});

it('keeps background research diagnostics out of the UI and offers resume',async()=>{
 active={...active,phase:'research_failed',research_id:null,error_code:'research_unavailable',error:'PRIVATE provider diagnostic'};
 mount();await screen.findByRole('button',{name:'Resume research'});
 expect(screen.queryByText(/PRIVATE/)).toBeNull();
 expect(screen.queryByRole('alert')).toBeNull();
});

it('offers retry for the failed research category and keeps saved work visible',async()=>{
 const subtasks:ProgressTask[]=[
  {id:'interview_intelligence',label:'Interview expectations',status:'done'},
  {id:'company_intelligence',label:'Company culture',status:'failed'},
 ];
 active={...active,phase:'research_failed',tasks:[{...researchTasks[0],status:'failed',subtasks}],research_id:null};
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation(async(path,token,options)=>path==='/workspace/retry'?{...active,phase:'researching',tasks:researchTasks} as never:original(path,token,options));
 mount();
 const retry=await screen.findByRole('button',{name:'Retry: Research the role'});
 expect(screen.getByRole('list',{name:'Skills needed tasks'})).toHaveTextContent('Interview expectations, done');
 fireEvent.click(retry);
 await waitFor(()=>expect(api.mock.calls.some(([path])=>path==='/workspace/retry')).toBe(true));
 expect(screen.queryByRole('button',{name:'Retry: Research the role'})).toBeNull();
});

it('shows background input-token limits but not other failure details',async()=>{
 active={...active,phase:'research_failed',research_id:null,error_code:'input_limit',error:'The AI input exceeds 4,000 tokens.'};
 mount();expect(await screen.findByRole('alert')).toHaveTextContent('4,000 tokens');
});

it('automatically resumes initial JD extraction after a quota wait without another submission',async()=>{
 vi.useFakeTimers();let view:ReturnType<typeof render>|undefined;
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation(async(path,token,options)=>{
  if(path.includes('/opportunity-research'))return research as never;
  if(path==='/workspace/jd')return {operation_id:'a'.repeat(32),status:'waiting_quota',tasks:extractionTasks,retry_after:3,result:null} as never;
  if(path.startsWith('/workspace/operations/'))return {operation_id:'a'.repeat(32),status:'succeeded',retry_after:null,result:active} as never;
  return original(path,token,options);
 });
 try{
  view=render(<CareerSessionProvider><Import/></CareerSessionProvider>);
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Import test JD'}));});
  expect(screen.getByRole('list',{name:'Skills needed tasks'})).toHaveTextContent('Read the job description, in progress');
  expect(screen.queryByRole('button',{name:'Retry'})).toBeNull();
  await act(async()=>{await vi.advanceTimersByTimeAsync(2999);});
  expect(api.mock.calls.filter(c=>c[0].startsWith('/workspace/operations/'))).toHaveLength(0);
  await act(async()=>{await vi.advanceTimersByTimeAsync(1);});
  expect(screen.getByRole('log')).toHaveTextContent(closing);
  const submissions=api.mock.calls.filter(c=>c[0]==='/workspace/jd');
  expect(submissions).toHaveLength(1);
  expect(submissions[0][2]?.headers).toMatchObject({prefer:'respond-async'});
 }finally{view?.unmount();vi.useRealTimers();}
});

it('keeps the JD receipt across chat remounts and reconnects to its pending operation',async()=>{
 function Journey(){
  const session=useCareerSession(),[opened,setOpened]=useState(false);
  return <><button onClick={()=>{if(!session.jd)session.chooseJD({text:'Synthetic SQL JD',kind:'text',name:'Pasted description'});setOpened(true);}}>Open extraction</button><button onClick={()=>setOpened(false)}>Leave extraction</button>{opened&&<CareerChat/>}</>;
 }
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation(async(path,token,options)=>path==='/workspace/jd'?{operation_id:'d'.repeat(32),status:'waiting_quota',tasks:extractionTasks,retry_after:600,result:null} as never:original(path,token,options));
 const view=render(<CareerSessionProvider><Journey/></CareerSessionProvider>);
 fireEvent.click(screen.getByRole('button',{name:'Open extraction'}));
 await screen.findByText('Read the job description');
 fireEvent.click(screen.getByRole('button',{name:'Leave extraction'}));
 fireEvent.click(screen.getByRole('button',{name:'Open extraction'}));
 await screen.findByText('Read the job description');
 const calls=api.mock.calls.filter(call=>call[0]==='/workspace/jd');
 expect(calls).toHaveLength(2);
 expect(calls[0][2]?.headers).toEqual(calls[1][2]?.headers);
 expect(calls[0][2]?.body).toEqual(calls[1][2]?.body);
 view.unmount();
});

it('explains extraction conflicts without displaying provider diagnostics',async()=>{
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation(async(path,token,options)=>{
  if(path.includes('/opportunity-research'))return research as never;
  if(path==='/workspace/jd')throw Object.assign(new Error('PRIVATE diagnostic'),{code:'operation_in_progress'});
  return original(path,token,options);
 });
 render(<CareerSessionProvider><Import/></CareerSessionProvider>);
 fireEvent.click(screen.getByRole('button',{name:'Import test JD'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Another request is still being processed.');
 expect(screen.queryByText('PRIVATE diagnostic')).toBeNull();
});

it('keeps a chat turn pending and delivers the reply automatically when its quota resets',async()=>{
 await chat();
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation(async(path,token,options)=>{
  if(path==='/workspace/messages')return {operation_id:'b'.repeat(32),status:'waiting_quota',retry_after:2,result:null} as never;
  if(path.startsWith('/workspace/operations/'))return {operation_id:'b'.repeat(32),status:'succeeded',retry_after:null,result:{reply:'Automatic reply',proposed_skills:null}} as never;
  return original(path,token,options);
 });
 vi.useFakeTimers();
 try{
  fireEvent.change(screen.getByRole('textbox',{name:'Message Pip'}),{target:{value:'Explain Python'}});
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Send message'}));});
  expect(screen.getByRole('status')).toHaveTextContent('Resuming automatically in 2 seconds');
  expect(screen.getByRole('button',{name:'Send message'})).toBeDisabled();
  expect(screen.queryByRole('button',{name:'Retry'})).toBeNull();
  await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
  expect(screen.getByRole('log')).toHaveTextContent('Automatic reply');
  expect(screen.getByRole('textbox',{name:'Message Pip'})).toHaveValue('');
  expect(api.mock.calls.filter(c=>c[0]==='/workspace/messages')).toHaveLength(1);
 }finally{vi.useRealTimers();}
});


it('keeps schema correction details in the operation response and displays the recovered answer',async()=>{
 await chat();
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation(async(path,token,options)=>{
  if(path==='/workspace/messages')return {operation_id:'c'.repeat(32),status:'repairing',retry_after:null,result:null,
   validation_feedback:{reason:'schema_validation',fields:['reply'],violations:[{field:'reply',issue:'missing'}]}} as never;
  if(path.startsWith('/workspace/operations/'))return {operation_id:'c'.repeat(32),status:'succeeded',retry_after:null,result:{reply:'A valid grounded answer',proposed_skills:null}} as never;
  return original(path,token,options);
 });
 vi.useFakeTimers();
 try{
  fireEvent.change(screen.getByRole('textbox',{name:'Message Pip'}),{target:{value:'Explain Python'}});
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Send message'}));});
  expect(screen.getByRole('status',{name:'Pip is thinking'})).toBeInTheDocument();
  expect(screen.getByText('Refining the response…')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();expect(screen.queryByRole('button',{name:'Retry'})).toBeNull();
  expect(screen.queryByText('schema_validation')).toBeNull();expect(screen.queryByText('missing')).toBeNull();
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});
  expect(screen.getByRole('log')).toHaveTextContent('A valid grounded answer');
  expect(screen.queryByText('Refining the response…')).toBeNull();
  expect(api.mock.calls.filter(c=>c[0]==='/workspace/messages')).toHaveLength(1);
 }finally{vi.useRealTimers();}
});


it('restores the latest guided edit question from the saved workspace',async()=>{
 active={...active,edit_question:'Which city or country should the job be based in?'};
 await chat();expect(screen.getByRole('log')).toHaveTextContent('Which city or country should the job be based in?');
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 expect(screen.queryByRole('button',{name:'Edit career goal'})).toBeNull();
});


it.each([0,1,3])('shows assessed source coverage honestly for %i useful sources',async(count)=>{
 research=withoutFindings();active.coverage=[{platform:'web',status:count?'succeeded':'no_findings',round:5,
  useful_sources:count,target_sources:3,limit_reached:count<3}];
 mount();await screen.findByText(/Let’s look at Engineer/);const log=screen.getByRole('log');
 expect(log).toHaveTextContent(`${count} distinct sources`);
 expect(log.textContent?.includes('Findings remain limited.')).toBe(count<3);
 expect(log).not.toHaveTextContent('OpenRouter');
});


it('shows a checklist during JD extraction without exposing provider names',async()=>{
 vi.useFakeTimers();let view:ReturnType<typeof render>|undefined;
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation(async(path,token,options)=>{
  if(path.includes('/opportunity-research'))return research as never;
  if(path==='/workspace/jd')return {operation_id:'b'.repeat(32),status:'running',tasks:extractionTasks,activities:['identifying_job','extracting_requirements','searching_interviews'],retry_after:null,result:null} as never;
  if(path.startsWith('/workspace/operations/'))return {operation_id:'b'.repeat(32),status:'succeeded',retry_after:null,result:active} as never;
  return original(path,token,options);
 });
 try{
  view=render(<CareerSessionProvider><Import/></CareerSessionProvider>);
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Import test JD'}));});
  expect(screen.getByRole('list',{name:'Skills needed tasks'})).toHaveTextContent('Read the job description, in progress');
  expect(screen.getByRole('region',{name:'Skills needed'})).not.toHaveTextContent(/OpenRouter|API/);
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});
  expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
  expect(replace).not.toHaveBeenCalledWith('/career-goal');
  expect(screen.queryByRole('status',{name:'Career goal progress'})).toBeNull();
 }finally{view?.unmount();vi.useRealTimers();}
});

it('publishes no initial JD text until the completed research snapshot arrives, then shows the findings in one message followed by the closing message',async()=>{
 vi.useFakeTimers();let view:ReturnType<typeof render>|undefined;
 try{
  active={...active,phase:'researching',tasks:researchTasks,research_id:null};
  await act(async()=>{view=mount();});
  expect(screen.queryByRole('log')).toBeNull();
  expect(screen.queryByRole('heading',{name:/Interview process/})).toBeNull();
  expect(screen.queryByText(closing)).toBeNull();
  expect(screen.queryByRole('button',{name:'Resume research'})).toBeNull();
  active=initial();
  await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
  const goal=screen.getByRole('heading',{name:'Engineer'}).closest('.agent-message')!;
  expect(screen.getByRole('heading',{name:/Interview process/}).closest('.agent-message')).toBe(goal);
  expect(goal).toHaveTextContent('Build APIs');
  expect(goal).toHaveTextContent('Technical interview');
  const farewell=screen.getByText(closing).closest('.agent-message')!;
  expect(farewell).not.toBe(goal);
  expect(goal.compareDocumentPosition(farewell)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 }finally{view?.unmount();vi.useRealTimers();}
});

it('also holds research text when the JD review is not ready yet',async()=>{
 vi.useFakeTimers();let view:ReturnType<typeof render>|undefined;
 try{
  search.set('source','jd');active={...active,phase:'researching',current:{...active.current,goal:null}};
  await act(async()=>{view=mount();});
  expect(screen.queryByRole('heading',{name:/Interview process/})).toBeNull();
  expect(screen.queryByText(closing)).toBeNull();
  expect(screen.queryByRole('log')).toBeNull();
  active=initial();
  await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
  expect(screen.getByRole('log')).toHaveTextContent(closing);
  expect(screen.getByRole('log')).toHaveTextContent('Technical interview');
 }finally{view?.unmount();vi.useRealTimers();}
});

it('does not publish a failed research record belonging to a different goal',async()=>{
 search.set('source','jd');
 research={...research,status:'failed',career_target_id:'000000000000000000000082'};active={...active,phase:'ready'};mount();
 await screen.findByRole('region',{name:'Skills needed'});
 await waitFor(()=>expect(vi.mocked(careerApi).mock.calls.some(([path])=>path.includes('/opportunity-research'))).toBe(true));
 expect(screen.queryByRole('heading',{name:'Your career goal'})).toBeNull();
 expect(screen.queryByRole('heading',{name:/Interview process/})).toBeNull();
 expect(vi.mocked(careerApi).mock.calls.some(([path])=>path==='/workspace/summary')).toBe(false);
 expect(screen.queryByRole('textbox',{name:'Message Pip'})).toBeNull();
});


it('keeps the saved goal chat usable after research stops',async()=>{
 active={...active,phase:'research_failed',research_id:null,error_code:'not_configured',error:'PRIVATE provider diagnostic'};
 mount();
 expect(await screen.findByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 expect(screen.queryByRole('button',{name:'Role and research details'})).toBeNull();
 expect(screen.queryByRole('heading',{name:/Interview process/})).toBeNull();
 expect(screen.queryByText('PRIVATE provider diagnostic')).toBeNull();
});


it('shows the first three saved structured findings verbatim when research completes',async()=>{
 const category=research.categories.interview_intelligence!;
 category.findings=Array.from({length:6},(_,i)=>({...category.findings[0],finding_id:'f'+String(i+1).padStart(16,'0'),value:`Structured finding ${i+1}: the team describes its interview experience.`}));
 await chat();
 const log=screen.getByRole('log');
 for(const finding of category.findings.slice(0,3))expect(log).toHaveTextContent(finding.value);
 for(const finding of category.findings.slice(3))expect(log).not.toHaveTextContent(finding.value);
 expect(vi.mocked(careerApi).mock.calls.some(([path])=>path==='/workspace/messages')).toBe(false);
});

it('waits for the generated overview and sends its exact saved snapshot',async()=>{
 search.set('source','jd');
 research=withoutFindings();
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 let complete:()=>void=()=>{};
 api.mockImplementation(async(path,token,options)=>{
  if(path==='/workspace/summary')await new Promise<void>(resolve=>{complete=resolve;});
  return original(path,token,options);
 });
 mount();await waitFor(()=>expect(api.mock.calls.some(([path])=>path==='/workspace/summary')).toBe(true));
 expect(screen.getByRole('region',{name:'Skills needed'})).toHaveTextContent('Prepare your summary');
 expect(screen.queryByText(/Let’s look at Engineer/)).toBeNull();
 expect(screen.queryByRole('textbox',{name:'Message Pip'})).toBeNull();
 const call=api.mock.calls.find(([path])=>path==='/workspace/summary')!;
 expect(JSON.parse(call[2]!.body as string)).toEqual({session_id:active.session_id,expected_version:1,research_id:active.research_id});
 await act(async()=>complete());
 await screen.findByText(/Let’s look at Engineer/);
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 expect(screen.queryByText('Preparing your career-goal summary…')).toBeNull();
});

it('retries a failed overview with the same key',async()=>{
 research=withoutFindings();
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;let fail=true;
 api.mockImplementation(async(path,token,options)=>{
  if(path==='/workspace/summary'&&fail)throw new Error('Synthetic failure');
  return original(path,token,options);
 });
 mount();await screen.findByRole('button',{name:'Retry'});
 const first=api.mock.calls.find(([path])=>path==='/workspace/summary')![2]?.headers;
 fail=false;fireEvent.click(screen.getByRole('button',{name:'Retry'}));
 await screen.findByText(/Let’s look at Engineer/);
 const calls=api.mock.calls.filter(([path])=>path==='/workspace/summary');
 expect(calls).toHaveLength(2);expect(calls[1][2]?.headers).toEqual(first);
});

it('removes focused research progress when the cited follow-up answer arrives',async()=>{
 await chat();const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation(async(path,token,options)=>{
  if(path==='/workspace/messages')return {operation_id:'e'.repeat(32),status:'running',activities:['understanding_question','searching_question'],retry_after:null,result:null} as never;
  if(path.startsWith('/workspace/operations/'))return {operation_id:'e'.repeat(32),status:'succeeded',result:{reply:'The internship is in Singapore. [Source](https://example.test/job)'}} as never;
  return original(path,token,options);
 });
 vi.useFakeTimers();
 try{
  fireEvent.change(screen.getByRole('textbox',{name:'Message Pip'}),{target:{value:'Find the internship location'}});
  await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Send message'})));
  expect(screen.getByRole('status',{name:'Career goal progress'})).toHaveTextContent('Searching public sources');
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});
  expect(screen.getByRole('log')).toHaveTextContent('The internship is in Singapore');
  expect(screen.queryByRole('status',{name:'Career goal progress'})).toBeNull();
  expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 }finally{vi.useRealTimers();}
});

it('loads saved research before automatically summarising without flashing Resume research',async()=>{
 search.set('source','jd');
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 let complete:()=>void=()=>{};
 api.mockImplementation(async(path,token,options)=>{
  if(path.includes('/opportunity-research'))await new Promise<void>(resolve=>{complete=resolve;});
  return original(path,token,options);
 });
 mount();await screen.findByRole('region',{name:'Skills needed'});
 await waitFor(()=>expect(api.mock.calls.some(([path])=>path.includes('/opportunity-research'))).toBe(true));
 expect(screen.queryByRole('button',{name:'Resume research'})).toBeNull();
 expect(api.mock.calls.some(([path])=>path==='/workspace/summary')).toBe(false);
 await act(async()=>complete());
 await screen.findByText(closing);
 expect(api.mock.calls.filter(([path])=>path==='/workspace/summary')).toHaveLength(1);
 expect(api.mock.calls.some(([path])=>path==='/workspace/retry')).toBe(false);
 expect(screen.queryByRole('button',{name:'Resume research'})).toBeNull();
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
});

it('summarises saved results when research finished with partial coverage',async()=>{
 active={...active,phase:'research_failed',error:'Some categories could not finish.',error_code:'research_unavailable'};
 research={...research,status:'partial',finished:true,categories:{...research.categories,company_intelligence:{...research.categories.interview_intelligence!,status:'failed',findings:[],error_code:'source_timeout'}}};
 await chat();
 expect(screen.getByRole('log')).toHaveTextContent('Technical interview');
 expect(screen.getByRole('log')).toHaveTextContent(closing);
 expect(screen.queryByRole('button',{name:'Resume research'})).toBeNull();
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 expect(vi.mocked(careerApi).mock.calls.some(([path])=>path==='/workspace/retry')).toBe(false);
});

it('retries loading a saved report without restarting completed research',async()=>{
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;let fail=true;
 api.mockImplementation(async(path,token,options)=>{
  if(path.includes('/opportunity-research')&&fail)throw new Error('Synthetic report read failure');
  return original(path,token,options);
 });
 mount();await screen.findByRole('button',{name:'Retry'});
 expect(screen.queryByRole('button',{name:'Resume research'})).toBeNull();
 fail=false;fireEvent.click(screen.getByRole('button',{name:'Retry'}));
 await screen.findByText(closing);
 expect(api.mock.calls.some(([path])=>path==='/workspace/retry')).toBe(false);
});

it('shows only the generated overview, not the saved findings, for a failed report',async()=>{
 research.status='failed';
 research.categories.interview_intelligence!.findings.push({...research.categories.interview_intelligence!.findings[0],finding_id:'f0000000000000002',value:'A lower-priority saved detail.'});
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation(async(path,token,options)=>path==='/workspace/summary'?{reply:'## Your career goal\n\nFocus on Python and prepare for a technical interview.\n\nAsk me anything about this goal set!'} as never:original(path,token,options));
 mount();await screen.findByText('Ask me anything about this goal set!');
 expect(screen.getByRole('log')).not.toHaveTextContent('A lower-priority saved detail.');
 expect(screen.queryByText(closing)).toBeNull();
});

it('waits for a published report to finish without offering to restart research',async()=>{
 vi.useFakeTimers();let view:ReturnType<typeof render>|undefined;
 try{
  research={...research,finished:false,status:'running'};
  await act(async()=>{view=mount();});
  expect(screen.queryByRole('button',{name:'Resume research'})).toBeNull();
  expect(vi.mocked(careerApi).mock.calls.some(([path])=>path==='/workspace/summary')).toBe(false);
  research=report();
  await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
  expect(screen.getByRole('log')).toHaveTextContent(closing);
  expect(vi.mocked(careerApi).mock.calls.filter(([path])=>path==='/workspace/summary')).toHaveLength(1);
  expect(vi.mocked(careerApi).mock.calls.some(([path])=>path==='/workspace/retry')).toBe(false);
 }finally{view?.unmount();vi.useRealTimers();}
});

it('keeps recovery available for a saved legacy goal without any research report',async()=>{
 active={...active,research_id:null};mount();
 await screen.findByRole('button',{name:'Resume research'});
 expect(vi.mocked(careerApi).mock.calls.some(([path])=>path==='/workspace/summary')).toBe(false);
});

it.each(['ready','research_failed'] as const)('automatically displays a failed research digest with headings, bold labels and recovery: %s',async phase=>{
 active={...active,phase,activities:['research_complete']};
 research={...research,status:'failed',job_id:null,historical:true,categories:{interview_intelligence:{...research.categories.interview_intelligence!,status:'failed',findings:[],error_code:'context_limit'}}};
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation(async(path,token,options)=>path==='/workspace/summary'?{reply:'## Research could not be completed\n\n**Findings:** No validated research findings were saved in this report.\n\n### Interview expectations\n\n**Status:** The research request exceeded the model context or token allowance.\n\nYour career goal remains saved.'} as never:original(path,token,options));
 mount();
 expect(await screen.findByRole('heading',{name:'Research could not be completed'})).toBeVisible();
 expect(screen.getByRole('heading',{name:'Interview expectations'})).toBeVisible();
 expect(screen.getByText('Findings:',{selector:'strong'})).toBeVisible();
 expect(screen.getByRole('log')).toHaveTextContent('context or token allowance');
 expect(screen.getByRole('button',{name:'Resume research'})).toBeEnabled();
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 expect(screen.queryByText('Research is complete. Available findings have been saved.')).toBeNull();
 expect(api.mock.calls.filter(([path])=>path==='/workspace/summary')).toHaveLength(1);
 expect(api.mock.calls.some(([path])=>path==='/workspace/retry')).toBe(false);
});

it('clears extracted-goal messages immediately and keeps the next draft after a reply',async()=>{
 await chat();
 let resolve!:(value:never)=>void;
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation((path,token,options)=>path==='/workspace/messages'?new Promise(done=>{resolve=done;}):original(path,token,options));
 const box=screen.getByRole('textbox',{name:'Message Pip'});
 fireEvent.change(box,{target:{value:'Explain SQL'}});
 fireEvent.keyDown(box,{key:'Enter'});
 expect(box).toHaveValue('');expect(box).toBeEnabled();
 expect(screen.getByRole('button',{name:'Send message'})).toBeDisabled();
 expect(screen.getByRole('log')).toHaveTextContent('Explain SQL');
 fireEvent.change(box,{target:{value:'What about Python?'}});
 await act(async()=>resolve({reply:'SQL is used for database queries.'} as never));
 expect(box).toHaveValue('What about Python?');
 expect(screen.getByRole('button',{name:'Send message'})).toBeEnabled();
});

it('queues multiple messages and dispatches them with the latest goal version and reply',async()=>{
 await chat();
 let finish!:(value:never)=>void;
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 let count=0;
 api.mockImplementation((path,token,options)=>{
  if(path==='/workspace/messages'&&++count===1)return new Promise(resolve=>{finish=resolve;});
  return original(path,token,options);
 });
 const box=screen.getByRole('textbox',{name:'Message Pip'});
 for(const text of ['Change my location to London','What skills matter?','What should I practise?']){
  fireEvent.change(box,{target:{value:text}});fireEvent.click(screen.getByRole('button',{name:'Send message'}));
 }
 expect(box).toHaveValue('');expect(box).toBeEnabled();
 expect(api.mock.calls.filter(([path])=>path==='/workspace/messages')).toHaveLength(1);
 const waiting=screen.getByRole('list',{name:'Queued messages'});
 expect(within(waiting).getAllByRole('listitem').map(item=>item.querySelector('.agent-queued-text')!.textContent)).toEqual(['What skills matter?','What should I practise?']);
 expect(within(screen.getByRole('log')).queryByText('What skills matter?')).not.toBeInTheDocument();
 active={...active,revision:2,current:{...active.current,goal:{...active.current.goal!,version:2,location:'London'}}};
 await act(async()=>finish({reply:'Saved London.',workspace:active} as never));
 await waitFor(()=>expect(api.mock.calls.filter(([path])=>path==='/workspace/messages')).toHaveLength(3));
 const bodies=api.mock.calls.filter(([path])=>path==='/workspace/messages').map(call=>JSON.parse(call[2]!.body as string));
 expect(bodies.map(body=>body.message)).toEqual(['Change my location to London','What skills matter?','What should I practise?']);
 expect(bodies[1].expected_version).toBe(2);
 expect(bodies[1].conversation).toEqual([{role:'user',content:'Change my location to London'},{role:'assistant',content:'Saved London.'}]);
 expect(bodies[2].conversation[0].content).toBe('What skills matter?');
});

it('removes a queued message before it is sent',async()=>{
 await chat();
 let finish!:(value:never)=>void;
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;let count=0;
 api.mockImplementation((path,token,options)=>{
  if(path==='/workspace/messages'&&++count===1)return new Promise(resolve=>{finish=resolve;});
  return original(path,token,options);
 });
 const box=screen.getByRole('textbox',{name:'Message Pip'});
 for(const text of ['Explain SQL','Explain Python']){fireEvent.change(box,{target:{value:text}});fireEvent.click(screen.getByRole('button',{name:'Send message'}));}
 fireEvent.click(screen.getByRole('button',{name:'Remove queued message: Explain Python'}));
 expect(screen.queryByRole('list',{name:'Queued messages'})).not.toBeInTheDocument();
 await act(async()=>finish({reply:'SQL answer.',workspace:active} as never));
 await screen.findByText('SQL answer.');
 expect(api.mock.calls.filter(([path])=>path==='/workspace/messages')).toHaveLength(1);
});

it('fills the composer from a starter prompt and sends it on Enter',async()=>{
 await chat();
 fireEvent.click(screen.getByRole('button',{name:'What should I learn first?'}));
 const box=screen.getByRole('textbox',{name:'Message Pip'});
 expect(box).toHaveValue('What should I learn first?');
 await waitFor(()=>expect(box).toHaveFocus());
 fireEvent.keyDown(box,{key:'Enter'});
 await waitFor(()=>expect(vi.mocked(careerApi).mock.calls.filter(([path])=>path==='/workspace/messages')).toHaveLength(1));
 const body=JSON.parse(vi.mocked(careerApi).mock.calls.find(([path])=>path==='/workspace/messages')![2]!.body as string);
 expect(body.message).toBe('What should I learn first?');
});

it.each(['research_failed'] as const)('answers saved-goal questions while research is %s',async phase=>{
 active={...active,phase,research_id:null};mount();
 const box=await screen.findByRole('textbox',{name:'Message Pip'});
 fireEvent.change(box,{target:{value:'Explain the Python requirement'}});
 fireEvent.click(screen.getByRole('button',{name:'Send message'}));
 await screen.findByText('Practise Python for the reported coding exercise.');
 expect(box).toBeEnabled();
 expect(vi.mocked(careerApi).mock.calls.some(([path])=>path==='/workspace/summary')).toBe(false);
});

it('shows no composer during initial JD extraction and opens the chat once the goal is ready',async()=>{
 let finish!:(value:never)=>void;
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation((path,token,options)=>path==='/workspace/jd'?new Promise(resolve=>{finish=resolve;}):original(path,token,options));
 render(<CareerSessionProvider><Import/></CareerSessionProvider>);
 fireEvent.click(screen.getByRole('button',{name:'Import test JD'}));
 expect(screen.getByRole('list',{name:'Skills needed tasks'})).toBeEmptyDOMElement();
 expect(screen.queryByRole('textbox',{name:'Message Pip'})).toBeNull();
 expect(api.mock.calls.some(([path])=>path==='/workspace/messages')).toBe(false);
 await act(async()=>finish({...initial()} as never));
 expect(await screen.findByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 expect(screen.queryByRole('region',{name:'Skills needed'})).toBeNull();
});

it('continues queued messages after a failure and retries the failed turn with its original receipt',async()=>{
 await chat();
 let fail!:(error:Error)=>void;
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;let first=true;
 api.mockImplementation((path,token,options)=>{
  if(path==='/workspace/messages'&&first){first=false;return new Promise((_resolve,reject)=>{fail=reject;});}
  return original(path,token,options);
 });
 const box=screen.getByRole('textbox',{name:'Message Pip'});
 for(const text of ['Explain SQL','Explain Python']){
  fireEvent.change(box,{target:{value:text}});fireEvent.click(screen.getByRole('button',{name:'Send message'}));
 }
 fireEvent.change(box,{target:{value:'My unsent draft'}});
 await act(async()=>fail(new Error('Synthetic connection failure')));
 await screen.findByText('Practise Python for the reported coding exercise.');
 expect(box).toHaveValue('My unsent draft');
 fireEvent.click(screen.getByRole('button',{name:'Retry message'}));
 await waitFor(()=>expect(api.mock.calls.filter(([path])=>path==='/workspace/messages')).toHaveLength(3));
 const calls=api.mock.calls.filter(([path])=>path==='/workspace/messages');
 expect(calls[2][2]?.headers).toEqual(calls[0][2]?.headers);
 expect(calls[2][2]?.body).toBe(calls[0][2]?.body);
 expect(box).toHaveValue('My unsent draft');
});

it('retries a failed extracted-goal message without replacing the next draft',async()=>{
 await chat();
 let reject!:(error:Error)=>void;
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation((path,token,options)=>path==='/workspace/messages'?new Promise((_done,no)=>{reject=no;}):original(path,token,options));
 const box=screen.getByRole('textbox',{name:'Message Pip'});
 fireEvent.change(box,{target:{value:'Explain SQL'}});
 fireEvent.click(screen.getByRole('button',{name:'Send message'}));
 expect(box).toHaveValue('');
 fireEvent.change(box,{target:{value:'My next question'}});
 await act(async()=>reject(new Error('Synthetic connection failure')));
 expect(box).toHaveValue('My next question');
 expect(screen.getByRole('log')).toHaveTextContent('Explain SQL');
 expect(screen.getAllByText('Explain SQL')).toHaveLength(1);
 api.mockImplementation(original);
 fireEvent.click(screen.getByRole('button',{name:'Retry'}));
 await screen.findByText('Practise Python for the reported coding exercise.');
 expect(box).toHaveValue('My next question');
 const calls=api.mock.calls.filter(([path])=>path==='/workspace/messages');
 expect(calls).toHaveLength(2);
 expect(calls[1][2]?.body).toEqual(calls[0][2]?.body);
 expect(calls[1][2]?.headers).toEqual(calls[0][2]?.headers);
 expect(screen.getAllByText('Explain SQL')).toHaveLength(1);
});

it('retains the summary, earlier replies and failed questions through errors and new messages',async()=>{
 await chat();
 const box=screen.getByRole('textbox',{name:'Message Pip'});
 fireEvent.change(box,{target:{value:'My first question'}});fireEvent.click(screen.getByRole('button',{name:'Send message'}));
 await screen.findByText('Practise Python for the reported coding exercise.');
 const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
 api.mockImplementation(async(path,token,options)=>{
  if(path==='/workspace/messages')throw Object.assign(new Error('PRIVATE schema diagnostic'),{code:'invalid_output'});
  return original(path,token,options);
 });
 fireEvent.change(box,{target:{value:'My failed question'}});fireEvent.click(screen.getByRole('button',{name:'Send message'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Pip couldn’t finish this. Try again.');
 const log=screen.getByRole('log');
 expect(within(log).getByRole('heading',{name:'Engineer'})).toBeInTheDocument();expect(log).toHaveTextContent(closing);expect(log).toHaveTextContent('My first question');
 expect(log).toHaveTextContent('Practise Python for the reported coding exercise.');expect(log).toHaveTextContent('My failed question');
 expect(screen.queryByText(/PRIVATE/)).toBeNull();expect(screen.getByRole('button',{name:'Retry'})).toBeEnabled();
 api.mockImplementation(original);
 fireEvent.change(box,{target:{value:'My next question'}});fireEvent.click(screen.getByRole('button',{name:'Send message'}));
 await waitFor(()=>expect(screen.getAllByText('Practise Python for the reported coding exercise.')).toHaveLength(2));
 expect(log).toHaveTextContent('My failed question');expect(log).toHaveTextContent('My next question');
 const calls=api.mock.calls.filter(([path])=>path==='/workspace/messages');
 expect(JSON.parse(calls[2][2]!.body as string).conversation).toEqual([
  {role:'user',content:'My first question'},{role:'assistant',content:'Practise Python for the reported coding exercise.'},
 ]);
});

it('recovers interrupted JD progress polling and shows completion without a refresh or another submission',async()=>{
 vi.useFakeTimers();let view:ReturnType<typeof render>|undefined;
 try{
  active={...initial(),phase:'researching',tasks:researchTasks,research_id:null};
  const working={...active,activities:['extracting_requirements','checking_sources']};
  vi.mocked(refreshWorkspace).mockRejectedValueOnce(new ApiError('Gateway unavailable',502)).mockResolvedValueOnce(working).mockImplementation(async()=>active);
  await act(async()=>{view=render(<CareerSessionProvider><Import/></CareerSessionProvider>);});
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Import test JD'}));});
  await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
  expect(screen.getByRole('region',{name:'Skills needed'})).toHaveTextContent('Reconnecting to task updates');
  await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
  expect(screen.getByRole('list',{name:'Skills needed tasks'})).toHaveTextContent('Research the role, in progress');
  expect(screen.queryByText(/Reconnecting to task updates/)).toBeNull();
  active=initial();
  await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
  expect(screen.getByRole('log')).toHaveTextContent(closing);
  expect(vi.mocked(careerApi).mock.calls.filter(call=>call[0]==='/workspace/jd')).toHaveLength(1);
 }finally{view?.unmount();vi.useRealTimers();}
});

it('automatically reloads finished research after an interrupted read and displays the findings',async()=>{
 search.set('source','jd');
 vi.useFakeTimers();let view:ReturnType<typeof render>|undefined;
 try{
  const api=vi.mocked(careerApi),original=api.getMockImplementation()!;let interrupted=false;
  api.mockImplementation(async(path,token,options)=>{
   if(path.includes('/opportunity-research')&&!interrupted){interrupted=true;throw new TypeError('Failed to fetch');}
   return original(path,token,options);
  });
  await act(async()=>{view=mount();});
  expect(screen.getByRole('region',{name:'Skills needed'})).toHaveTextContent('Reconnecting to task updates');
  await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
  expect(screen.getByRole('log')).toHaveTextContent(closing);
  expect(screen.queryByText(/Reconnecting to task updates/)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
 }finally{view?.unmount();vi.useRealTimers();}
});

it('reconnects to an existing answer operation after a gateway error without submitting the question twice',async()=>{
 vi.useFakeTimers();let view:ReturnType<typeof render>|undefined;
 try{
  const api=vi.mocked(careerApi),original=api.getMockImplementation()!;let polls=0;
  api.mockImplementation(async(path,token,options)=>{
   if(path==='/workspace/messages')return {operation_id:'f'.repeat(32),status:'running',activities:['understanding_question'],result:null} as never;
   if(path.startsWith('/workspace/operations/')){
    if(++polls===1)throw new ApiError('Gateway unavailable',502);
    return {operation_id:'f'.repeat(32),status:'succeeded',result:{reply:'Recovered task answer'}} as never;
   }
   return original(path,token,options);
  });
  await act(async()=>{view=mount();});
  fireEvent.change(screen.getByRole('textbox',{name:'Message Pip'}),{target:{value:'What skills should I practise?'}});
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Send message'}));});
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});
  expect(screen.getByRole('log')).toHaveTextContent('Understanding your question');
  await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
  expect(screen.getByRole('log')).toHaveTextContent('Recovered task answer');
  expect(api.mock.calls.filter(call=>call[0]==='/workspace/messages')).toHaveLength(1);
  expect(screen.queryByRole('alert')).toBeNull();
 }finally{view?.unmount();vi.useRealTimers();}
});
describe('Pip handoff',()=>{
 it('sends a handed-off message once as the first goal chat message',async()=>{
  storePipHandoff('career_goal_chat','How should I prepare for the coding exercise?');
  await chat();
  await screen.findByText('Practise Python for the reported coding exercise.');
  const sent=vi.mocked(careerApi).mock.calls.filter(v=>v[0]==='/workspace/messages');
  expect(sent).toHaveLength(1);
  expect(JSON.parse(sent[0][2]!.body as string)).toMatchObject({message:'How should I prepare for the coding exercise?'});
  expect(takePipHandoff('career_goal_chat')).toBeNull();
 });
 it('pre-fills the exploration composer because sending needs consent',async()=>{
  active=empty;
  storePipHandoff('career_goal_chat','I am not sure which role suits me');
  mount();
  await screen.findByText(/Hi, I’m Pip, your career coach/);
  await waitFor(()=>expect(screen.getByRole('textbox',{name:'Message Pip'})).toHaveValue('I am not sure which role suits me'));
  expect(vi.mocked(careerApi).mock.calls.some(v=>v[0].endsWith('/messages'))).toBe(false);
  expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
 });
});

describe('opening a saved goal',()=>{
 const noSetupScreens=()=>{
  expect(screen.queryByRole('region',{name:'Skills needed'})).toBeNull();
  expect(screen.queryByRole('region',{name:'Updating your skills evaluation'})).toBeNull();
 };
 function evaluationRunning(){
  vi.mocked(assessmentApi).mockImplementation(async path=>path==='/context'?{ready:true,model_available:true,cv_reviewed:true,research_pending:false,input_hash:'sources'}
   :{version:1,stale:false,ready:true,issues:[],updating:true,tasks:setupTask('score','Score your skills'),result:null,operation:null});
 }
 function hold(prefix:string){
  const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
  let release=()=>{};const held=new Promise<void>(resolve=>{release=resolve;});
  api.mockImplementation(async(path,token,options)=>{if(path.startsWith(prefix))await held;return original(path,token,options);});
  return ()=>release();
 }
 it('shows the saved findings without a setup screen or waiting for the summary',async()=>{
  evaluationRunning();hold('/workspace/summary');mount();
  expect(await screen.findByText(closing)).toBeVisible();
  expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
  noSetupScreens();
 });
 it('loads inside the conversation while the workspace, research and summary arrive',async()=>{
  research=withoutFindings();
  const release=hold('/goals/');mount();
  expect(await screen.findByText('Loading your saved research…')).toBeVisible();
  noSetupScreens();
  await act(async()=>release());
  await screen.findByText(/Let’s look at Engineer/);
  noSetupScreens();
 });
 it('keeps the findings on screen when the unused summary request fails',async()=>{
  const api=vi.mocked(careerApi),original=api.getMockImplementation()!;
  api.mockImplementation(async(path,token,options)=>{
   if(path==='/workspace/summary')throw Object.assign(new Error('Synthetic failure'),{tasks:setupTask('summary','Prepare your summary','failed')});
   return original(path,token,options);
  });
  await chat();
  await waitFor(()=>expect(api.mock.calls.some(([path])=>path==='/workspace/summary')).toBe(true));
  expect(screen.queryByRole('alert')).toBeNull();
  noSetupScreens();
 });
 it('shows the processing screen when research is still running on return, then opens the chat',async()=>{
  vi.useFakeTimers();let view:ReturnType<typeof render>|undefined;
  try{
   active={...active,phase:'researching',tasks:researchTasks};
   await act(async()=>{view=mount();});
   expect(screen.getByRole('region',{name:'Skills needed'})).toHaveTextContent('Research the role');
   active=initial();
   await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
   expect(screen.getByRole('log')).toHaveTextContent(closing);
  }finally{view?.unmount();vi.useRealTimers();}
 });
 it('starts at the top and follows the latest reply only after a message is sent',async()=>{
  const scroll=vi.fn();
  Object.defineProperty(Element.prototype,'scrollTo',{configurable:true,value:scroll});
  const height=vi.spyOn(Element.prototype,'scrollHeight','get').mockReturnValue(1000);
  const client=vi.spyOn(Element.prototype,'clientHeight','get').mockReturnValue(300);
  try{
   await chat();
   expect(scroll).not.toHaveBeenCalled();
   expect(screen.getByRole('button',{name:'Jump to latest'})).toBeVisible();
   fireEvent.change(screen.getByRole('textbox',{name:'Message Pip'}),{target:{value:'How should I prepare?'}});
   fireEvent.click(screen.getByRole('button',{name:'Send message'}));
   await screen.findByText('Practise Python for the reported coding exercise.');
   expect(scroll).toHaveBeenLastCalledWith({top:1000,behavior:'instant'});
   expect(screen.queryByRole('button',{name:'Jump to latest'})).toBeNull();
  }finally{height.mockRestore();client.mockRestore();Reflect.deleteProperty(Element.prototype,'scrollTo');}
 });
 it('records the conversation turns with the Pip chat',async()=>{
  await chat();
  for(const message of ['First question','Second question']){
   fireEvent.change(screen.getByRole('textbox',{name:'Message Pip'}),{target:{value:message}});
   fireEvent.click(screen.getByRole('button',{name:'Send message'}));
   await waitFor(()=>expect(vi.mocked(recordPipChat).mock.lastCall?.[1].messages?.at(-2)?.content).toBe(message));
  }
  expect(vi.mocked(recordPipChat).mock.lastCall![1].messages).toEqual([
   {role:'user',content:'First question'},{role:'pip',content:'Practise Python for the reported coding exercise.'},
   {role:'user',content:'Second question'},{role:'pip',content:'Practise Python for the reported coding exercise.'},
  ]);
 });
});
