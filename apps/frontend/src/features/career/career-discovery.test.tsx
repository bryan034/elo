import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {CareerDiscovery} from './career-discovery';
import {CareerApiError,careerApi} from '@/lib/api/career';
const push=vi.fn();
const profileState=vi.hoisted(()=>({token:'synthetic'}));
vi.mock('next/navigation',()=>({useRouter:()=>({push}),useSearchParams:()=>new URLSearchParams()}));
vi.mock('@/features/profile/profile-provider',()=>({useProfile:()=>profileState}));
vi.mock('@/lib/api/career',async importOriginal=>({...await importOriginal<typeof import('@/lib/api/career')>(),careerApi:vi.fn()}));
vi.mock('@/lib/api/assessment',async importOriginal=>({...await importOriginal<typeof import('@/lib/api/assessment')>(),
 assessmentApi:vi.fn(async (path:string)=>path==='/context'?{ready:false,model_available:true}:{version:0,stale:false,result:null,operation:null,ready:false,issues:[]}),
}));
const introduction='Welcome to Career Discovery. Tell me a field, role or work you enjoy.';
const scope={field:'Software Engineering',area:'Software Engineering',specificity:'field',career_stage:'entry_level',location:'Singapore'};
const decision={scope,reply:'You can keep Software Engineering broad.',action:'START_RESEARCH',question:null,recommendations:[]};
const base={id:'000000000000000000000001',version:2,status:'conversation',stage:null,decision,scope,directions:[],selected_direction:null,location_coverage:[],related_roles:[],sources:[],stats:[],warnings:[],listings_analysed:0,employers_analysed:0,coverage:null,error_code:null,limit_scope:null,provider:null,retry_after:null};
const empty={...base,version:1,decision:null,scope:null,messages:[]};
function configure(handler:(path:string,options?:RequestInit)=>unknown){
 let starts=0;
 vi.mocked(careerApi).mockImplementation(async(path,_token,options)=>{
  if(path==='/discoveries/current')return {available:true,session:null,introduction} as never;
  if(path==='/discoveries')return {available:true,session:{...empty,id:String(++starts).padStart(24,'0')},introduction} as never;
  return await handler(path,options) as never;
 });
}
async function open(){render(<CareerDiscovery/>);await screen.findByText(introduction);}
const resume=async()=>fireEvent.click(await screen.findByRole('button',{name:'Continue chat'}));
function send(message='Software engineering, keep it broad'){
 fireEvent.change(screen.getByRole('textbox',{name:'Message Pip'}),{target:{value:message}});
 fireEvent.click(screen.getByRole('button',{name:'Send message'}));
}
beforeEach(()=>{vi.clearAllMocks();profileState.token='synthetic';});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

it('renders bundled clarification as questions without the repeated preface',async()=>{
 const questions=[
  'Which field and, if possible, specific role would you like to explore? You can keep it broad.',
  'What interests you about this field? You can say unsure.',
  'What other interests do you have, related or unrelated to this field? You can say unsure.',
  'What activities do you strongly want to avoid? You can say unsure.',
  'What work preferences or constraints matter to you? You can say unsure.',
 ];
 const bundle=questions.map((question,index)=>`${index+1}. ${question}`).join('\n');
 configure(()=>({available:true,session:{...base,decision:{...decision,action:'ASK_CLARIFICATION'},messages:[{role:'user',content:'Help me explore careers'},{role:'assistant',content:bundle}]}}));
 await open();send('Help me explore careers');
 await screen.findByRole('button',{name:'Show full response'});
 await waitFor(()=>expect(screen.getByRole('log')).toHaveTextContent('Which field'));
 fireEvent.click(screen.getByRole('button',{name:'Show full response'}));
 expect(screen.getByText(questions[0])).toBeInTheDocument();
 expect(within(screen.getByRole('log')).getAllByRole('listitem')).toHaveLength(questions.length);
 expect(screen.queryByText(/Let’s clarify the remaining context/)).toBeNull();
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toHaveValue('');
 expect(vi.mocked(careerApi).mock.calls.some(([path])=>path.endsWith('/research'))).toBe(false);
});

