vi.mock('@/lib/api/assessment', async original => ({...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: vi.fn(async (path: string) => path === '/context' ? {ready:false,model_available:true,issues:[]} : {version:0,stale:false,result:null,operation:null,ready:false,issues:[]})}));
import {fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
import {ResumePreview} from './resume-preview';
import {cvApi} from '@/lib/api/cv';
import {emptySkillList,policy,savedCv,emptyDeclarations,clarificationState} from '../../../tests/fixtures/cv';
import type {CvConversation,SkillsProfile} from './types';

vi.mock('@/features/profile/profile-provider',()=>({useProfile:()=>({token:'synthetic-token',account:{id:'synthetic-owner'}})}));
vi.mock('@/lib/api/cv',async original=>{const actual=await original<typeof import('@/lib/api/cv')>();return {...actual,cvApi:Object.fromEntries(Object.keys(actual.cvApi).map(key=>[key,vi.fn()]))};});
const empty:SkillsProfile={version:0,status:'empty',saved_at:null,areas:{},entries:[]};
const chat:CvConversation={id:'chat',cv_id:null,revision:1,read_only:false,previous_conversation_id:null,active_question:null,context:null,messages:[],next_before:null,limits:{max_message_chars:4000,max_messages:500}};
beforeEach(()=>{window.history.replaceState(null,'','/cv');
 vi.clearAllMocks();vi.mocked(cvApi.skills).mockImplementation(async (_token,_signal,id)=>({...emptySkillList,cv_id:id??null,cv_version:id?1:null}));
 vi.mocked(cvApi.policy).mockResolvedValue(policy);
 vi.mocked(cvApi.list).mockResolvedValue({cvs:[],selection:{cv_id:null,version:0}});
 vi.mocked(cvApi.declarations).mockResolvedValue(emptyDeclarations);
 vi.mocked(cvApi.skillsProfile).mockResolvedValue(empty);
 vi.mocked(cvApi.get).mockImplementation(async id=>savedCv(id));
 vi.mocked(cvApi.questions).mockResolvedValue(clarificationState(savedCv()));
 vi.mocked(cvApi.openConversation).mockImplementation(async body=>({...chat,cv_id:body.cv_id}));
 vi.mocked(cvApi.sendMessage).mockResolvedValue({...chat,revision:2,active_question:{id:'work',item_id:'work',title:'Work and internships',question:'Tell me about a work or internship experience.'}});
});

it('starts with an upload-first screen without a chat alternative',async()=>{
 render(<ResumePreview/>);
 expect(await screen.findByRole('heading',{name:'Upload your CV'})).toBeVisible();
 expect(screen.getByLabelText('CV document')).toBeEnabled();
 expect(screen.queryByRole('button',{name:'Add skills by chat'})).not.toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Review details and corrections'})).not.toBeInTheDocument();
 expect(screen.getByRole('heading',{name:'What happens next'})).toBeVisible();
 expect(screen.getByText(/Until you add a CV, Pip can’t generate a roadmap/)).toBeVisible();
 expect(screen.queryByRole('heading',{name:'Your skills'})).not.toBeInTheDocument();
 expect(screen.queryByRole('textbox',{name:'Message Pip'})).not.toBeInTheDocument();
 expect(cvApi.openConversation).not.toHaveBeenCalled();
 expect(cvApi.sendMessage).not.toHaveBeenCalled();
});

it('accepts a dropped CV and starts guided review automatically',async()=>{
 const cv=savedCv('uploaded');vi.mocked(cvApi.upload).mockResolvedValue(cv);vi.mocked(cvApi.get).mockResolvedValue(cv);
 render(<ResumePreview/>);
 await screen.findByLabelText('CV document');
 fireEvent.drop(screen.getByText('Drag a PDF or DOCX here').parentElement!,{dataTransfer:{files:[new File(['synthetic CV'],'profile.pdf')]}});
 fireEvent.click(screen.getByRole('button',{name:'Analyse CV'}));
 await screen.findByRole('heading',{name:'Review your CV'});
 await waitFor(()=>expect(cvApi.openConversation).toHaveBeenCalledWith(expect.objectContaining({cv_id:cv.id,purpose:'skills_profile'}),'synthetic-token',expect.any(AbortSignal)));
 await waitFor(()=>expect(cvApi.sendMessage).toHaveBeenCalledWith('chat',expect.objectContaining({command:'review'}),'synthetic-token',expect.any(AbortSignal)));
 expect(cvApi.select).not.toHaveBeenCalled();
});

it('shows a saved partial profile and its uncertainty without inventing a skill level',async()=>{
 vi.mocked(cvApi.skillsProfile).mockResolvedValue({...empty,version:3,status:'saved',saved_at:'2026-11-02T00:00:00Z',areas:{work:'not_applicable'},entries:[{
  id:'synthetic-entry',kind:'project',title:'Weekly reports',fields:{description:{status:'answered',value:'Combined sales spreadsheets',evidence:[{message_id:'turn',quote:'I combined sales spreadsheets.'}]}},
  skills:[{name:'Data processing',description:'Combined sales spreadsheets.',evidence:[{message_id:'turn',quote:'I combined sales spreadsheets.'}],dimensions:{independence:{status:'unknown',value:null,evidence:[]}}}]}]});
 vi.mocked(cvApi.skills).mockResolvedValue({...emptySkillList,profile_version:3,skills:[{key:'data processing',name:'Data processing',basis:'described',sources:[]}]});
 render(<ResumePreview/>);
 expect(await screen.findByText('Saved profile')).toBeVisible();
 expect(screen.getByText('Weekly reports')).toBeVisible();
 expect(screen.queryByRole('region',{name:'Work and internships'})).not.toBeInTheDocument();
 fireEvent.click(await screen.findByRole('button',{name:/^Data processing/}));
 expect(within(screen.getByRole('region',{name:'Chat with Pip about Data processing'})).getByText(/I couldn’t find enough in your CV to rate this/)).toBeVisible();
 expect(screen.queryByText('Advanced')).not.toBeInTheDocument();
 expect(cvApi.openConversation).not.toHaveBeenCalled();
});

it('saves a reviewed manual draft from the summary and retains retry identity on failure',async()=>{
 const draft={...empty,version:2,status:'draft' as const,areas:{work:'skipped' as const}};
 vi.mocked(cvApi.skillsProfile).mockResolvedValue(draft);
 vi.mocked(cvApi.skills).mockResolvedValue({...emptySkillList,profile_version:3});
 vi.mocked(cvApi.saveSkillsProfile).mockRejectedValueOnce(new Error('Save interrupted.')).mockResolvedValueOnce({...draft,version:3,status:'saved',saved_at:'2026-11-02T00:00:00Z'});
 render(<ResumePreview/>);
 fireEvent.click(await screen.findByRole('button',{name:'Save profile'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Save interrupted.');
 fireEvent.click(screen.getByRole('button',{name:'Save profile'}));
 await screen.findByText('Saved profile');
 expect(vi.mocked(cvApi.saveSkillsProfile).mock.calls[0][0]).toEqual(vi.mocked(cvApi.saveSkillsProfile).mock.calls[1][0]);
 expect(cvApi.openConversation).not.toHaveBeenCalled();
});


it('shows a page-level reading screen with real progress and Pip while the only CV is processing',async()=>{
 const reading: ReturnType<typeof savedCv> = {...savedCv('reading'),status:'processing',tasks:[
  {id:'read_file',label:'Read your saved file',status:'done'},
  {id:'extract',label:'Identify your experience and skills',status:'running'},
  {id:'check',label:'Check facts against your CV',status:'pending'},
  {id:'save',label:'Save your CV review',status:'pending'},
 ]};
 vi.mocked(cvApi.list).mockResolvedValue({cvs:[reading],selection:{cv_id:null,version:0}});vi.mocked(cvApi.get).mockResolvedValue(reading);
 render(<ResumePreview/>);
 expect(await screen.findByRole('heading',{name:'resume.pdf',level:2})).toBeVisible();
 const run=screen.getByRole('region',{name:'resume.pdf'});
 const progress=within(run).getByRole('region',{name:'Reading your CV'});
 const checklist=within(progress).getByRole('list',{name:'Reading your CV tasks'});
 expect(within(checklist).getAllByRole('listitem').map(item=>item.textContent)).toEqual([
  'Read your saved file, done',
  'Identify your experience and skills, in progress',
  'Check facts against your CV, not started',
  'Save your CV review, not started',
 ]);
 expect(within(progress).getByRole('status')).toHaveTextContent('Step 2 of 4: Identify your experience and skills');
 expect(within(progress).queryByText(/You can leave this page/)).not.toBeInTheDocument();
 expect(progress.querySelector('.pip-working')).toBeInTheDocument();
 expect(within(run).getByRole('button',{name:'Open review'})).toBeEnabled();
 expect(within(run).getByRole('button',{name:'Cancel upload'})).toBeEnabled();
 expect(screen.queryByText('Team dashboard')).not.toBeInTheDocument();
 expect(screen.queryByRole('heading',{name:'Experiences found so far'})).not.toBeInTheDocument();
 expect(screen.queryByRole('heading',{name:'Skills by category'})).not.toBeInTheDocument();
 expect(screen.getByRole('heading',{name:'Upload a new CV'})).toBeInTheDocument();
});

it('says the review is complete and points at the roadmap and jobs once the active CV is reviewed',async()=>{
 const reviewed={...savedCv('done'),profile_reviewed_effective_version:1};
 vi.mocked(cvApi.list).mockResolvedValue({cvs:[reviewed],selection:{cv_id:'done',version:1}});vi.mocked(cvApi.get).mockResolvedValue(reviewed);
 render(<ResumePreview/>);
 const banner=await screen.findByRole('region',{name:'Your CV review is complete'});
 expect(within(banner).getByRole('link',{name:'Generate roadmap'})).toHaveAttribute('href','/roadmap');
 expect(within(banner).getByRole('link',{name:'Search jobs'})).toHaveAttribute('href','/jobs');
});

it('reports what the review changed and shows the review note in the skill panel, from the backend summary',async()=>{
 const reviewed={...savedCv('done'),profile_reviewed_effective_version:1,review_summary:{answered_questions:21,experiences:8,skills_added:3,skills_corrected:2,skills_removed:1,added_skill_ids:[],skill_notes:{python:'You wrote the ETL scripts yourself.'}}};
 vi.mocked(cvApi.list).mockResolvedValue({cvs:[reviewed],selection:{cv_id:'done',version:1}});vi.mocked(cvApi.get).mockResolvedValue(reviewed);
 vi.mocked(cvApi.skills).mockImplementation(async (_token,_signal,id) => id ? {
  ...emptySkillList, cv_id:id, cv_version:1, skills:[{key:'python',name:'Python',basis:'none',sources:[],note:'You wrote the ETL scripts yourself.'}],
 } : emptySkillList);
 render(<ResumePreview/>);
 const banner=await screen.findByRole('region',{name:'Your CV review is complete'});
 expect(banner).toHaveTextContent('You answered 21 questions across 8 experiences. From your answers, Pip added 3 skills, corrected 2 and removed 1.');
 fireEvent.click(await screen.findByRole('button',{name:/^Python/}));
 const panel=screen.getByRole('region',{name:'Chat with Pip about Python'});
 expect(within(panel).getByText(/You wrote the ETL scripts yourself\./)).toBeVisible();
});

it('shows a finishing state once every topic is reviewed or skipped, then the profile when the CV is marked reviewed',async()=>{
 const pending={...savedCv('done'),profile_reviewed_effective_version:null};
 const reviewed={...pending,version:2,updated_at:'2026-11-30T00:00:05Z',profile_reviewed_effective_version:pending.effective_version};
 let marked=false;
 vi.mocked(cvApi.list).mockImplementation(async()=>({cvs:[marked?reviewed:pending],selection:{cv_id:'done',version:1}}));
 vi.mocked(cvApi.get).mockImplementation(async()=>marked?reviewed:pending);
 vi.mocked(cvApi.conversations).mockResolvedValue({conversations:[{id:'now',cv_id:'done',updated_at:'2026-11-12T00:00:00Z',read_only:false,message_count:4}]});
 vi.mocked(cvApi.conversation).mockResolvedValue({...chat,id:'now',cv_id:'done',purpose:'skills_profile',interview:{status:'reviewing',reviewed_items:2,total_items:2,estimates:[],topics:[{id:'a',title:'First job',status:'reviewed'},{id:'b',title:'Side project',status:'deferred'}]}});
 render(<ResumePreview/>);
 expect(await screen.findByText('Finishing your review')).toBeVisible();
 const finishing=screen.getByRole('list',{name:'Review progress'}).closest('section')!;
 expect(finishing.querySelector('.pip-working')).toBeInTheDocument();
 expect(within(finishing).getByRole('status')).toHaveTextContent('You can leave this page. Pip keeps applying your answers');
 expect(screen.queryByText('Review not finished')).not.toBeInTheDocument();
 expect(screen.queryByRole('heading',{name:'Finish your CV review to build your profile'})).not.toBeInTheDocument();
 marked=true;
 expect(await screen.findByRole('region',{name:'Your CV review is complete'},{timeout:5000})).toBeVisible();
 expect(screen.queryByText('Finishing your review')).not.toBeInTheDocument();
},10000);

it('shows where an unfinished review stands, read from the saved conversation, and holds back skills',async()=>{
 const cv={...savedCv('half'),profile_reviewed_effective_version:null};
 vi.mocked(cvApi.list).mockResolvedValue({cvs:[cv],selection:{cv_id:'half',version:1}});vi.mocked(cvApi.get).mockResolvedValue(cv);
 vi.mocked(cvApi.conversations).mockResolvedValue({conversations:[{id:'old',cv_id:'half',updated_at:'2026-11-01T00:00:00Z',read_only:true,message_count:9},{id:'now',cv_id:'half',updated_at:'2026-11-12T00:00:00Z',read_only:false,message_count:4}]});
 vi.mocked(cvApi.conversation).mockResolvedValue({...chat,id:'now',cv_id:'half',purpose:'skills_profile',interview:{
  status:'reviewing',reviewed_items:2,total_items:6,estimates:[],topics:[
   {id:'a',title:'First job',status:'reviewed'},
   {id:'b',title:'Side project',status:'deferred'},
   {id:'c',title:'Internship',status:'pending'},
   {id:'d',title:'Club role',status:'current'},
   {id:'e',title:'Volunteer work',status:'pending'},
   {id:'f',title:'Final project',status:'pending'},
  ],
 }});
 render(<ResumePreview/>);
 const review = await screen.findByRole('region',{name:'Finish your CV review to build your profile'});
 const progress = within(review).getByRole('region',{name:'Your review'});
 expect(await within(progress).findByText('2 of 6 topics covered')).toBeVisible();
 expect(within(progress).getByRole('progressbar')).toHaveAttribute('aria-valuenow','2');
 expect(within(progress).getByText('About 6 min left')).toBeVisible();
 expect(within(progress).getByText('1 reviewed, 1 skipped')).toBeVisible();
 expect(within(progress).getAllByRole('listitem').map(item => item.textContent)).toEqual([
  'Club roleNext up', 'InternshipNot started', 'Volunteer workNot started',
 ]);
 expect(within(review).getByRole('button',{name:'Continue review'})).toBeVisible();
 expect(within(review).queryByRole('button',{name:'Upload new CV'})).not.toBeInTheDocument();
 expect(vi.mocked(cvApi.conversation)).toHaveBeenCalledWith('now','synthetic-token',expect.any(AbortSignal));
 expect(cvApi.openConversation).not.toHaveBeenCalled();
 expect(screen.getByRole('heading',{name:'Waiting for your review'})).toBeVisible();
 expect(screen.queryByRole('heading',{name:'Skills by category'})).not.toBeInTheDocument();
});

it('can use the CV as written before any review topics are available',async()=>{
 const cv={...savedCv('as-written'),profile_reviewed_effective_version:null};
 vi.mocked(cvApi.list).mockResolvedValue({cvs:[cv],selection:{cv_id:cv.id,version:1}});
 vi.mocked(cvApi.get).mockResolvedValue(cv);
 vi.mocked(cvApi.conversations).mockResolvedValue({conversations:[]});
 vi.mocked(cvApi.saveCvProfile).mockResolvedValue({...cv,profile_reviewed_effective_version:cv.effective_version});
 render(<ResumePreview/>);
 const review = await screen.findByRole('region',{name:'Finish your CV review to build your profile'});
 expect(await within(review).findByText('Your topics appear here once you start the review.')).toBeVisible();
 expect(within(review).queryByText(/min left/)).not.toBeInTheDocument();
 expect(within(review).getByRole('button',{name:'Start review'})).toBeVisible();
 fireEvent.click(within(review).getByRole('button',{name:'Use my CV as written'}));
 expect(within(review).getByRole('button',{name:'Saving…'})).toBeDisabled();
 expect(await screen.findByRole('region',{name:'Your CV review is complete'})).toBeVisible();
 expect(cvApi.saveCvProfile).toHaveBeenCalledWith(cv.id,expect.objectContaining({expected_version:cv.version}),'synthetic-token',expect.any(AbortSignal));
 expect(cvApi.openConversation).not.toHaveBeenCalled();
});
