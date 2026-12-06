vi.mock('@/lib/api/assessment', async original => ({...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: vi.fn(async (path: string) => path === '/context' ? {ready:false,model_available:true,issues:[]} : {version:0,stale:false,result:null,operation:null,ready:false,issues:[]})}));
import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {beforeEach,describe,expect,it,vi} from 'vitest';
import {ResumePreview} from './resume-preview';
import { assessmentApi } from '@/lib/api/assessment';
import {cvApi,CvApiError} from '@/lib/api/cv';
import {PREMIUM_REQUIRED_EVENT} from '@/lib/api/premium';
import {emptySkillList,policy,savedCv,emptyDeclarations,clarificationState} from '../../../tests/fixtures/cv';
import careerWorkspace from '../../../tests/fixtures/career-workspace.json';
import type {CvConversation,CvList} from './types';
const session=vi.hoisted(()=>({token:'synthetic-session' as string|undefined,account:{id:'owner-a'} as {id:string;account_type?:'free'|'premium'}}));
vi.mock('@/features/profile/profile-provider',()=>({useProfile:()=>session}));
vi.mock('@/lib/api/cv',async importOriginal=>{const actual=await importOriginal<typeof import('@/lib/api/cv')>();return {...actual,cvApi:Object.fromEntries(Object.keys(actual.cvApi).map(key=>[key,vi.fn()]))};});
const emptyConversation:CvConversation={id:'conversation',cv_id:null,revision:1,read_only:false,previous_conversation_id:null,active_question:null,context:null,messages:[],next_before:null,limits:{max_message_chars:4000,max_messages:500}};
function renderWorkspace(){const view=render(<ResumePreview/>);return view;}
const named=(id:string,file_name:string)=>({...savedCv(id),file_name});
async function openCvMenu(){const trigger=await screen.findByRole('button',{name:/Switch CV/});if(trigger.getAttribute('aria-expanded')!=='true')fireEvent.click(trigger);return screen.getByRole('menu',{name:'Saved CVs'});}
beforeEach(()=>{window.history.replaceState(null,'','/cv');vi.clearAllMocks();vi.mocked(cvApi.skills).mockImplementation(async (_token,_signal,id)=>({...emptySkillList,cv_id:id??null,cv_version:id?1:null}));vi.mocked(cvApi.select).mockImplementation(async body=>({cv_id:body.cv_id,version:body.expected_version+1}));vi.mocked(cvApi.skillsProfile).mockResolvedValue({version:0,status:'empty',saved_at:null,areas:{},entries:[]});vi.mocked(cvApi.openConversation).mockImplementation(async body=>({...emptyConversation,cv_id:body.cv_id}));vi.mocked(cvApi.sendMessage).mockImplementation(async(id)=>({...emptyConversation,id,revision:2,active_question:{id:'start',item_id:'work',title:'Work',question:'Tell me about your experience.'}}));session.token='synthetic-session';session.account={id:'owner-a'};vi.mocked(cvApi.policy).mockResolvedValue(policy);vi.mocked(cvApi.list).mockResolvedValue({cvs:[],selection:{cv_id:null,version:0}});vi.mocked(cvApi.declarations).mockResolvedValue(emptyDeclarations);vi.mocked(cvApi.questions).mockResolvedValue(clarificationState(savedCv()));vi.mocked(cvApi.get).mockImplementation(async id=>savedCv(id));});
describe('saved CV workspace',()=>{
 it('waits for CV finalization and then Evaluation before offering the completed Skills Profile', async () => {
  const cv=savedCv('cv-one');
  let reviewed=false,evaluated=false;
  const readCv=()=>({...cv,profile_reviewed_effective_version:reviewed?cv.effective_version:null});
  window.history.replaceState(null,'',`/cv?review=${cv.id}`);
  vi.mocked(cvApi.list).mockImplementation(async()=>({cvs:[readCv()],selection:{cv_id:cv.id,version:1}}));
  vi.mocked(cvApi.get).mockImplementation(async()=>readCv());
  const current:CvConversation={...emptyConversation,cv_id:cv.id,purpose:'skills_profile',
   interview:{status:'reviewing',reviewed_items:0,total_items:1,estimates:[]},
   active_question:{id:'question',item_id:cv.items[0].id,title:'Project',question:'What did you build?'}};
  const complete:CvConversation={...current,revision:2,active_question:null,interview:{status:'reviewed',reviewed_items:1,total_items:1,estimates:[]}};
  let conversation=current;
  vi.mocked(cvApi.openConversation).mockImplementation(async()=>conversation);
  vi.mocked(cvApi.conversation).mockImplementation(async()=>conversation);
  vi.mocked(cvApi.sendMessage).mockImplementation(async()=>conversation=complete);
  const assessment=vi.mocked(assessmentApi);
  const original=assessment.getMockImplementation();
  assessment.mockImplementation(async path=>{
   if(path==='/context')return {ready:true,model_available:true,goal:{role:'Engineer'},cv_reviewed:reviewed,input_hash:reviewed?'reviewed':'draft'};
   return {version:1,ready:true,issues:[],stale:false,operation:null,updating:reviewed&&!evaluated,
    blocked_by:reviewed?null:'cv_review_required',
    tasks:reviewed&&!evaluated?[{id:'score',label:'Score your skills',status:'running'}]:[],
    result:evaluated?{input_hash:'reviewed',groups:[],job_skill_gaps:[]}:null};
  });
  try {
   renderWorkspace();
   const composer=await screen.findByRole('textbox',{name:'Message Pip'});
   fireEvent.change(composer,{target:{value:'I built the dashboard.'}});
   fireEvent.click(screen.getByRole('button',{name:'Send message'}));
   expect(await screen.findByText('Finishing your review')).toBeVisible();
   expect(screen.queryByRole('button',{name:'View Skills Profile'})).not.toBeInTheDocument();
   expect(screen.queryByRole('region',{name:'Pip is evaluating your skills'})).not.toBeInTheDocument();
   reviewed=true;
   fireEvent(window,new Event('focus'));
   const progress=await screen.findByRole('region',{name:'Pip is evaluating your skills'});
   await within(progress).findByText('Score your skills');
   expect(screen.queryByRole('button',{name:'View Skills Profile'})).not.toBeInTheDocument();
   evaluated=true;
   fireEvent(window,new Event('focus'));
   expect(await screen.findByRole('button',{name:'View Skills Profile'})).toBeEnabled();
   expect(screen.queryByRole('region',{name:'Pip is evaluating your skills'})).not.toBeInTheDocument();
  } finally {
   if(original)assessment.mockImplementation(original);
  }
 });

 it('shows a practised goal skill when the selected CV has no saved skills', async () => {
  const saved = savedCv('cv-one');
  const cv = { ...saved, skills: [], profile_reviewed_effective_version: saved.effective_version };
  vi.mocked(cvApi.list).mockResolvedValue({ cvs: [cv], selection: { cv_id: cv.id, version: 1 } });
  vi.mocked(cvApi.get).mockResolvedValue(cv);
  const assessment = vi.mocked(assessmentApi);
  const original = assessment.getMockImplementation();
  assessment.mockImplementation(async (path, ...args) => path === '/context'
   ? { ready: true, model_available: true, input_hash: 'inputs', inputs: { cv_id: cv.id }, skill_levels: [{ name: 'SQL', canonical_skill_id: 'language.sql', level: 1.25, assessed_level: null, practice_points: 0.25 }] }
   : { version: 1, stale: false, operation: null, ready: true, issues: [], result: { input_hash: 'inputs', inputs: { cv_id: cv.id }, job_skill_gaps: [], groups: [], priorities: [] } });
  const fetchGoal = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(careerWorkspace.current));
  try {
   renderWorkspace();
   await waitFor(() => expect(screen.getByRole('button', { name: 'SQL, Expected by your goal, Level 1.25 out of 10. Chat with Pip' })).toBeVisible());
  } finally {
   fetchGoal.mockRestore();
   if (original) assessment.mockImplementation(original);
  }
 });

 it('shows the Pip loading page instead of the old skill levels while the evaluation updates', async () => {
  const saved = savedCv('cv-one');
  const cv = { ...saved, skills: [], profile_reviewed_effective_version: saved.effective_version };
  vi.mocked(cvApi.list).mockResolvedValue({ cvs: [cv], selection: { cv_id: cv.id, version: 1 } });
  vi.mocked(cvApi.get).mockResolvedValue(cv);
  const assessment = vi.mocked(assessmentApi);
  const original = assessment.getMockImplementation();
  assessment.mockImplementation(async path => path === '/context'
   ? { ready: true, model_available: true, cv_reviewed: true, input_hash: 'refined', planning_hash: 'same', inputs: { cv_id: cv.id }, evaluation: { freshness: 'outdated', processing: 'idle', reasons: ['cv_changed'] }, skill_levels: [{ name: 'SQL', canonical_skill_id: 'language.sql', level: 1.25, assessed_level: null, practice_points: 0.25 }] }
   : { version: 1, stale: false, operation: null, ready: true, issues: [], result: { input_hash: 'before', planning_hash: 'same', inputs: { cv_id: cv.id }, job_skill_gaps: [], groups: [], priorities: [] } });
  const fetchGoal = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(careerWorkspace.current));
  try {
   renderWorkspace();
   const card = await screen.findByRole('region', { name: 'Pip is evaluating your skills' });
   await waitFor(() => expect(within(card).getByText('Gather your evidence')).toBeVisible());
   await waitFor(() => expect(assessment.mock.calls.filter(call => call[0] === '/context').length).toBeGreaterThan(0));
   expect(screen.queryByRole('button', { name: /Level 1\.25/ })).not.toBeInTheDocument();
  } finally {
   fetchGoal.mockRestore();
   if (original) assessment.mockImplementation(original);
  }
 });

 it('opens the extracted results page from View details and offers no corrections section',async()=>{
  const cv=savedCv('cv-one');vi.mocked(cvApi.list).mockResolvedValue({cvs:[cv],selection:{cv_id:cv.id,version:1}});vi.mocked(cvApi.get).mockResolvedValue(cv);
  renderWorkspace();expect(screen.queryByText('CV details and corrections')).toBeNull();
  fireEvent.click(await screen.findByRole('button',{name:'View details'}));
  expect(await screen.findByRole('heading',{name:'Extracted results'})).toBeInTheDocument();
  expect(window.location.search).toContain('cv=cv-one');
  fireEvent.click(screen.getByRole('button',{name:'Skills Profile'}));
  await waitFor(()=>expect(screen.queryByRole('heading',{name:'Extracted results'})).toBeNull());
  expect(window.location.search).not.toContain('cv=');
 });
 it('deletes the confirmed selected CV and clears its review while retaining other files and manual capabilities',async()=>{
  const first=named('cv-one','First.pdf'),second=named('cv-two','Second.pdf');let deleted=false;
  vi.mocked(cvApi.list).mockImplementation(async()=>({cvs:deleted?[second]:[first,second],selection:{cv_id:deleted?null:first.id,version:deleted?2:1}}));
  vi.mocked(cvApi.delete).mockImplementation(async()=>{deleted=true;return {cv_id:first.id,deleted:true,selection:{cv_id:null,version:2}};});
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(true);
  try{
   renderWorkspace();expect(await screen.findByRole('button',{name:/Switch CV/})).toHaveTextContent('First.pdf');
   fireEvent.click(screen.getByRole('button',{name:'Delete CV'}));
   await waitFor(()=>expect(screen.queryByText('First.pdf')).not.toBeInTheDocument());
   await waitFor(()=>expect(screen.getByText('Second.pdf')).toBeVisible());expect(screen.queryByText('Manage saved CVs')).toBeNull();expect(screen.queryByRole('button',{name:/Switch CV/})).toBeNull();expect(screen.getByLabelText('Selected CV')).toHaveTextContent('No active CV yet');
   expect(cvApi.delete).toHaveBeenCalledWith(first.id,expect.objectContaining({expected_version:first.version,mutation_id:expect.any(String)}),'synthetic-session',expect.any(AbortSignal));
   expect(confirm).toHaveBeenCalledWith(expect.stringContaining('CV cv-one'));
   expect(confirm).toHaveBeenCalledWith(expect.stringContaining('next calendar month'));
   expect(cvApi.select).not.toHaveBeenCalled();
   expect(cvApi.openConversation).not.toHaveBeenCalled();
  }finally{confirm.mockRestore();}
 });
 it('does not delete when confirmation is cancelled',async()=>{
  const cv=named('cv-only','Only.pdf');vi.mocked(cvApi.list).mockResolvedValue({cvs:[cv],selection:{cv_id:null,version:0}});
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
  try{renderWorkspace();fireEvent.click(await screen.findByRole('button',{name:'Delete CV'}));expect(cvApi.delete).not.toHaveBeenCalled();expect(screen.getByText('Only.pdf')).toBeVisible();}finally{confirm.mockRestore();}
 });
 it('retains a deletion request identity after an interrupted response',async()=>{
  const cv=savedCv();let deleted=false;
  vi.mocked(cvApi.list).mockImplementation(async()=>({cvs:deleted?[]:[cv],selection:{cv_id:deleted?null:cv.id,version:deleted?2:1}}));
  vi.mocked(cvApi.delete).mockRejectedValueOnce(new Error('Deletion response interrupted.')).mockImplementationOnce(async()=>{deleted=true;return {cv_id:cv.id,deleted:true,selection:{cv_id:null,version:0}};});
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(true);
  try{renderWorkspace();fireEvent.click(await screen.findByRole('button',{name:'Delete CV'}));await screen.findByRole('alert');fireEvent.click(screen.getByRole('button',{name:'Delete CV'}));await waitFor(()=>expect(cvApi.delete).toHaveBeenCalledTimes(2));expect(vi.mocked(cvApi.delete).mock.calls[0][1]).toEqual(vi.mocked(cvApi.delete).mock.calls[1][1]);}finally{confirm.mockRestore();}
 });
 it('refreshes a stale CV before another confirmed deletion attempt',async()=>{
  const cv=savedCv();let changed=false;
  vi.mocked(cvApi.list).mockImplementation(async()=>({cvs:[{...cv,version:changed?cv.version+1:cv.version}],selection:{cv_id:cv.id,version:1}}));
  vi.mocked(cvApi.delete).mockImplementation(async()=>{changed=true;throw new CvApiError('This CV changed; review it again.',409);});
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(true);
  try{renderWorkspace();fireEvent.click(await screen.findByRole('button',{name:'Delete CV'}));await screen.findByRole('alert');await waitFor(()=>expect(screen.getByRole('button',{name:'Delete CV'})).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:'Delete CV'}));await waitFor(()=>expect(cvApi.delete).toHaveBeenCalledTimes(2));expect(vi.mocked(cvApi.delete).mock.calls[1][1].expected_version).toBe(cv.version+1);}finally{confirm.mockRestore();}
 });
 it('opens a selected CV outside page one and keeps loaded pages and drafts through retry and refresh',async()=>{
  const recent=savedCv('recent-cv'),older=savedCv('older-cv');recent.file_name='recent.pdf';recent.status='failed';older.file_name='selected-older.pdf';let fail=true;
  vi.mocked(cvApi.list).mockImplementation(async(_token,_signal,cursor)=>{
   if(!cursor)return {cvs:[recent],selection:{cv_id:older.id,version:1},next_cursor:'older-page'};
   if(fail){fail=false;throw new Error('Page connection interrupted.');}
   return {cvs:[recent,older],selection:{cv_id:older.id,version:1},next_cursor:null};
  });
  vi.mocked(cvApi.get).mockImplementation(async id=>id===older.id?older:recent);
  vi.mocked(cvApi.questions).mockImplementation(async()=>clarificationState(older));
  renderWorkspace();await waitFor(()=>expect(screen.getByLabelText('Selected CV')).toHaveTextContent('selected-older.pdf'));
  expect(cvApi.get).toHaveBeenCalledWith(older.id,'synthetic-session',expect.any(AbortSignal));
  let menu=await openCvMenu();expect(within(menu).getByRole('menuitemradio',{name:/selected-older\.pdf/})).toBeChecked();fireEvent.click(within(menu).getByRole('menuitem',{name:'Show more saved CVs'}));expect(await screen.findByRole('alert')).toHaveTextContent('Page connection interrupted.');expect(within(menu).getByRole('menuitemradio',{name:/recent\.pdf/})).toBeVisible();
  fireEvent.click(within(menu).getByRole('menuitem',{name:'Show more saved CVs'}));await waitFor(()=>expect(within(menu).queryByRole('menuitem',{name:'Show more saved CVs'})).not.toBeInTheDocument());expect(within(menu).getAllByRole('menuitemradio',{name:/recent\.pdf/})).toHaveLength(1);expect(within(menu).getAllByRole('menuitemradio',{name:/selected-older\.pdf/})).toHaveLength(1);
  fireEvent(window,new Event('focus'));await waitFor(()=>expect(cvApi.list).toHaveBeenCalledTimes(5));
  menu=await openCvMenu();expect(within(menu).getByRole('menuitemradio',{name:/selected-older\.pdf/})).toBeVisible();expect(cvApi.select).not.toHaveBeenCalled();
 });
 it('has no Chat to edit button and opens the full-page CV review from Refine CV',async()=>{
  const cv={...savedCv('cv-one'),profile_reviewed_effective_version:1};vi.mocked(cvApi.list).mockResolvedValue({cvs:[cv],selection:{cv_id:cv.id,version:1}});vi.mocked(cvApi.get).mockResolvedValue(cv);
  const view=renderWorkspace();
  const panel=await screen.findByRole('region',{name:'Your CV'});
  expect(screen.queryByRole('button',{name:'Chat to edit'})).toBeNull();
  expect(screen.queryByRole('button',{name:/Switch CV/})).toBeNull();
  fireEvent.click(within(panel).getByRole('button',{name:'Refine CV'}));
  await waitFor(()=>expect(view.container.querySelector('.cv-workspace')).toHaveClass('cv-review-screen'));
  expect(window.location.search).toContain('review=cv-one');
  fireEvent.click(await screen.findByRole('button',{name:/review later/i}));
  await waitFor(()=>expect(screen.getByRole('region',{name:'Your CV'})).toBeVisible());
  expect(screen.queryByRole('button',{name:'Chat to edit'})).toBeNull();
 });
 it('ignores a delayed older page after a new saved-status refresh',async()=>{
  const recent=savedCv('recent-cv'),obsolete=named('obsolete-page-cv','Obsolete.pdf');let resolve!:(value:CvList)=>void;
  vi.mocked(cvApi.list).mockImplementation(async(_token,_signal,cursor)=>cursor?new Promise(done=>resolve=done):{cvs:[recent],selection:{cv_id:recent.id,version:1},next_cursor:'older-page'});
  renderWorkspace();fireEvent.click(within(await openCvMenu()).getByRole('menuitem',{name:'Show more saved CVs'}));await waitFor(()=>expect(cvApi.list).toHaveBeenCalledTimes(2));
  fireEvent(window,new Event('focus'));await waitFor(()=>expect(cvApi.list).toHaveBeenCalledTimes(3));
  await act(async()=>resolve({cvs:[obsolete],selection:{cv_id:null,version:0},next_cursor:null}));
  expect(screen.queryByText('Obsolete.pdf')).not.toBeInTheDocument();await waitFor(()=>expect(within(screen.getByRole('menu',{name:'Saved CVs'})).getByRole('menuitem',{name:'Show more saved CVs'})).toBeEnabled());
 });
 it('turns the upload panel into a clear selected state once a file is chosen',async()=>{renderWorkspace();expect(await screen.findByRole('heading',{name:'Upload your CV'})).toBeVisible();fireEvent.change(screen.getByLabelText('CV document'),{target:{files:[new File(['text'],'my-resume.pdf')]}});expect(screen.getByRole('heading',{name:'CV selected'})).toBeVisible();expect(screen.getByText('my-resume.pdf')).toBeVisible();expect(screen.queryByRole('heading',{name:'Upload your CV'})).toBeNull();});
 it('keeps the selected CV when upload creation timestamps are equal',async()=>{const first=named('cv-one','First.pdf'),selected=named('cv-two','Selected.pdf');vi.mocked(cvApi.list).mockResolvedValue({cvs:[first,selected],selection:{cv_id:selected.id,version:4}});renderWorkspace();await waitFor(()=>expect(screen.getByRole('button',{name:/Switch CV/})).toHaveTextContent('Selected.pdfActive'));await waitFor(()=>expect(document.querySelector('.cv-workspace')).toHaveAttribute('aria-busy','false'));expect(cvApi.select).not.toHaveBeenCalled();});
 it('keeps the older active CV returned by the service when a newer CV is ready', async () => {
  const older = {...named('older-cv','Older.pdf'), created_at:'2026-01-01T00:00:00Z'};
  const newer = {...named('newer-cv','Newer.pdf'), created_at:'2026-02-01T00:00:00Z'};
  vi.mocked(cvApi.list).mockResolvedValue({cvs:[older,newer],selection:{cv_id:older.id,version:4}});
  renderWorkspace();
  await waitFor(() => expect(screen.getByRole('button',{name:/Switch CV/})).toHaveTextContent('Older.pdfActive'));
  const menu = await openCvMenu();
  expect(within(menu).getByRole('menuitemradio',{name:/Older\.pdf.*Active/})).toBeChecked();
  expect(within(menu).getByRole('menuitem',{name:'Make active: Newer.pdf'})).toBeEnabled();
  expect(within(menu).queryByRole('menuitem',{name:'Make active: Older.pdf'})).toBeNull();
  expect(cvApi.select).not.toHaveBeenCalled();
 });
 it('shows policy limits and rejects unsupported or oversized files before uploading',async()=>{renderWorkspace();const input=await screen.findByLabelText('CV document');fireEvent.change(input,{target:{files:[new File(['text'],'resume.txt')]}});fireEvent.click(screen.getByRole('button',{name:'Analyse CV'}));expect(await screen.findByRole('alert')).toHaveTextContent('PDF or DOCX');fireEvent.change(input,{target:{files:[new File([new Uint8Array(policy.max_file_bytes+1)],'resume.pdf')]}});fireEvent.click(screen.getByRole('button',{name:'Analyse CV'}));expect(screen.getByRole('alert')).toHaveTextContent('10 MiB');expect(cvApi.upload).not.toHaveBeenCalled();});
 it('blocks a Premium upload once the saved CV limit is reached',async()=>{session.account.account_type='premium';vi.mocked(cvApi.policy).mockResolvedValue({...policy,max_saved_cvs:3,max_stored_original_bytes:104857600});vi.mocked(cvApi.list).mockResolvedValue({cvs:[savedCv('cv-1'),savedCv('cv-2'),savedCv('cv-3')],selection:{cv_id:'cv-1',version:1}});renderWorkspace();expect(await screen.findByText(/saved 3 of 3 CVs/)).toBeVisible();fireEvent.change(screen.getByLabelText('CV document'),{target:{files:[new File(['%PDF'],'resume.pdf')]}});expect(screen.getByRole('button',{name:'Analyse CV'})).toBeDisabled();expect(cvApi.upload).not.toHaveBeenCalled();});
 it('accepts exactly the policy limit and retains a request identity after an interrupted upload',async()=>{vi.mocked(cvApi.upload).mockRejectedValue(new Error('Connection interrupted.'));renderWorkspace();fireEvent.change(await screen.findByLabelText('CV document'),{target:{files:[new File([new Uint8Array(policy.max_file_bytes)],'resume.pdf')]}});fireEvent.click(screen.getByRole('button',{name:'Analyse CV'}));await screen.findByRole('alert');fireEvent.click(screen.getByRole('button',{name:'Retry upload'}));await waitFor(()=>expect(cvApi.upload).toHaveBeenCalledTimes(2));expect(vi.mocked(cvApi.upload).mock.calls[0][0].get('mutation_id')).toBe(vi.mocked(cvApi.upload).mock.calls[1][0].get('mutation_id'));expect(cvApi.select).not.toHaveBeenCalled();});
 it('distinguishes identical filenames and preserves selection on a new upload',async()=>{const first=savedCv('cv-one'),second={...savedCv('cv-two'),created_at:'2026-10-26T00:00:00Z'};vi.mocked(cvApi.list).mockResolvedValue({cvs:[first,second],selection:{cv_id:first.id,version:3}});vi.mocked(cvApi.upload).mockResolvedValue(second);renderWorkspace();let menu=await openCvMenu();expect(within(menu).getByRole('menuitemradio',{name:/resume\.pdf.*25 Oct.*Active/})).toBeChecked();expect(within(menu).getByRole('menuitemradio',{name:/resume\.pdf.*26 Oct/})).not.toBeChecked();expect(within(menu).getAllByRole('menuitem',{name:'Make active: resume.pdf'})).toHaveLength(1);fireEvent.keyDown(menu,{key:'Escape'});fireEvent.change(screen.getByLabelText('CV document'),{target:{files:[new File(['synthetic'],'resume.pdf')]}});fireEvent.click(screen.getByRole('button',{name:'Analyse CV'}));await waitFor(()=>expect(cvApi.upload).toHaveBeenCalled());expect(cvApi.select).not.toHaveBeenCalled();fireEvent.click(await screen.findByRole('button',{name:'Save and review later'}));menu=await openCvMenu();expect(within(menu).getByRole('menuitemradio',{name:/25 Oct.*Active/})).toBeInTheDocument();expect(within(menu).getAllByRole('menuitem',{name:'Make active: resume.pdf'})).toHaveLength(1);});
 it('keeps an unsent chat draft and avoids upload when discard confirmation is cancelled',async()=>{
  const cv=savedCv('cv-one');vi.mocked(cvApi.list).mockResolvedValue({cvs:[cv],selection:{cv_id:cv.id,version:1}});
  const confirm=vi.spyOn(window,'confirm').mockReturnValueOnce(true).mockReturnValue(false);
  try{window.history.replaceState(null,'','/cv?review=cv-one&upload=1');renderWorkspace();const input=await screen.findByRole('textbox',{name:'Message Pip'});await waitFor(()=>expect(input).toBeEnabled());fireEvent.change(input,{target:{value:'My unsent experience.'}});fireEvent.click(screen.getByRole('button',{name:'Save and review later'}));fireEvent.change(screen.getByLabelText('CV document'),{target:{files:[new File(['synthetic'],'resume.pdf')]}});fireEvent.click(screen.getByRole('button',{name:'Analyse CV'}));expect(confirm).toHaveBeenLastCalledWith('Upload this CV and discard unsaved CV or capability drafts?');expect(cvApi.upload).not.toHaveBeenCalled();expect(input).toHaveValue('My unsent experience.');expect(cvApi.openConversation).toHaveBeenCalledTimes(1);}finally{confirm.mockRestore();}
 });
 it('keeps draft discard protection while viewing chat history and restores the draft after cancelling navigation',async()=>{
  const first=named('cv-one','First.pdf'),second=named('cv-two','Second.pdf'),current={...emptyConversation,cv_id:first.id,previous_conversation_id:'older-chat',active_question:{id:'existing',item_id:first.items[0].id,title:'Existing topic',question:'What did you do?'}};
  vi.mocked(cvApi.list).mockResolvedValue({cvs:[first,second],selection:{cv_id:first.id,version:1}});
  vi.mocked(cvApi.openConversation).mockResolvedValue(current);
  vi.mocked(cvApi.conversation).mockImplementation(async id=>id==='older-chat'?{...emptyConversation,id,cv_id:first.id,read_only:true}:current);
  const confirm=vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true).mockReturnValue(false);
  try{
   renderWorkspace();expect(await screen.findByRole('button',{name:/Switch CV/})).toHaveTextContent('First.pdf');fireEvent.click(screen.getByRole('button',{name:'Review CV'}));const input=await screen.findByRole('textbox',{name:'Message Pip'});await waitFor(()=>expect(input).toBeEnabled());
   fireEvent.change(input,{target:{value:'My unsent experience.'}});fireEvent.click(screen.getByRole('button',{name:'Previous conversation'}));
   await screen.findByRole('button',{name:'Return to current conversation'});expect(screen.queryByRole('textbox',{name:'Message Pip'})).not.toBeInTheDocument();
   fireEvent.click(screen.getByRole('button',{name:'Save and review later'}));
   expect(screen.getByRole('region',{name:'CV conversation'})).toBeVisible();
   fireEvent.click(screen.getByRole('button',{name:'Save and review later'}));
   fireEvent.click(within(await openCvMenu()).getByRole('menuitemradio',{name:/Second\.pdf/}));fireEvent.click(screen.getByRole('button',{name:'Review CV'}));
   fireEvent.click(within(await openCvMenu()).getByRole('menuitemradio',{name:/First\.pdf/}));fireEvent.click(screen.getByRole('button',{name:'Review CV'}));
   expect(confirm).toHaveBeenCalledTimes(3);
   expect(within(screen.getByRole('region',{name:'CV conversation'})).queryByRole('link',{name:'Open Career Goal'})).not.toBeInTheDocument();
   expect(cvApi.openConversation).toHaveBeenCalledTimes(1);
   fireEvent.click(screen.getByRole('button',{name:'Return to current conversation'}));expect(await screen.findByRole('textbox',{name:'Message Pip'})).toHaveValue('My unsent experience.');
  }finally{confirm.mockRestore();}
 });
 it('uploads after draft discard is confirmed and opens its review automatically',async()=>{
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(true);vi.mocked(cvApi.upload).mockResolvedValue(savedCv('new-cv'));
  try{
   const cv=savedCv('cv-one');vi.mocked(cvApi.list).mockResolvedValue({cvs:[cv],selection:{cv_id:cv.id,version:1}});
   window.history.replaceState(null,'','/cv?review=cv-one&upload=1');renderWorkspace();
   const input=await screen.findByRole('textbox',{name:'Message Pip'});await waitFor(()=>expect(input).toBeEnabled());
   fireEvent.change(input,{target:{value:'My old unsent experience.'}});fireEvent.click(screen.getByRole('button',{name:'Save and review later'}));
   fireEvent.change(screen.getByLabelText('CV document'),{target:{files:[new File(['synthetic'],'resume.pdf')]}});
   fireEvent.click(await screen.findByRole('button',{name:'Analyse CV'}));
   await waitFor(()=>expect(cvApi.upload).toHaveBeenCalledTimes(1));
   await waitFor(()=>expect(cvApi.openConversation).toHaveBeenLastCalledWith(expect.objectContaining({cv_id:'new-cv',purpose:'skills_profile'}),'synthetic-session',expect.any(AbortSignal)));
   expect(confirm).toHaveBeenCalledTimes(2);expect(cvApi.select).not.toHaveBeenCalled();
   expect(await screen.findByRole('textbox',{name:'Message Pip'})).toHaveValue('');
  }finally{confirm.mockRestore();}
 });
 it('reuploads an expired source using its exact CV and version while retaining the previous result',async()=>{session.account.account_type='premium';const failed={...savedCv(),status:'failed' as const,source_available:false,error:{code:'expired',message:'Original expired.',retryable:false}};vi.mocked(cvApi.list).mockResolvedValue({cvs:[failed],selection:{cv_id:failed.id,version:1}});vi.mocked(cvApi.get).mockResolvedValue(failed);vi.mocked(cvApi.upload).mockResolvedValue({...failed,status:'queued'});renderWorkspace();fireEvent.click(await screen.findByRole('button',{name:'View processing status'}));fireEvent.click(await screen.findByRole('button',{name:'Re-upload this source'}));fireEvent.change(screen.getByLabelText('CV document'),{target:{files:[new File(['synthetic'],'resume.pdf')]}});fireEvent.click(screen.getByRole('button',{name:'Re-upload same source'}));await waitFor(()=>expect(cvApi.upload).toHaveBeenCalled());const form=vi.mocked(cvApi.upload).mock.calls[0][0];expect(form.get('cv_id')).toBe(failed.id);expect(form.get('expected_version')).toBe(String(failed.version));expect(cvApi.select).not.toHaveBeenCalled();});
 it('shows the Premium dialog instead of starting a Free source re-upload',async()=>{const shown=vi.fn();window.addEventListener(PREMIUM_REQUIRED_EVENT,shown);const failed={...savedCv(),status:'failed' as const,source_available:false,error:{code:'expired',message:'Original expired.',retryable:false}};vi.mocked(cvApi.list).mockResolvedValue({cvs:[failed],selection:{cv_id:failed.id,version:1}});vi.mocked(cvApi.get).mockResolvedValue(failed);renderWorkspace();fireEvent.click(await screen.findByRole('button',{name:'View processing status'}));fireEvent.click(await screen.findByRole('button',{name:'Re-upload this source'}));window.removeEventListener(PREMIUM_REQUIRED_EVENT,shown);expect(shown).toHaveBeenCalledTimes(1);expect((shown.mock.calls[0][0] as CustomEvent).detail).toEqual({feature:'cv'});expect(screen.queryByRole('button',{name:'Re-upload same source'})).toBeNull();expect(cvApi.upload).not.toHaveBeenCalled();});
});