it('opens an empty account with the Python introduction and makes no mutation requests',async()=>{
 configure(()=>{throw new Error('Unexpected request');});
 await open();
 expect(screen.getByRole('log').querySelectorAll('.agent-message')).toHaveLength(1);
 expect(screen.queryByText(decision.reply)).toBeNull();
 expect(vi.mocked(careerApi).mock.calls).toHaveLength(1);
 expect(vi.mocked(careerApi).mock.calls[0][0]).toBe('/discoveries/current');
});

it('starts the single chat only after the user sends a message and never starts research from a message',async()=>{
 configure(()=>({available:true,session:{...base,messages:[...empty.messages,{role:'user',content:'Software engineering, keep it broad'},{role:'assistant',content:'Tell me what interests you about it.'}]}}));
 await open();
 expect(screen.queryByRole('checkbox',{name:/Allow Pip/})).toBeNull();
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 send();
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toHaveValue('');
 await waitFor(()=>expect(screen.getByRole('log')).toHaveTextContent('Software engineering, keep it broad'));
 const start=vi.mocked(careerApi).mock.calls.find(([path])=>path==='/discoveries')!;
 expect(JSON.parse(start[2]!.body as string)).toEqual({consent:true});
 expect(screen.getAllByText(introduction)).toHaveLength(1);
 expect(screen.queryByRole('button',{name:'Confirm area and research jobs'})).toBeNull();
 expect(vi.mocked(careerApi).mock.calls.some(([path])=>path.endsWith('/research')||path.endsWith('/publish')||path==='/goals/confirm')).toBe(false);
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
});

it('clears immediately and preserves a new draft typed while a response is pending',async()=>{
 let respond!:(value:unknown)=>void;
 configure(()=>new Promise<unknown>(resolve=>{respond=resolve;}));
 await open();send('I prefer backend work');
 const input=screen.getByRole('textbox',{name:'Message Pip'});
 expect(input).toHaveValue('');expect(input).toBeEnabled();
 fireEvent.change(input,{target:{value:'What does that involve?'}});
 await waitFor(()=>expect(respond).toBeTypeOf('function'));
 await act(async()=>respond({available:true,introduction,session:{...base,status:'researching',messages:[...empty.messages,{role:'user',content:'I prefer backend work'},{role:'assistant',content:'I will keep that preference in mind.'}]}}));
 expect(input).toHaveValue('What does that involve?');
 expect(screen.getByRole('log')).toHaveTextContent('I prefer backend work');
});

it('retains a failed message for retry without overwriting the next draft',async()=>{
 let reject!:(error:Error)=>void;
 configure(()=>new Promise<unknown>((_resolve,no)=>{reject=no;}));
 await open();send('Explore backend work');
 const input=screen.getByRole('textbox',{name:'Message Pip'});
 fireEvent.change(input,{target:{value:'My next draft'}});
 await waitFor(()=>expect(reject).toBeTypeOf('function'));
 await act(async()=>reject(new Error('Synthetic connection failure')));
 expect(screen.getByRole('alert')).toHaveTextContent('Message not sent: Explore backend work');
 expect(screen.getByRole('button',{name:'Retry message'})).toBeEnabled();
 expect(input).toHaveValue('My next draft');
});

it('renders summary headings and a bold final invitation inside the conversation',async()=>{
 const closing='You can ask questions and refine your career goal through this chat.';
 vi.mocked(careerApi).mockResolvedValue({available:true,session:{...base,messages:[{role:'assistant',content:`## Your career direction\n\n**Software Engineering**\n\n### Recommended skills\n\n- **SQL** — high learning priority.\n\n**${closing}**`}]}} as never);
 render(<CareerDiscovery/>);await resume();
 expect(await screen.findByRole('heading',{name:'Your career direction'})).toBeInTheDocument();
 expect(screen.getByRole('heading',{name:'Recommended skills'})).toBeInTheDocument();
 expect(screen.getByText(closing).tagName).toBe('STRONG');
 expect(screen.getByRole('listitem')).toHaveTextContent('SQL');
});

it('shows provider waits after sending without hiding the composer',async()=>{
 configure(()=>({available:true,introduction,session:{...base,status:'waiting',retry_after:407,limit_scope:'provider',provider:'compatible'}}));
 await open();send();await screen.findByText('The AI service is rate limiting requests');
 expect(screen.getByRole('status')).toHaveTextContent('Resuming in 407 seconds');
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 expect(screen.queryByRole('button',{name:'Confirm and save goal'})).toBeNull();
});

