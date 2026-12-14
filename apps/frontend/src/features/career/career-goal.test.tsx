import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PENDING_EXTRACTION } from './pending-extraction';
import { CareerGoal } from './career-goal';
import {CareerSessionProvider} from './career-session';
const push=vi.fn();
vi.mock('next/navigation',()=>({useRouter:()=>({push,replace:vi.fn()})}));
const renderPage=(node:React.ReactNode)=>(render(<CareerSessionProvider>{node}</CareerSessionProvider>));
import { CareerApiError, importCareer } from '@/lib/api/career';
import { careerOperation } from '@/lib/api/career-operation';
vi.mock('@/lib/api/career-operation',()=>({careerOperation:vi.fn()}));
vi.mock('@/features/profile/profile-provider',()=>({useProfile:()=>({token:'synthetic-session'})}));
vi.mock('@/lib/api/career',async original=>({...await original<typeof import('@/lib/api/career')>(),importCareer:vi.fn(),careerApi:vi.fn(async()=>({goals:[],reviews:[]}))}));
afterEach(()=>{vi.restoreAllMocks();vi.mocked(importCareer).mockClear();});
const preview={kind:'url' as const,text:'Analyst\n• SQL or Python',source_name:'Synthetic Jobs',source_url:'https://example.test/job',notices:['Check for missing content.']};