it('opens the uploaded CV review immediately and starts questions only when extraction is ready',async()=>{
 const source={...savedCv('processing-upload'),status:'processing' as const};let complete=false;
 vi.mocked(cvApi.upload).mockResolvedValue(source);
 vi.mocked(cvApi.get).mockImplementation(async()=>complete?{...source,status:'ready'}:source);
 renderWorkspace();fireEvent.change(await screen.findByLabelText('CV document'),{target:{files:[new File(['synthetic'],'resume.pdf')]}});fireEvent.click(screen.getByRole('button',{name:'Analyse CV'}));
 await screen.findByRole('region',{name:'Reading your CV'});
 expect(window.location.search).toBe('?review=processing-upload');expect(screen.getByRole('region',{name:'Reading your CV'})).toBeVisible();expect(cvApi.openConversation).not.toHaveBeenCalled();expect(screen.queryByRole('textbox',{name:'Message Pip'})).not.toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Check progress'})).not.toBeInTheDocument();complete=true;
 await waitFor(()=>expect(cvApi.openConversation).toHaveBeenCalledWith(expect.objectContaining({cv_id:source.id,purpose:'skills_profile'}),'synthetic-session',expect.any(AbortSignal)),{timeout:6000});
 await waitFor(()=>expect(cvApi.sendMessage).toHaveBeenCalledWith('conversation',expect.objectContaining({command:'review'}),'synthetic-session',expect.any(AbortSignal)));expect(cvApi.select).not.toHaveBeenCalled();
});
it('warns before selecting an unreviewed baseline and respects cancellation',async()=>{
 const current={...named('current','Current.pdf'),created_at:'2099-01-01T00:00:00Z',profile_reviewed_effective_version:1};current.profile_reviewed_effective_version=current.effective_version;const source={...named('unreviewed','Unreviewed.pdf'),created_at:'2000-01-01T00:00:00Z'};vi.mocked(cvApi.list).mockResolvedValue({cvs:[current,source],selection:{cv_id:current.id,version:1}});vi.mocked(cvApi.select).mockResolvedValue({cv_id:source.id,version:2});
 const confirm=vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
 try{renderWorkspace();fireEvent.click(within(await openCvMenu()).getByRole('menuitem',{name:'Make active: Unreviewed.pdf'}));expect(confirm).toHaveBeenCalledWith(expect.stringContaining('If any roles or responsibilities are not clearly stated in your CV details'));expect(cvApi.select).not.toHaveBeenCalled();fireEvent.click(within(await openCvMenu()).getByRole('menuitem',{name:'Make active: Unreviewed.pdf'}));await waitFor(()=>expect(cvApi.select).toHaveBeenCalledTimes(1));}finally{confirm.mockRestore();}
});
it('selects a currently reviewed baseline without a warning',async()=>{
 const source={...savedCv('reviewed'),profile_reviewed_effective_version:1};source.profile_reviewed_effective_version=source.effective_version;
 vi.mocked(cvApi.list).mockResolvedValue({cvs:[source],selection:{cv_id:null,version:1}});vi.mocked(cvApi.select).mockResolvedValue({cv_id:source.id,version:2});
 const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
 try{renderWorkspace();fireEvent.click(await screen.findByRole('button',{name:'Make active'}));await waitFor(()=>expect(cvApi.select).toHaveBeenCalled());expect(confirm).not.toHaveBeenCalled();}finally{confirm.mockRestore();}
});
it('warns again when a saved review belongs to an older effective CV version',async()=>{
 const current={...named('current','Current.pdf'),created_at:'2099-01-01T00:00:00Z',profile_reviewed_effective_version:1};current.profile_reviewed_effective_version=current.effective_version;const source={...named('changed','Changed.pdf'),created_at:'2000-01-01T00:00:00Z',effective_version:3,profile_reviewed_effective_version:2};vi.mocked(cvApi.list).mockResolvedValue({cvs:[current,source],selection:{cv_id:current.id,version:1}});
 const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
 try{renderWorkspace();fireEvent.click(within(await openCvMenu()).getByRole('menuitem',{name:'Make active: Changed.pdf'}));expect(confirm).toHaveBeenCalledTimes(1);expect(cvApi.select).not.toHaveBeenCalled();}finally{confirm.mockRestore();}
});