it('restores the saved transcript on re-entry and continues the same session',async()=>{
 const saved={...base,messages:[{role:'user',content:'My saved interests'},{role:'assistant',content:'Previous complete answer'}]};
 vi.mocked(careerApi).mockImplementation(async(path)=>{
  if(path==='/discoveries/current')return {available:true,session:saved} as never;
  if(path.endsWith('/messages'))return {available:true,session:{...saved,version:3,messages:[...saved.messages,{role:'user',content:'Tell me more'},{role:'assistant',content:'A new response for you.'}]}} as never;
  throw new Error(path);
 });
 const mounted=render(<CareerDiscovery/>);
 await resume();await screen.findByText('Previous complete answer');
 expect(screen.queryByRole('button',{name:'Show full response'})).toBeNull();
 mounted.unmount();render(<CareerDiscovery/>);
 await resume();await screen.findByText('Previous complete answer');
 expect(screen.getByText('My saved interests')).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Show full response'})).toBeNull();
 send('Tell me more');
 await screen.findByRole('button',{name:'Show full response'});
 expect(screen.getByText('Previous complete answer')).toBeInTheDocument();
 const sent=vi.mocked(careerApi).mock.calls.find(([path])=>path.endsWith('/messages'))!;
 expect(sent[0]).toBe(`/discoveries/${base.id}/messages`);
 expect(JSON.parse(sent[2]!.body as string)).toMatchObject({expected_version:2,message:'Tell me more'});
 expect(vi.mocked(careerApi).mock.calls.some(([path])=>path==='/discoveries')).toBe(false);
});

it('does not create a different session after returning to a confirmed discovery',async()=>{
 vi.mocked(careerApi).mockResolvedValue({available:true,session:{...base,status:'confirmed',messages:[{role:'assistant',content:'Your saved direction'}]}} as never);
 render(<CareerDiscovery/>);await resume();await screen.findByText('Your saved direction');send('Thanks');
 await waitFor(()=>expect(vi.mocked(careerApi).mock.calls.some(([path])=>path===`/discoveries/${base.id}/messages`)).toBe(true));
 expect(vi.mocked(careerApi).mock.calls.some(([path])=>path==='/discoveries')).toBe(false);
});

it('blocks sends until saved progress has loaded, including after a read failure',async()=>{
 let reject!:(error:Error)=>void;
 vi.mocked(careerApi).mockImplementation(()=>new Promise((_resolve,no)=>{reject=no;}));
 render(<CareerDiscovery/>);send('A draft while loading');
 expect(screen.getByRole('button',{name:'Send message'})).toBeDisabled();
 await act(async()=>reject(new Error('Synthetic connection failure')));
 expect(screen.getByRole('alert')).toHaveTextContent('Could not load your discovery');
 expect(screen.getByRole('button',{name:'Send message'})).toBeDisabled();
 expect(vi.mocked(careerApi).mock.calls).toHaveLength(1);
});

it('reveals new replies progressively, preserves drafts and leaves earlier replies complete',async()=>{
 const answer='Consider backend engineering and practise building APIs.';
 let turn=0;
 configure(()=>({available:true,session:{...base,version:++turn+1,messages:[
  {role:'user',content:'Explore backend'},
  {role:'assistant',content:answer},
  ...(turn>1?[{role:'user',content:'What next?'},{role:'assistant',content:'Next build a small project.'}]:[]),
 ]}}));
 await open();send('Explore backend');
 await screen.findByRole('button',{name:'Show full response'});
 expect(screen.queryByText(answer)).toBeNull();
 expect(screen.getByRole('log')).toHaveTextContent('Explore backend');
 fireEvent.click(screen.getByRole('button',{name:'Show full response'}));
 expect(screen.getByText(answer)).toBeInTheDocument();
 send('What next?');
 await screen.findByRole('button',{name:'Show full response'});
 expect(screen.getByText(answer)).toBeInTheDocument();
 fireEvent.change(screen.getByRole('textbox',{name:'Message Pip'}),{target:{value:'My next draft'}});
 fireEvent.click(screen.getByRole('button',{name:'Show full response'}));
 expect(screen.getByText('Next build a small project.')).toBeInTheDocument();
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toHaveValue('My next draft');
});

