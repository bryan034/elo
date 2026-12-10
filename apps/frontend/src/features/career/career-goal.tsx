"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCareerSession } from './career-session';
import { Icon } from '@/components/ui/icon';
import { useProfile } from '@/features/profile/profile-provider';
import { ApiError } from '@/lib/api/profile';
import { CareerApiError, importCareer, type CareerPreview, type CareerWorkspace } from '@/lib/api/career';
import { careerOperation } from '@/lib/api/career-operation';
import { PENDING_EXTRACTION, forgetExtraction } from './pending-extraction';
import { errorText } from '@/lib/errors';
import { CareerSetupFooter } from './career-setup-footer';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { ProcessingCard, hasFailedTask, type ProgressTask } from '@/components/ui/processing-card';
import { DISCOVERY_ROUTE } from './goal-chooser';
import '@/styles/goal.css';
import '@/styles/career-routes.css';

const methods = [
 { id: 'text', label: 'Paste description', icon: 'doc', hint: 'Paste the full description.', detail: 'Copy the complete description from one job listing, including responsibilities and requirements.' },
 { id: 'url', label: 'Job URL', icon: 'link', hint: 'Start with the link.', detail: 'Import a public job page, then check and edit its description. Some websites block automated access.' },
 { id: 'document', label: 'Upload document', icon: 'up', hint: 'Have the description in a file?', detail: 'Choose a PDF, DOCX or UTF-8 TXT file. We’ll prepare an editable preview for you.' },
] as const;
type Method = typeof methods[number]['id'];
type Draft = { text: string; preview?: CareerPreview };
const MAX_TEXT = 8_000, MAX_FILE = 2 * 1024 * 1024;
const URL_FAILURES = [
 'Oops! URL does not work, try pasting the job description or uploading it as a document!',
 'This link shows more than one job. Open a single job listing, or paste the job description instead.',
 'This job is no longer listed. Try pasting the job description or uploading it as a document.',
];
const importErrorText = (target:Method,cause:unknown) => {
 const message = errorText(cause,'We couldn’t import this. Try again, or paste the job description instead.');
 if(target!=='url'||!message||!(cause instanceof ApiError)||cause.status===401)return message;
 return URL_FAILURES.includes(message)?message:URL_FAILURES[0];
};
const flags = ():Record<Method,boolean> => ({text:false,url:false,document:false});
const messages = ():Record<Method,string> => ({text:'',url:'',document:''});
const empty = (): Record<Method,Draft> => ({text:{text:''},url:{text:''},document:{text:''}});

const PENDING_TTL=2*60*60*1000;
type PendingExtraction={owner:string;body:string;key:string;method:Method;draft:Draft;at:number};
export function pendingExtraction(owner:string):PendingExtraction|null{
 try{
  const value=JSON.parse(window.sessionStorage.getItem(PENDING_EXTRACTION)||'null') as PendingExtraction|null;
  if(value&&value.owner===owner&&Date.now()-value.at<PENDING_TTL&&typeof value.body==='string'&&typeof value.key==='string'&&methods.some(m=>m.id===value.method)&&typeof value.draft?.text==='string')return value;
  if(value)forgetExtraction();
 }catch{}
 return null;
}
function rememberExtraction(value:PendingExtraction){try{window.sessionStorage.setItem(PENDING_EXTRACTION,JSON.stringify(value));}catch{}}