it('does not start an interview in a hidden review after processing finishes',async()=>{
 const source={...savedCv('hidden-review'),status:'processing' as const};let accepted=false,complete=false;
 vi.mocked(cvApi.list).mockImplementation(async()=>({cvs:accepted?[{...source,status:complete?'ready':'processing'}]:[],selection:{cv_id:null,version:0}}));
 vi.mocked(cvApi.upload).mockImplementation(async()=>{accepted=true;return source;});
 vi.mocked(cvApi.get).mockImplementation(async()=>({...source,status:complete?'ready':'processing'}));
 vi.mocked(cvApi.conversation).mockResolvedValue({...emptyConversation,cv_id:source.id});
 renderWorkspace();fireEvent.change(await screen.findByLabelText('CV document'),{target:{files:[new File(['synthetic'],'resume.pdf')]}});fireEvent.click(screen.getByRole('button',{name:'Analyse CV'}));
 await screen.findByRole('region',{name:'Reading your CV'});
 fireEvent.click(screen.getByRole('button',{name:'Save and review later'}));
 complete=true;
 await waitFor(()=>expect(cvApi.openConversation).toHaveBeenCalled(),{timeout:5000});
 expect(cvApi.sendMessage).not.toHaveBeenCalled();
 fireEvent.click(within(screen.getByRole('region',{name:'Saved CVs'})).getByRole('button',{name:'Review CV'}));
 await waitFor(()=>expect(cvApi.sendMessage).toHaveBeenCalledWith('conversation',expect.objectContaining({command:'review'}),'synthetic-session',expect.any(AbortSignal)));
});