it('reveals decision-only replies and their question together',async()=>{
 configure(()=>({available:true,session:{...base,decision:{...decision,question:'Which work interests you?'}}}));
 await open();send();
 fireEvent.click(await screen.findByRole('button',{name:'Show full response'}));
 expect(screen.getByText(decision.reply)).toBeInTheDocument();
 expect(screen.getByText('Which work interests you?')).toBeInTheDocument();
});

it('shows discovery replies immediately for reduced motion',async()=>{
 vi.stubGlobal('matchMedia',()=>({matches:true,addEventListener(){},removeEventListener(){}}));
 configure(()=>({available:true,session:{...base,messages:[{role:'assistant',content:'Consider backend engineering and practise building APIs.'}]}}));
 await open();send();
 await screen.findByText('Consider backend engineering and practise building APIs.');
 expect(screen.queryByRole('button',{name:'Show full response'})).toBeNull();
});


it('clears private history on account changes and ignores an earlier account read',async()=>{
 let oldRead!:(value:unknown)=>void;
 vi.mocked(careerApi).mockImplementation(async(_path,token)=>{
  if(token==='synthetic')return await new Promise<unknown>(resolve=>{oldRead=resolve;}) as never;
  return {available:true,session:{...base,id:'000000000000000000000099',messages:[{role:'assistant',content:'New account conversation'}]}} as never;
 });
 const mounted=render(<CareerDiscovery/>);
 await waitFor(()=>expect(oldRead).toBeTypeOf('function'));
 fireEvent.change(screen.getByRole('textbox',{name:'Message Pip'}),{target:{value:'Private draft'}});
 profileState.token='other-account';mounted.rerender(<CareerDiscovery/>);
 await resume();await screen.findByText('New account conversation');
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toHaveValue('');
 await act(async()=>oldRead({available:true,session:{...base,messages:[{role:'assistant',content:'Old private conversation'}]}}));
 expect(screen.queryByText('Old private conversation')).toBeNull();
 expect(screen.getByText('New account conversation')).toBeInTheDocument();
});
function removedChat(session:Record<string,unknown>){
 const gone=Object.assign(new Error('Career discovery was not found.'),{status:404});let reads=0;
 vi.mocked(careerApi).mockImplementation(async(path)=>{
  if(path==='/discoveries/current')return (reads++?{available:true,session:null,introduction}:{available:true,session}) as never;
  throw gone;
 });
}
it('replaces a discovery removed during research with the new chat entry',async()=>{
 removedChat({...base,status:'researching',stage:'plan_research',messages:[{role:'user',content:'Software engineering, keep it broad'},{role:'assistant',content:'Researching Software Engineering.'}]});
 render(<CareerDiscovery/>);
 await resume();await screen.findByText('Software engineering, keep it broad');
 await screen.findByText(introduction,{},{timeout:4000});
 expect(screen.queryByText('Software engineering, keep it broad')).toBeNull();
 expect(screen.queryByRole('alert')).toBeNull();
});
it('keeps an unsent message and opens the new chat entry when its discovery was removed',async()=>{
 removedChat({...base,messages:[{role:'user',content:'Software engineering, keep it broad'},{role:'assistant',content:'Tell me more.'}]});
 render(<CareerDiscovery/>);
 await resume();await screen.findByText('Tell me more.');
 send('I prefer backend work');
 await screen.findByText(introduction);
 expect(screen.queryByText('Tell me more.')).toBeNull();
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toHaveValue('I prefer backend work');
 expect(screen.queryByRole('alert')).toBeNull();
});