describe('temporary Career Goal inputs',()=>{
 it('preserves pasted Unicode and whitespace, never submits or stores it, and retains it between tabs',()=>{
  const storage=vi.spyOn(Storage.prototype,'setItem');
  renderPage(<CareerGoal/>);
  const text='  Analyst 🧭\n\n• SQL or Python\n';
  fireEvent.change(screen.getByRole('textbox',{name:'Job description'}),{target:{value:text}});
  expect(screen.getByRole('textbox',{name:'Job description'})).toHaveValue(text);
  fireEvent.click(screen.getByRole('tab',{name:'Job URL'}));
  fireEvent.click(screen.getByRole('tab',{name:'Paste description'}));
  expect(screen.getByRole('textbox',{name:'Job description'})).toHaveValue(text);
  expect(importCareer).not.toHaveBeenCalled();expect(storage).not.toHaveBeenCalled();
  expect(screen.getByRole('button',{name:'Extract career goal'})).toBeEnabled();
 });
 it('counts Unicode characters and retains over-limit input instead of truncating it',()=>{
  renderPage(<CareerGoal/>);
  fireEvent.change(screen.getByRole('textbox',{name:'Job description'}),{target:{value:'🧭'.repeat(8_001)}});
  expect(screen.getByRole('textbox',{name:'Job description'})).toHaveAttribute('aria-invalid','true');
  expect(screen.getByText('8,001 / 8,000 characters')).toBeVisible();
  expect(screen.getByRole('textbox',{name:'Job description'})).toHaveValue('🧭'.repeat(8_001));
 });
 it('imports an editable URL preview and keeps it through a failed replacement',async()=>{
  vi.mocked(importCareer).mockResolvedValueOnce(preview).mockRejectedValueOnce(new Error('This site blocks automated access.'));
  renderPage(<CareerGoal/>);fireEvent.click(screen.getByRole('tab',{name:'Job URL'}));
  fireEvent.change(screen.getByLabelText('Job description URL'),{target:{value:preview.source_url}});
  fireEvent.click(screen.getByRole('button',{name:'Import job page'}));
  await screen.findByRole('textbox',{name:'Review and edit the preview'});
  fireEvent.change(screen.getByRole('textbox',{name:'Review and edit the preview'}),{target:{value:'My edited preview'}});
  fireEvent.click(screen.getByRole('button',{name:'Import job page'}));
  fireEvent.click(within(await screen.findByRole('alertdialog',{name:'Replace this preview?'})).getByRole('button',{name:'Replace'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('blocks automated access');
  expect(screen.getByRole('textbox',{name:'Review and edit the preview'})).toHaveValue('My edited preview');
 });
 it('rejects empty or oversized files before an API call',async()=>{
  vi.mocked(importCareer).mockClear();renderPage(<CareerGoal/>);fireEvent.click(screen.getByRole('tab',{name:'Upload document'}));
  fireEvent.change(screen.getByLabelText('Job description document'),{target:{files:[new File([],'empty.txt',{type:'text/plain'})]}});
  expect(await screen.findByRole('alert')).toHaveTextContent('non-empty');
  fireEvent.change(screen.getByLabelText('Job description document'),{target:{files:[new File([new Uint8Array(2*1024*1024+1)],'large.txt',{type:'text/plain'})]}});
  expect(screen.getByRole('alert')).toHaveTextContent('2 MiB');expect(importCareer).not.toHaveBeenCalled();
 });
 it('submits documents as multipart form data and shows the returned preview',async()=>{
  vi.mocked(importCareer).mockResolvedValue({...preview,kind:'document',source_name:'role.txt'});
  renderPage(<CareerGoal/>);fireEvent.click(screen.getByRole('tab',{name:'Upload document'}));
  const file=new File([new Uint8Array(2*1024*1024)],'role.txt',{type:'text/plain'});
  fireEvent.change(screen.getByLabelText('Job description document'),{target:{files:[file]}});
  await screen.findByRole('textbox',{name:'Review and edit the preview'});
  const args=vi.mocked(importCareer).mock.calls.at(-1)!;expect(args[0]).toBe('document');expect((args[1] as FormData).get('file')).toBe(file);
 });
 it('keeps a URL import running across tab switches and lands the preview in the URL draft',async()=>{
  let resolve!:(value:typeof preview)=>void;let signal!:AbortSignal;
  vi.mocked(importCareer).mockImplementation((_path,_body,_token,abort)=>new Promise(r=>{signal=abort;resolve=r;}));
  renderPage(<CareerGoal/>);fireEvent.click(screen.getByRole('tab',{name:'Job URL'}));
  fireEvent.change(screen.getByLabelText('Job description URL'),{target:{value:preview.source_url}});
  fireEvent.click(screen.getByRole('button',{name:'Import job page'}));
  expect(screen.getByText('Importing the job page…')).toBeVisible();
  expect(screen.queryByText(/cancel/i)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab',{name:'Paste description'}));
  expect(signal.aborted).toBe(false);
  expect(within(screen.getByRole('tab',{name:'Job URL'})).getByText('Importing…')).toBeInTheDocument();
  resolve(preview);
  await waitFor(()=>expect(screen.getByRole('tab',{name:'Job URL'}).querySelector('.goal-tab-dot')).not.toBeNull());
  expect(screen.getByRole('textbox',{name:'Job description'})).toHaveValue('');
  fireEvent.click(screen.getByRole('tab',{name:'Job URL'}));
  expect(screen.getByRole('textbox',{name:'Review and edit the preview'})).toHaveValue(preview.text);
  expect(screen.getByRole('tab',{name:'Job URL'}).querySelector('.goal-tab-dot')).toBeNull();
 });
 it('keeps a document import running across tab switches',async()=>{
  let resolve!:(value:typeof preview)=>void;let signal!:AbortSignal;
  vi.mocked(importCareer).mockImplementation((_path,_body,_token,abort)=>new Promise(r=>{signal=abort;resolve=r;}));
  renderPage(<CareerGoal/>);fireEvent.click(screen.getByRole('tab',{name:'Upload document'}));
  fireEvent.change(screen.getByLabelText('Job description document'),{target:{files:[new File(['role'],'role.txt',{type:'text/plain'})]}});
  expect(screen.getByText('Reading your document…')).toBeVisible();
  fireEvent.click(screen.getByRole('tab',{name:'Job URL'}));
  expect(signal.aborted).toBe(false);
  resolve({...preview,source_name:'role.txt'});
  await waitFor(()=>expect(screen.getByRole('tab',{name:'Upload document'}).querySelector('.goal-tab-dot')).not.toBeNull());
  fireEvent.click(screen.getByRole('tab',{name:'Upload document'}));
  expect(screen.getByRole('textbox',{name:'Review and edit the preview'})).toHaveValue(preview.text);
 });
 it('cancels an import only when the input is cleared',async()=>{
  let signal!:AbortSignal;
  vi.mocked(importCareer).mockImplementation((_path,_body,_token,abort)=>new Promise(()=>{signal=abort;}));
  renderPage(<CareerGoal/>);fireEvent.click(screen.getByRole('tab',{name:'Job URL'}));
  fireEvent.change(screen.getByLabelText('Job description URL'),{target:{value:preview.source_url}});
  fireEvent.click(screen.getByRole('button',{name:'Import job page'}));
  fireEvent.click(screen.getByRole('button',{name:'Clear input'}));
  fireEvent.click(within(await screen.findByRole('alertdialog',{name:'Clear this input?'})).getByRole('button',{name:'Clear input'}));
  await waitFor(()=>expect(signal.aborted).toBe(true));
  expect(screen.getByLabelText('Job description URL')).toHaveValue('');
  expect(screen.queryByText('Importing the job page…')).not.toBeInTheDocument();
 });
 it('supports keyboard tabs and confirms before clearing or following navigation',async()=>{
  push.mockClear();
  renderPage(<><a href="/dashboard">Home</a><CareerGoal/></>);
  fireEvent.keyDown(screen.getByRole('tab',{name:'Paste description'}),{key:'ArrowRight'});
  expect(screen.getByRole('tab',{name:'Job URL'})).toHaveFocus();
  fireEvent.click(screen.getByRole('tab',{name:'Paste description'}));
  fireEvent.change(screen.getByRole('textbox',{name:'Job description'}),{target:{value:'Temporary role'}});
  fireEvent.click(screen.getByRole('button',{name:'Clear input'}));
  fireEvent.click(within(await screen.findByRole('alertdialog',{name:'Clear this input?'})).getByRole('button',{name:'Keep it'}));
  expect(screen.getByRole('textbox',{name:'Job description'})).toHaveValue('Temporary role');
  fireEvent.click(screen.getByRole('link',{name:'Home'}));
  fireEvent.click(within(await screen.findByRole('alertdialog',{name:'Leave this page?'})).getByRole('button',{name:'Stay'}));
  expect(push).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('link',{name:'Home'}));
  fireEvent.click(within(await screen.findByRole('alertdialog',{name:'Leave this page?'})).getByRole('button',{name:'Leave'}));
  await waitFor(()=>expect(push).toHaveBeenCalledWith('/dashboard'));
 });
});

describe('extracting a career goal',()=>{
 const type=()=>fireEvent.change(screen.getByRole('textbox',{name:'Job description'}),{target:{value:'Backend engineer — build APIs with Python.'}});
 it('shows the processing screen as soon as extraction starts and opens the chat after success',async()=>{
  push.mockClear();vi.mocked(careerOperation).mockResolvedValueOnce({} as never);
  renderPage(<CareerGoal/>);
  expect(screen.getByRole('button',{name:'Extract career goal'})).toBeDisabled();
  type();fireEvent.click(screen.getByRole('button',{name:'Extract career goal'}));
  expect(screen.getByRole('region',{name:'Skills needed'})).toBeInTheDocument();
  expect(screen.queryByRole('textbox',{name:'Job description'})).not.toBeInTheDocument();
  await waitFor(()=>expect(push).toHaveBeenCalledWith('/career-goal/chat?source=jd'));
  expect(importCareer).not.toHaveBeenCalled();
 });
 it('stays on this page on failure, keeps the input and offers a retry',async()=>{
  push.mockClear();vi.mocked(careerOperation).mockRejectedValueOnce(new Error('Extraction failed.')).mockResolvedValueOnce({} as never);
  renderPage(<CareerGoal/>);type();
  fireEvent.click(screen.getByRole('button',{name:'Extract career goal'}));
  await screen.findByText('Extraction failed.');
  expect(push).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox',{name:'Job description'})).toHaveValue('Backend engineer — build APIs with Python.');
  fireEvent.click(screen.getByRole('button',{name:'Retry extraction'}));
  await waitFor(()=>expect(push).toHaveBeenCalledWith('/career-goal/chat?source=jd'));
  const keys=vi.mocked(careerOperation).mock.calls.map(c=>(c[2].headers as Record<string,string>)['Idempotency-Key']);
  expect(keys[0]).toBe(keys[1]);
 });
 it('uses the server’s failed extraction task and retries with the same input',async()=>{
  const operation=vi.mocked(careerOperation);
  operation.mockClear().mockRejectedValueOnce(new CareerApiError('Extraction failed.',503,'unavailable',undefined,undefined,[
   {id:'read_jd',label:'Read the job description',status:'done'},
   {id:'skills',label:'Work out the skills needed',status:'failed'},
  ])).mockResolvedValueOnce({} as never);
  renderPage(<CareerGoal/>);type();
  fireEvent.click(screen.getByRole('button',{name:'Extract career goal'}));
  expect(await screen.findByRole('list',{name:'Skills needed tasks'})).toHaveTextContent('Work out the skills needed, failed');
  fireEvent.click(screen.getByRole('button',{name:'Retry: Work out the skills needed'}));
  await waitFor(()=>expect(operation).toHaveBeenCalledTimes(2));
  expect(operation.mock.calls[1][2].headers).toEqual(operation.mock.calls[0][2].headers);
  expect(operation.mock.calls[1][2].body).toBe(operation.mock.calls[0][2].body);
 });
 it('lets the user leave during extraction and reconnects to the same operation on return',async()=>{
  push.mockClear();sessionStorage.clear();vi.mocked(careerOperation).mockClear();
  vi.mocked(careerOperation).mockImplementationOnce(()=>new Promise(()=>{})).mockResolvedValueOnce({} as never);
  const first=renderPage(<><a href="/dashboard">Home</a><CareerGoal/></>);type();
  fireEvent.click(screen.getByRole('button',{name:'Extract career goal'}));
  expect(JSON.stringify([Object.entries(sessionStorage),Object.entries(localStorage)])).not.toContain('Backend engineer');
  expect(screen.getByText(/You can leave this page while Pip keeps working/)).toBeVisible();
  fireEvent.click(screen.getByRole('link',{name:'Home'}));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  first.unmount();
  renderPage(<CareerGoal/>);
  expect(screen.getByRole('region',{name:'Skills needed'})).toBeInTheDocument();
  await waitFor(()=>expect(push).toHaveBeenCalledWith('/career-goal/chat?source=jd'));
  const calls=vi.mocked(careerOperation).mock.calls;
  expect(calls).toHaveLength(2);
  expect((calls[1][2].headers as Record<string,string>)['Idempotency-Key']).toBe((calls[0][2].headers as Record<string,string>)['Idempotency-Key']);
  expect(calls[1][2].body).toBe(calls[0][2].body);
  expect(sessionStorage.getItem(PENDING_EXTRACTION)).toBeNull();
 });
 it('resumes a previously accepted operation without a stored draft or another submission',async()=>{
  const operationId='c'.repeat(32);
  sessionStorage.setItem(PENDING_EXTRACTION,JSON.stringify({owner:'',at:Date.now(),operationId}));
  vi.mocked(careerOperation).mockClear().mockResolvedValueOnce({} as never);
  renderPage(<CareerGoal/>);
  await waitFor(()=>expect(sessionStorage.getItem(PENDING_EXTRACTION)).toBeNull());
  const call=vi.mocked(careerOperation).mock.calls[0];
  expect(call[4]).toBe(operationId);
  expect(call[2].body).toBeUndefined();
  expect(call[2].method).toBeUndefined();
 });
});

const importUrl=async(failure:unknown)=>{
 vi.mocked(importCareer).mockRejectedValueOnce(failure);
 renderPage(<CareerGoal/>);
 fireEvent.change(screen.getByRole('textbox',{name:'Job description'}),{target:{value:'My pasted draft'}});
 fireEvent.click(screen.getByRole('tab',{name:'Job URL'}));
 fireEvent.change(screen.getByLabelText('Job description URL'),{target:{value:preview.source_url}});
 fireEvent.click(screen.getByRole('button',{name:'Import job page'}));
 return screen.findByRole('alert');
};

it('shows the oops message and only the other source buttons when the URL does not work',async()=>{
 const alert=await importUrl(new CareerApiError('The information could not be extracted from this website. Copy and paste the job description instead.',422));
 expect(alert).toHaveTextContent('Oops! URL does not work, try pasting the job description or uploading it as a document!');
 expect(alert).not.toHaveTextContent('still here');
 expect(alert).not.toHaveTextContent('Retry');
 expect(within(alert).getAllByRole('button').map(button=>button.textContent)).toEqual(['Paste description','Upload document']);
 fireEvent.click(within(alert).getByRole('button',{name:'Paste description'}));
 expect(screen.getByRole('tab',{name:'Paste description'})).toHaveAttribute('aria-selected','true');
 expect(screen.getByRole('textbox',{name:'Job description'})).toHaveValue('My pasted draft');
});

it.each([
 'This link shows more than one job. Open a single job listing, or paste the job description instead.',
 'This job is no longer listed. Try pasting the job description or uploading it as a document.',
])('shows the backend message “%s” as sent',async message=>{
 const alert=await importUrl(new CareerApiError(message,422));
 expect(alert).toHaveTextContent(message);
 expect(within(alert).getByRole('button',{name:'Upload document'})).toBeVisible();
});

it('keeps an expired-session message instead of the oops copy',async()=>{
 const alert=await importUrl(new CareerApiError('Your session has expired. Sign in again.',401));
 expect(alert).toHaveTextContent('You’ve been signed out. Sign in again to continue.');
 expect(alert).not.toHaveTextContent('Oops!');
});

describe('job description route',()=>{
 it('links back to the chooser and to discovery instead of the old header buttons',()=>{
  renderPage(<CareerGoal/>);
  expect(screen.getByRole('link',{name:'← Change route'})).toHaveAttribute('href','/career-goal');
  expect(screen.getByRole('link',{name:/Explore careers instead/})).toHaveAttribute('href','/career-goal/discovery');
  expect(screen.getByRole('region',{name:'What happens next'})).toHaveTextContent('We extract the role');
  expect(screen.queryByRole('button',{name:'Continue career conversation'})).not.toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Explore careers'})).not.toBeInTheDocument();
  expect(screen.getByRole('textbox',{name:'Job description'})).toBeVisible();
 });
 it('returns a user replacing a goal to the chooser in replacement mode',()=>{
  renderPage(<CareerGoal replacing/>);
  expect(screen.getByRole('link',{name:'← Change route'})).toHaveAttribute('href','/career-goal?new=1');
  expect(screen.getByText(/current goal stays saved/)).toBeVisible();
 });
});