it('reopens the exact older CV and checks its current question before accepting another answer',async()=>{
 const recent={...savedCv('recent-baseline'),file_name:'Recent baseline.pdf'};
 const older={...savedCv('older-reviewed'),file_name:'Earlier review.pdf'};
 const question={id:'older-question',item_id:older.items[0].id,title:'Older experience',question:'How did you verify the report?'};
 const conversation={...emptyConversation,cv_id:older.id,purpose:'skills_profile' as const,active_question:question};
 vi.mocked(cvApi.list).mockResolvedValue({cvs:[recent,older],selection:{cv_id:recent.id,version:1}});
 vi.mocked(cvApi.get).mockImplementation(async id=>id===older.id?older:recent);
 vi.mocked(cvApi.openConversation).mockResolvedValue(conversation);
 let refresh!: (value:CvConversation)=>void;
 vi.mocked(cvApi.conversation).mockImplementationOnce(async()=>new Promise(resolve=>{refresh=resolve;}));
 renderWorkspace();
 expect(await screen.findByRole('button',{name:/(Continue|Start) review/})).toBeVisible();
 fireEvent.click(within(await openCvMenu()).getByRole('menuitemradio',{name:/Earlier review\.pdf/}));
 expect(screen.getByRole('button',{name:/Switch CV/})).toHaveTextContent('Earlier review.pdf');
 fireEvent.click(within(screen.getByRole('region',{name:'Saved CVs'})).getByRole('button',{name:'Review CV'}));
 await screen.findByText(question.question);
 fireEvent.click(screen.getByRole('button',{name:'Save and review later'}));
 expect(screen.getByLabelText('Selected CV')).toHaveTextContent(recent.file_name);
 expect(screen.getByText('Review not finished')).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:/(Continue|Start) review/}));
 expect(screen.getByText(question.question)).toBeVisible();
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeDisabled();
 expect(screen.getByRole('button',{name:'Skip this question'})).toBeDisabled();
 await waitFor(()=>expect(refresh).toBeTypeOf('function'));
 await act(async()=>refresh(conversation));
 expect(screen.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 expect(window.location.search).toBe(`?review=${older.id}`);
 expect(cvApi.openConversation).toHaveBeenCalledWith(expect.objectContaining({cv_id:older.id}),'synthetic-session',expect.any(AbortSignal));
 expect(cvApi.sendMessage).not.toHaveBeenCalled();
 expect(cvApi.select).not.toHaveBeenCalled();
});