const answer=(value:string|null,status='known')=>({status,value,evidence:value??'unsure'});
const unanswered={status:'unanswered',value:null,evidence:null};
const understanding={field:answer('Product'),role_family_or_work:answer('Product Analyst'),interest:answer('Product decisions'),other_interests:answer(null,'unsure'),avoided_activities:unanswered,work_preferences:unanswered,location:unanswered,skill_ambiguity:unanswered};
const covered={...understanding,avoided_activities:answer('Heavy coding'),work_preferences:answer('Hybrid'),location:answer('Singapore; Remote APAC')};
const directions=[
 {area:'Product Analyst',explanation:'Bridges data and product decisions.',typical_work:'Metrics and A/B reads.',difference:'More analysis.'},
 {area:'Associate Product Manager',explanation:'Owns features end to end.',typical_work:'Specs and roadmaps.',difference:'More ownership.'},
 {area:'UX Researcher',explanation:'Turns user behaviour into design choices.',typical_work:'Interviews and synthesis.',difference:'More research.'},
];
const suggested={...base,version:5,stage:'awaiting_direction',decision:{...decision,action:'SUGGEST_ROLES',understanding:covered},directions,
 messages:[{role:'assistant',content:'Where would you like to work? You can name more than one place.'},{role:'user',content:'Singapore, or remote within APAC'},{role:'assistant',content:'These three fit what you told me. Pick one and I will research it properly.'}]};
function saved(session:Record<string,unknown>,handler:(path:string,options?:RequestInit)=>unknown=path=>{throw new Error(path);}){
 vi.mocked(careerApi).mockImplementation(async(path,_token,options)=>{
  if(path==='/discoveries/current')return {available:true,session} as never;
  return await handler(path,options) as never;
 });
}
const posted=(path:string)=>vi.mocked(careerApi).mock.calls.filter(([called,,options])=>called===path&&options?.method==='POST').map(([, ,options])=>JSON.parse(options!.body as string));

it('offers a returning user a resume card with the last exchange and progress before the chat',async()=>{
 saved(suggested);
 render(<CareerDiscovery/>);
 const card=await screen.findByRole('region',{name:'Pick up where you left off?'});
 const preview=within(card).getByLabelText('Last exchange');
 expect(preview).toHaveTextContent('Singapore, or remote within APAC');
 expect(preview).toHaveTextContent('These three fit what you told me.');
 expect(preview).not.toHaveTextContent('Where would you like to work?');
 expect(within(card).getByText('6 of 6 topics')).toBeInTheDocument();
 expect(within(card).getByText('Directions suggested')).toBeInTheDocument();
 expect(screen.queryByRole('log')).toBeNull();
 fireEvent.click(within(card).getByRole('button',{name:'Continue chat'}));
 expect(screen.queryByRole('region',{name:'Pick up where you left off?'})).toBeNull();
 expect(screen.getByRole('log')).toHaveTextContent('Where would you like to work?');
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 expect(vi.mocked(careerApi).mock.calls.every(([, ,options])=>!options?.method)).toBe(true);
});

it('confirms before starting over, then deletes the chat and the current goal with its selection version',async()=>{
 saved({...base,messages:[{role:'user',content:'I like data'},{role:'assistant',content:'What else interests you?'}]},path=>{
  if(path==='/goals/current')return {goal:{_id:'goal-7'},selection_version:4,dependent_results_need_review:false};
  if(path==='/discoveries/restart')return {available:true,introduction,session:{...empty,id:'000000000000000000000002'}};
  throw new Error(path);
 });
 render(<CareerDiscovery/>);
 fireEvent.click(within(await screen.findByRole('region',{name:'Pick up where you left off?'})).getByRole('button',{name:'Start over'}));
 const dialog=screen.getByRole('alertdialog',{name:'Start over?'});
 expect(dialog).toHaveTextContent('deletes your chat with Pip and your current saved career goal');
 fireEvent.click(within(dialog).getByRole('button',{name:'Cancel'}));
 expect(screen.queryByRole('alertdialog')).toBeNull();
 expect(posted('/discoveries/restart')).toHaveLength(0);
 fireEvent.click(screen.getByRole('button',{name:'Start over'}));
 fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button',{name:'Delete and start over'}));
 await screen.findByText(introduction);
 expect(posted('/discoveries/restart')).toEqual([{confirmed:true,goal_id:'goal-7',expected_selection_version:4}]);
 expect(screen.queryByRole('alertdialog')).toBeNull();
 expect(screen.queryByText('What else interests you?')).toBeNull();
 expect(screen.getByRole('log').querySelectorAll('.agent-message')).toHaveLength(1);
});