export function CareerGoal({replacing=false}:{replacing?:boolean}={}) {
 const {confirm,dialog}=useConfirm();
 const { token, account } = useProfile(); const owner=account?.id||'';
 const router=useRouter();const {jd,chooseJD}=useCareerSession();
 const [resume]=useState(()=>typeof window!=='undefined'?pendingExtraction(owner):null);
 const [method,setMethod] = useState<Method>(()=>resume?resume.method:typeof window!=='undefined'&&new URLSearchParams(window.location.search).has('job_url')?'url':'text');
 const [drafts,setDrafts] = useState(()=>{const values=empty();if(jd)values.text={text:jd.text};if(resume)values[resume.method]=resume.draft;return values;});
 const [url,setUrl] = useState(()=>typeof window!=='undefined'?new URLSearchParams(window.location.search).get('job_url')||'':''); const [file,setFile] = useState<File>();
 const [errors,setErrors] = useState(messages),[importing,setImporting] = useState(flags),[ready,setReady] = useState(flags);
 const [extracting,setExtracting]=useState(Boolean(resume)),[extractError,setExtractError]=useState('');
 const [tasks,setTasks]=useState<ProgressTask[]>([]);
 const extractController=useRef<AbortController|null>(null),extractKey=useRef<{body:string;key:string}|null>(resume&&{body:resume.body,key:resume.key});
 const controllers = useRef<Record<Method,AbortController|null>>({text:null,url:null,document:null}),requests = useRef<Record<Method,number>>({text:0,url:0,document:0}),activeMethod = useRef(method); const input = useRef<HTMLInputElement>(null);
 activeMethod.current=method;
 const active = methods.find(m=>m.id===method)!; const draft=drafts[method];
 const busy=importing[method],error=errors[method];
 const count=Array.from(draft.text).length; const tooLong=count>MAX_TEXT;
 const hasWork=Boolean(url||file||Object.values(drafts).some(d=>d.text));
 const work = useRef(hasWork); work.current=hasWork&&!extracting;
 useEffect(()=>()=>{for(const id of ['url','document'] as const){requests.current[id]++;controllers.current[id]?.abort();}extractController.current?.abort();},[]);
 useEffect(()=>{if(resume&&token)void runExtraction(resume.body);},[token]);
 useEffect(()=>{
  function unload(event:BeforeUnloadEvent){if(work.current){event.preventDefault();event.returnValue='';}}
  function link(event:MouseEvent){
   const anchor=(event.target as Element | null)?.closest?.('a[href]');
   if(!work.current||!anchor||anchor.getAttribute('target')==='_blank'||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
   const target=new URL(anchor.getAttribute('href')!,location.href);
   if(target.origin===location.origin&&target.pathname===location.pathname)return;
   event.preventDefault();event.stopImmediatePropagation();
   void confirm({title:'Leave this page?',body:'Your temporary preview and input will be discarded.',confirmLabel:'Leave',cancelLabel:'Stay',tone:'danger'}).then(leave=>{if(leave)navigate(anchor,target);});
  }
  function navigate(anchor:Element,target:URL){
   work.current=false;
   if(target.origin===location.origin&&!anchor.hasAttribute('download'))router.push(`${target.pathname}${target.search}${target.hash}`);
   else location.assign(target.href);
  }
  window.addEventListener('beforeunload',unload);document.addEventListener('click',link,true);
  return()=>{window.removeEventListener('beforeunload',unload);document.removeEventListener('click',link,true);};
 },[confirm,router]);
 function resetExtraction(){if(extracting)forgetExtraction();extractController.current?.abort();setExtracting(false);setExtractError('');setTasks([]);}
 function changeMethod(next:Method){resetExtraction();setReady(previous=>({...previous,[next]:false}));setMethod(next);}
 function keyboard(event:KeyboardEvent<HTMLButtonElement>,index:number){
  const move=event.key==='ArrowRight'?(index+1)%3:event.key==='ArrowLeft'?(index+2)%3:event.key==='Home'?0:event.key==='End'?2:null;
  if(move===null)return;event.preventDefault();changeMethod(methods[move].id);document.getElementById(`goal-tab-${methods[move].id}`)?.focus();
 }
 function update(text:string){setExtractError('');setDrafts(previous=>({...previous,[method]:{...previous[method],text}}));}
 async function startImport(event?:FormEvent,selectedFile?:File){
  event?.preventDefault();if(method==='text'||(busy&&!selectedFile))return;
  const target=method,readingFile=selectedFile||file;
  const fail=(message:string)=>setErrors(previous=>({...previous,[target]:message}));
  fail('');
  if(!token){fail('Sign in again to import a description.');return;}
  if(target==='document'&&(!readingFile||!readingFile.size||readingFile.size>MAX_FILE)){fail('Choose a non-empty PDF, DOCX or TXT file up to 2 MiB.');return;}
  if(draft.text&&!await confirm({title:'Replace this preview?',body:'Your edits to the current preview will be lost.',confirmLabel:'Replace',cancelLabel:'Keep editing',tone:'danger'}))return;
  const sequence=++requests.current[target];controllers.current[target]?.abort();const abort=new AbortController();controllers.current[target]=abort;
  setImporting(previous=>({...previous,[target]:true}));
  try{
   let body:string|FormData=JSON.stringify({url});
   if(target==='document'){const form=new FormData();form.set('file',readingFile!);body=form;}
   const preview=await importCareer(target,body,token,abort.signal);
   if(sequence!==requests.current[target])return;
   setDrafts(previous=>({...previous,[target]:{text:preview.text,preview}}));
   if(activeMethod.current!==target)setReady(previous=>({...previous,[target]:true}));
  }catch(cause){if(sequence===requests.current[target]&&!abort.signal.aborted)fail(importErrorText(target,cause));}
  finally{if(sequence===requests.current[target])setImporting(previous=>({...previous,[target]:false}));}
 }
 async function extractGoal(){
  if(!token||extracting||!draft.text.trim()||tooLong)return;
  const body=JSON.stringify({text:draft.text,source_url:draft.preview?.source_url||null,source_kind:method});
  if(extractKey.current?.body!==body)extractKey.current={body,key:crypto.randomUUID()};
  rememberExtraction({owner,body,key:extractKey.current.key,method,draft,at:Date.now()});
  await runExtraction(body);
 }
 async function runExtraction(body:string){
  if(!token||!extractKey.current)return;
  extractController.current?.abort();const abort=new AbortController();extractController.current=abort;
  setExtracting(true);setExtractError('');setTasks([]);
  try{
   await careerOperation<CareerWorkspace>('/workspace/jd',token,{signal:abort.signal,method:'POST',headers:{'Idempotency-Key':extractKey.current.key},body},job=>setTasks(job.tasks||[]));
   if(abort.signal.aborted)return;
   forgetExtraction();chooseJD(null);router.push('/career-goal/chat?source=jd');
  }catch(cause){if(!abort.signal.aborted){forgetExtraction();setTasks(cause instanceof CareerApiError?cause.tasks||[]:[]);setExtractError(errorText(cause,'We couldn’t read a career goal from this description. Try again.'));}}
  finally{if(!abort.signal.aborted)setExtracting(false);}
 }
 async function clear(){
  if(hasWork&&!await confirm({title:'Clear this input?',body:'The temporary input and preview will be removed.',confirmLabel:'Clear input',cancelLabel:'Keep it',tone:'danger'}))return;
  const target=method;requests.current[target]++;controllers.current[target]?.abort();
  setImporting(previous=>({...previous,[target]:false}));setReady(previous=>({...previous,[target]:false}));setErrors(previous=>({...previous,[target]:''}));
  setDrafts(previous=>({...previous,[target]:{text:''}}));
  if(target==='url')setUrl('');
  if(target==='document'){setFile(undefined);if(input.current)input.current.value='';}
 }
 if(extracting||hasFailedTask(tasks)){
  return <section className="page on goal-overview career-briefing" aria-busy={extracting}>
   <section className="briefing-target goal-header" aria-label="Your target role">
    <div className="briefing-target-copy"><p className="briefing-eyebrow">Working towards</p><h1>Working out your career goal</h1></div>
    <div className="briefing-target-actions"><button type="button" className="btn goal-header-btn" onClick={()=>changeMethod(method)}>← Career Goal</button></div>
   </section>
   <ProcessingCard dark title="Skills needed" tasks={tasks} estimateMinutes={5}
    retry={{onRetry:()=>void extractGoal(),disabled:extracting}}
    footer={<CareerSetupFooter tasks={tasks}>
     <p>You can leave this page while Pip keeps working. Your goal conversation will open here when it’s done.</p>
    </CareerSetupFooter>}>
    {extractError&&<p role="alert">{extractError}</p>}
   </ProcessingCard>
  </section>;
 }
 return <section className="page on career-goal">
  {dialog}
  <p className="route-crumb"><Link href={replacing?'/career-goal?new=1':'/career-goal'}>← Change route</Link><span aria-hidden="true">·</span><span>Specific opening</span></p>
  <div className="ptitle"><div><h1>Bring the opportunity into focus.</h1><p className="small goal-lede">Use the full description from one listing: responsibilities, skills and qualifications.</p>{replacing&&<p className="small goal-lede">Your current goal stays saved until the new description is successfully extracted.</p>}</div></div>
  <div className="goal-grid jd-route-grid"><div className="card goal-editor">
   <div className="goal-tabs" role="tablist" aria-label="Job description input method">{methods.map((item,index)=><button key={item.id} id={`goal-tab-${item.id}`} type="button" role="tab" aria-selected={method===item.id} aria-controls="goal-panel" tabIndex={method===item.id?0:-1} onKeyDown={event=>keyboard(event,index)} onClick={()=>changeMethod(item.id)}><Icon name={item.icon}/>{item.label}{method!==item.id&&importing[item.id]&&<span className="goal-tab-badge" aria-hidden="true">Importing…</span>}{method!==item.id&&ready[item.id]&&<span className="goal-tab-dot" aria-hidden="true"/>}</button>)}</div>
   <p className="visually-hidden" aria-live="polite">{methods.filter(item=>item.id!==method).map(item=>importing[item.id]?`${item.label} is importing in the background.`:ready[item.id]?`${item.label} preview is ready.`:'').filter(Boolean).join(' ')}</p>
   <div id="goal-panel" role="tabpanel" aria-labelledby={`goal-tab-${method}`} className="goal-panel">
    <h2>{active.hint}</h2><p className="small goal-help">{active.detail}</p>
    {method!=='text'&&<form className="goal-import" onSubmit={startImport}>
     {method==='url'?<><label htmlFor="job-url">Job description URL</label><input id="job-url" type="url" maxLength={2048} placeholder="https://company.com/careers/your-next-role" value={url} onChange={event=>setUrl(event.target.value)} disabled={busy} required/><p className="small">Public HTTP/HTTPS pages only. We won’t sign into websites or bypass access restrictions.</p></>:<><label htmlFor="job-document">Job description document</label><input ref={input} id="job-document" type="file" accept=".pdf,.docx,.txt" disabled={busy} onChange={event=>{const next=event.target.files?.[0];setFile(next);setErrors(previous=>({...previous,document:''}));if(next)void startImport(undefined,next);}}/><p className="small">PDF, DOCX or UTF-8 TXT · Up to 2 MiB · Scanned PDFs need a text alternative.</p>{file&&<p className="small goal-filename">Selected: {file.name}</p>}</>}
     {(method==='url'||!!error)&&<button className="btn pri" disabled={busy||(method==='url'?!url:!file)}>{busy?'Importing…':method==='url'?'Import job page':'Retry reading document'}</button>}
    </form>}
    {busy&&<p role="status" className="goal-status">{method==='url'?'Importing the job page…':'Reading your document…'}</p>}
    {extractError&&<div role="alert" className="goal-error"><p>{extractError}</p></div>}
    {error&&<div role="alert" className="goal-error"><p>{error}</p>{method==='url'&&<div className="row"><button type="button" className="btn ghost sm" onClick={()=>changeMethod('text')}>Paste description</button><button type="button" className="btn ghost sm" onClick={()=>changeMethod('document')}>Upload document</button></div>}</div>}
    {(method==='text'||draft.text)&&<div className="goal-preview">

     <div className="row between"><label htmlFor="job-description">{method==='text'?'Job description':'Review and edit the preview'}</label><span id="goal-count" className={`small ${tooLong?'error':''}`}>{count.toLocaleString()} / 8,000 characters</span></div>
     <textarea id="job-description" rows={16} placeholder={'Paste one complete job description here…\n\nInclude the responsibilities, skills and qualifications stated in the listing.'} value={draft.text} onChange={event=>update(event.target.value)} aria-describedby="goal-count goal-input-note" aria-invalid={tooLong} spellCheck={false}/>
     <p id="goal-input-note" className="small">{tooLong?'This description exceeds 8,000 characters. Shorten it before using it in a future analysis; your text has not been cut off.':'Keep the original wording, bullet points and line breaks. Review imported content for missing or unrelated sections.'}</p>
     {draft.preview?.notices.map((notice,index)=><p key={index} className="small goal-notice">{notice}</p>)}
    </div>}
    <div className="row between goal-actions"><button type="button" className="btn ghost sm" disabled={!draft.text&&!(method==='url'?url:method==='document'?file:false)} onClick={()=>void clear()}>Clear input</button><button type="button" className="btn pri" disabled={!draft.text.trim()||tooLong||busy||extracting} onClick={()=>void extractGoal()}>{extracting?'Extracting career goal…':extractError?'Retry extraction':'Extract career goal'}</button></div>
   </div>
  </div>
  <aside className="jd-route-aside" aria-label="About this route">
   <section className="card jd-route-steps" aria-labelledby="jd-route-steps-title">
    <h2 id="jd-route-steps-title">What happens next</h2>
    <ol>
     <li><b aria-hidden="true">1</b><div><strong>We extract the role</strong>Title, seniority and the skills the listing asks for.</div></li>
     <li><b aria-hidden="true">2</b><div><strong>You refine it with Pip</strong>Correct anything we got wrong in the goal chat.</div></li>
     <li><b aria-hidden="true">3</b><div><strong>Measure your gap</strong>Compare your Skills Profile against the role.</div></li>
    </ol>
   </section>
   <section className="jd-route-switch" aria-label="Explore careers instead">
    <p>No single listing yet? Explore what fits you first.</p>
    <Link className="btn" href={DISCOVERY_ROUTE}>Explore careers instead<span aria-hidden="true">→</span></Link>
   </section>
  </aside>
  </div>
 </section>;
}