it.each([false,true])('keeps the answer draft and any retry identity during reprocessing (interrupted=%s)',async interrupted=>{
 const source=savedCv('reprocessing-chat');let processing=false;
 const current={...emptyConversation,cv_id:source.id,active_question:{id:'existing',item_id:source.items[0].id,title:'Existing topic',question:'What did you do?'}};
 vi.mocked(cvApi.list).mockResolvedValue({cvs:[source],selection:{cv_id:source.id,version:1}});
 vi.mocked(cvApi.get).mockImplementation(async()=>({...source,status:processing?'processing':'ready'}));
 vi.mocked(cvApi.openConversation).mockResolvedValue(current);
 vi.mocked(cvApi.conversation).mockResolvedValue(current);
 renderWorkspace();fireEvent.click(within(await screen.findByRole('region',{name:'Saved CVs'})).getByRole('button',{name:'Review CV'}));
 const input=await screen.findByRole('textbox',{name:'Message Pip'});await waitFor(()=>expect(input).toBeEnabled());
 fireEvent.change(input,{target:{value:'I wrote the import script.'}});
 if(interrupted){
  vi.mocked(cvApi.sendMessage).mockRejectedValueOnce(new TypeError('Response lost.')).mockResolvedValueOnce({...current,revision:2});
  fireEvent.click(screen.getByRole('button',{name:'Send message'}));
  await screen.findByRole('button',{name:'Try again'});
 }
 processing=true;fireEvent(window,new Event('focus'));
 await screen.findByRole('region',{name:'Reading your CV'});
 expect(screen.queryByRole('textbox',{name:'Message Pip'})).not.toBeInTheDocument();
 processing=false;
 await waitFor(()=>expect(screen.getByRole('textbox',{name:'Message Pip'})).toHaveValue('I wrote the import script.'),{timeout:6000});
 if(interrupted){
  const retry=await screen.findByRole('button',{name:'Try again'});
  await waitFor(()=>expect(retry).toBeEnabled());
  fireEvent.click(retry);
  await waitFor(()=>expect(cvApi.sendMessage).toHaveBeenCalledTimes(2));
  expect(vi.mocked(cvApi.sendMessage).mock.calls[1][1]).toEqual(vi.mocked(cvApi.sendMessage).mock.calls[0][1]);
 }
});