it('starts over from the chat header and sends nulls when there is no saved goal',async()=>{
 saved({...base,messages:[{role:'assistant',content:'Saved advice'}]},path=>{
  if(path==='/goals/current')return {goal:null,selection_version:2,dependent_results_need_review:false};
  if(path==='/discoveries/restart')return {available:true,introduction,session:{...empty,id:'000000000000000000000003'}};
  throw new Error(path);
 });
 render(<CareerDiscovery/>);await resume();
 expect(screen.getByRole('link',{name:/I have a job opening/})).toHaveAttribute('href','/career-goal/job-description');
 expect(screen.getByRole('link',{name:'Back to Career Goal'})).toHaveAttribute('href','/career-goal');
 fireEvent.click(screen.getByRole('button',{name:'Start over'}));
 fireEvent.click(screen.getByRole('button',{name:'Delete and start over'}));
 await screen.findByText(introduction);
 expect(posted('/discoveries/restart')).toEqual([{confirmed:true,goal_id:null,expected_selection_version:null}]);
});

it('keeps the chat and explains when the goal changed before starting over',async()=>{
 saved({...base,messages:[{role:'assistant',content:'Saved advice'}]},path=>{
  if(path==='/goals/current')return {goal:{_id:'goal-7'},selection_version:4,dependent_results_need_review:false};
  throw Object.assign(new Error('Conflict'),{status:409});
 });
 render(<CareerDiscovery/>);
 fireEvent.click(within(await screen.findByRole('region',{name:'Pick up where you left off?'})).getByRole('button',{name:'Start over'}));
 fireEvent.click(screen.getByRole('button',{name:'Delete and start over'}));
 expect(await within(screen.getByRole('alertdialog')).findByRole('alert')).toHaveTextContent('changed in another tab');
 fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
 expect(screen.getByRole('region',{name:'Pick up where you left off?'})).toBeInTheDocument();
});

it('shows what Pip knows for the six topics and which one it asks next',async()=>{
 configure(()=>({available:true,session:{...base,decision:{...decision,action:'ASK_CLARIFICATION',understanding},messages:[{role:'user',content:'Product analytics'},{role:'assistant',content:'What do you want to avoid?'}]}}));
 await open();
 const rail=screen.getByRole('complementary',{name:'What Pip knows'});
 expect(within(rail).getByText('0 of 6 topics')).toBeInTheDocument();
 expect(within(rail).getAllByText('asking next')).toHaveLength(1);
 expect(within(rail).getByText('Research starts later')).toBeInTheDocument();
 send('Product analytics');
 await waitFor(()=>expect(within(rail).getByText('3 of 6 topics')).toBeInTheDocument());
 const topic=(label:string)=>within(rail).getByText(label).closest('div')!;
 expect(within(rail).getAllByRole('term').map(term=>term.textContent?.replace('✓',''))).toEqual(['Field / role','Interest','Other interests','Avoids','Preferences','Where to work']);
 expect(topic('Field / role')).toHaveTextContent('Product · Product Analyst');
 expect(topic('Interest')).toHaveTextContent('Product decisions');
 expect(topic('Other interests')).toHaveTextContent('unsure');
 expect(topic('Avoids')).toHaveTextContent('asking next');
 expect(within(rail).getAllByText('asking next')).toHaveLength(1);
 expect(within(rail).getByRole('progressbar',{name:'Topics covered'})).toHaveAttribute('aria-valuenow','3');
});

it('researches a chosen direction, marks it selected and dims the others',async()=>{
 saved(suggested,(path,options)=>{
  if(path.endsWith('/directions/confirm')){
   const area=JSON.parse(options!.body as string).area;
   return {available:true,session:{...suggested,version:6,status:'researching',stage:'search_job_listings',selected_direction:area,location_coverage:[{location:'Singapore',listings_analysed:14},{location:'Remote APAC',listings_analysed:6}],
    messages:[...suggested.messages,{role:'user',content:`Let's go with ${area}.`},{role:'assistant',content:'Great choice. I am reading listings now.'}]}};
  }
  throw new Error(path);
 });
 render(<CareerDiscovery/>);await resume();
 const rail=screen.getByRole('complementary',{name:'What Pip knows'});
 expect(within(rail).getByText('No research yet')).toBeInTheDocument();
 expect(within(rail).getByText('6 of 6 topics')).toBeInTheDocument();
 const cards=directionCards();
 expect(cards).toHaveLength(3);
 expect(cards[0]).toHaveTextContent('Bridges data and product decisions');
 expect(cards[0]).toHaveTextContent('Metrics and A/B reads');
 fireEvent.click(within(cards[1]).getByRole('button',{name:'Research this'}));
 const progress=await screen.findByRole('region',{name:'Researching · Associate Product Manager'});
 expect(posted(`/discoveries/${base.id}/directions/confirm`)).toEqual([{expected_version:5,area:'Associate Product Manager'}]);
 const after=directionCards();
 expect(within(after[1]).getByText('Selected')).toBeInTheDocument();
 expect(after[0]).toHaveClass('is-dimmed');expect(after[2]).toHaveClass('is-dimmed');expect(after[1]).not.toHaveClass('is-dimmed');
 expect(screen.queryByRole('button',{name:'Research this'})).toBeNull();
 expect(screen.queryByRole('button',{name:/Suggest 3 more/})).toBeNull();
 fireEvent.click(within(stepRows(progress)[1]).getByRole('button',{expanded:false}));
 expect(within(progress).getByText('Search Singapore').closest('li')).toHaveTextContent('14 listings analysed');
 expect(within(progress).getByText('Search Remote APAC').closest('li')).toHaveTextContent('6 listings analysed');
 expect(within(progress).getByText(/You can leave this page while Pip keeps researching/)).toBeVisible();
 expect(within(rail).queryByText(/Researching/)).toBeNull();
 expect(within(rail).getByRole('progressbar',{name:'Topics covered'})).toHaveAttribute('aria-valuenow','6');
 expect(vi.mocked(careerApi).mock.calls.some(([path])=>path.endsWith('/research')||path.endsWith('/publish'))).toBe(false);
});

it('asks for three more directions when none fit',async()=>{
 const more=[{area:'Data Analyst',explanation:'Finds patterns in data.',typical_work:'Dashboards.',difference:'More data.'},{area:'Business Analyst',explanation:'Improves processes.',typical_work:'Requirements.',difference:'More process.'},{area:'Growth Analyst',explanation:'Drives user growth.',typical_work:'Experiments.',difference:'More marketing.'}];
 saved(suggested,path=>{
  if(path.endsWith('/directions/more'))return {available:true,session:{...suggested,version:6,directions:more,messages:[...suggested.messages,{role:'assistant',content:'Here are three different directions.'}]}};
  throw new Error(path);
 });
 render(<CareerDiscovery/>);await resume();
 fireEvent.click(screen.getByRole('button',{name:'None of these fit. Suggest 3 more'}));
 expect(await screen.findByRole('heading',{name:'Data Analyst'})).toBeInTheDocument();
 expect(screen.queryByRole('heading',{name:'Product Analyst'})).toBeNull();
 expect(posted(`/discoveries/${base.id}/directions/more`)).toEqual([{expected_version:5}]);
});