describe('upload lock while a CV is analysed',()=>{
 const active=()=>named('active-cv','Active.pdf');
 const analysing=()=>({...named('analysing-cv','Analysing.pdf'),display_name:'Analysing CV',status:'processing' as const,created_at:'2000-01-01T00:00:00Z'});
 it('disables every upload control and explains why while another CV is processing',async()=>{
  vi.mocked(cvApi.list).mockResolvedValue({cvs:[active(),analysing()],selection:{cv_id:'active-cv',version:1}});
  vi.mocked(cvApi.get).mockImplementation(async id=>id==='analysing-cv'?analysing():active());
  renderWorkspace();
  expect(await screen.findByText('Pip is analysing Analysing CV. You can upload another CV once it reaches review.')).toBeVisible();
  expect(screen.getByLabelText('CV document')).toBeDisabled();
  expect(screen.getByRole('button',{name:'Analyse CV'})).toBeDisabled();
  fireEvent.drop(document.querySelector('.skills-dropzone')!,{dataTransfer:{files:[new File(['synthetic'],'resume.pdf')]}});
  expect(screen.queryByRole('heading',{name:'CV selected'})).toBeNull();
  expect(cvApi.upload).not.toHaveBeenCalled();
 });
 it('re-enables upload once the analysed CV reaches review',async()=>{
  let done=false;
  vi.mocked(cvApi.list).mockImplementation(async()=>({cvs:[active(),{...analysing(),status:done?'ready' as const:'processing' as const}],selection:{cv_id:'active-cv',version:1}}));
  vi.mocked(cvApi.get).mockImplementation(async id=>id==='analysing-cv'?{...analysing(),status:done?'ready' as const:'processing' as const}:active());
  renderWorkspace();
  await waitFor(()=>expect(screen.getByLabelText('CV document')).toBeDisabled());
  done=true;
  await waitFor(()=>expect(screen.getByLabelText('CV document')).toBeEnabled(),{timeout:6000});
  expect(screen.queryByText(/Pip is analysing/)).toBeNull();
  fireEvent.change(screen.getByLabelText('CV document'),{target:{files:[new File(['synthetic'],'resume.pdf')]}});
  expect(screen.getByRole('button',{name:'Analyse CV'})).toBeEnabled();
 });
 it('shows the server reason and refreshes saved CVs when an upload is rejected as conflicting',async()=>{
  vi.mocked(cvApi.list).mockResolvedValue({cvs:[active()],selection:{cv_id:'active-cv',version:1}});
  vi.mocked(cvApi.get).mockResolvedValue(active());
  vi.mocked(cvApi.upload).mockRejectedValue(new CvApiError('Another CV is still being analysed. Upload again once it reaches review.',409));
  renderWorkspace();
  fireEvent.change(await screen.findByLabelText('CV document'),{target:{files:[new File(['synthetic'],'resume.pdf')]}});
  const calls=vi.mocked(cvApi.list).mock.calls.length;
  fireEvent.click(screen.getByRole('button',{name:'Analyse CV'}));
  expect(await screen.findByRole('alert')).toHaveTextContent(/^Another CV is still being analysed\. Upload again once it reaches review\.$/);
  await waitFor(()=>expect(vi.mocked(cvApi.list).mock.calls.length).toBeGreaterThan(calls));
  expect(screen.queryByRole('button',{name:'Retry upload'})).toBeNull();
 });
});