it('shows the monthly goal limit when a direction cannot be confirmed',async()=>{
 saved(suggested,()=>{throw new CareerApiError('You can set one new goal each calendar month.',429,'career_monthly_allowance');});
 render(<CareerDiscovery/>);await resume();
 fireEvent.click(within(directionCards()[0]).getByRole('button',{name:'Research this'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('one new goal each calendar month');
});

it('links to the saved goal once research completes',async()=>{
 saved({...suggested,status:'confirmed',stage:null,selected_direction:'Product Analyst'});
 render(<CareerDiscovery/>);await resume();
 const rail=screen.getByRole('complementary',{name:'What Pip knows'});
 expect(await within(rail).findByText('Saved as your goal')).toBeInTheDocument();
 expect(within(rail).getByRole('link',{name:'Open Career Goal'})).toHaveAttribute('href','/career-goal');
});

it('has no history, New chat or publish controls and never lists sessions',async()=>{
 saved({...suggested,status:'review',selected_direction:'Product Analyst'});
 render(<CareerDiscovery/>);await resume();
 for(const name of ['New chat','Previous sessions','Replace current goal','Retry research','Conversation details'])expect(screen.queryByRole('button',{name})).toBeNull();
 expect(vi.mocked(careerApi).mock.calls.map(([path])=>path)).toEqual(['/discoveries/current']);
});

const directionCards=()=>[...screen.getByRole('region',{name:'Suggested directions'}).querySelectorAll<HTMLElement>('.discovery-direction')];
const stepRows=(card:HTMLElement)=>within(within(card).getByRole('list',{name:/tasks$/})).getAllByRole('listitem').filter(row=>row.classList.contains('task-row'));
const researching={...suggested,version:6,status:'researching',stage:'extract_requirements',selected_direction:'Product Analyst',location_coverage:[{location:'Singapore',listings_analysed:14}]};

it('turns direction text into short bullets under a Typical work heading',async()=>{
 saved({...suggested,directions:[{area:'Data Analyst',explanation:'Finds patterns in data. Explains what changed; flags risks to the team, and builds dashboards for managers every week.',typical_work:'Dashboards, SQL queries and reports.',difference:'More data.'},...directions.slice(1)]});
 render(<CareerDiscovery/>);await resume();
 const card=directionCards()[0];
 const points=within(card).getAllByRole('list').flatMap(list=>within(list).getAllByRole('listitem').map(item=>item.textContent));
 expect(points).toEqual(['Finds patterns in data','Explains what changed','Flags risks to the team','Dashboards, SQL queries and reports']);
 expect(within(card).getByRole('heading',{name:'Typical work'})).toBeInTheDocument();
 expect(within(card).getByRole('list',{name:'Typical work'})).toHaveTextContent('Dashboards, SQL queries and reports');
});

it('pins every Research this button to the bottom action row of its card',async()=>{
 saved(suggested);
 render(<CareerDiscovery/>);await resume();
 const cards=directionCards();
 for(const card of cards)expect(within(card).getByRole('button',{name:'Research this'}).parentElement).toBe(card.lastElementChild);
});

it('shows research steps with finished steps done and the current step active',async()=>{
 saved(researching);
 render(<CareerDiscovery/>);await resume();
 const card=await screen.findByRole('region',{name:'Researching · Product Analyst'});
 const rows=stepRows(card);
 expect(rows.map(row=>row.querySelector('.task-text')!.firstChild!.textContent)).toEqual(['Plan the research','Find job listings','Check listings','Read requirements','Combine findings','Build your career goal']);
 expect(rows.map(row=>[...row.classList].find(name=>name.startsWith('is-')))).toEqual(['is-done','is-done','is-done','is-running','is-pending','is-pending']);
 expect(rows[3]).toHaveAttribute('aria-current','step');
 fireEvent.click(within(rows[1]).getByRole('button',{expanded:false}));
 expect(within(rows[1]).getByText('Search Singapore').closest('li')).toHaveTextContent('14 listings analysed');
 fireEvent.click(within(rows[3]).getByRole('button',{expanded:false}));
 expect(within(rows[3]).getByText('Extract skills').closest('li')).toHaveClass('is-running');
 expect(within(card).getByText(/You can leave this page while Pip keeps researching/)).toBeVisible();
 expect(within(card).queryByText(/fixing issues/)).toBeNull();
 expect(screen.queryByText('Research could not finish. Choose a direction again to retry.')).toBeNull();
});

it('says Pip is fixing issues from the first pass during the second research round',async()=>{
 saved({...researching,research_round:2});
 render(<CareerDiscovery/>);await resume();
 const card=await screen.findByRole('region',{name:'Researching · Product Analyst'});
 expect(within(card).getByText('Pip is fixing issues from the first pass.')).toBeVisible();
});

it('keeps research paused detail inside the processing card',async()=>{
 saved({...researching,status:'waiting',retry_after:30,limit_scope:'provider',provider:'compatible'});
 render(<CareerDiscovery/>);await resume();
 const card=await screen.findByRole('region',{name:'Researching · Product Analyst'});
 expect(within(card).getByText(/The AI service is rate limiting requests\. Resuming in 30 seconds\./)).toBeVisible();
 expect(within(card).getByText(/Pip will resume research automatically/)).toBeVisible();
});
