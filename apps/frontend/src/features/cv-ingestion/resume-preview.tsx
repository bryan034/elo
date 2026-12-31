"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Icon } from '@/components/ui/icon';
import { notifyPipChatsChanged } from '@/components/layout/pip-chat-events';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { CardSkeleton, EmptyState, PageTitle } from '@/components/ui/workspace-ui';
import { useProfile } from '@/features/profile/profile-provider';
import { cvApi, CvApiError } from '@/lib/api/cv';
import { CvDrafts, type DraftState } from './draft-state';
import { ExtractedResults } from './extracted-results';
import { CvConversationPanel } from './cv-conversation';
import { CvProcessingProgress } from './cv-processing-progress';
import { CvPicker } from './cv-picker';
import { SkillsProfileSummary } from './skills-profile-summary';
import { ReviewFinishing, SkillsProcessing } from './skills-states';
import type { CvDetail, CvList, CvPolicy, CvSummary, Declarations, SkillsProfile } from './types';
import { errorText } from '@/lib/errors';
import { isPremiumRequired, openPremium } from '@/lib/api/premium';
import { billingRedirect } from '@/lib/api/billing';
import { announceInputsChanged, useComparison } from '@/features/assessment/comparison';
import { EvaluationHandoff, evaluationHandoffPending } from '@/features/assessment/evaluation-progress';
import { useBanner } from '@/components/ui/banner';
import { useTrackActivity } from '@/components/layout/workspace-activity';
import { CvLeftOutNotice } from './cv-left-out-notice';
import { prefersReducedMotion } from '@/lib/preferences';

const processing=(status:string)=>status==='queued'||status==='processing';
const mergeCvs=(first:CvList['cvs'],next:CvList['cvs'])=>[...new Map([...first,...next].map(cv=>[cv.id,cv])).values()];
export function ResumePreview() {
 const {token,account}=useProfile();
 return token&&account?<ResumeWorkspace key={`${account.id}:${token}`} token={token} premium={account.account_type==='premium'}/>:null;
}
function ResumeWorkspace({token,premium}:{token:string;premium:boolean}) {
 const waitlist=useProfile().paymentsEnabled===false;
 const {confirm,dialog}=useConfirm();
 const leaving=useRef(false);
 const [drafts] = useState(() => new Map<symbol, DraftState>());
 const hasDraft = useCallback(() => Array.from(drafts.values()).some(draft => draft.dirty), [drafts]);
 const [initialized,setInitialized]=useState(false);
 const [policy,setPolicy]=useState<CvPolicy|null>(null),[list,setList]=useState<CvList|null>(null),[detail,setDetail]=useState<CvDetail|null>(null),[selectedCv,setSelectedCv]=useState<CvDetail|null>(null),[declarations,setDeclarations]=useState<Declarations|null>(null);
 const [banner, show] = useBanner();
 const [policyError,setPolicyError]=useState(''),[listError,setListError]=useState(''),[detailError,setDetailError]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [viewId,setViewId]=useState<string|null>(null),[loading,setLoading]=useState(true),[detailLoading,setDetailLoading]=useState(false),[busy,setBusy]=useState(''),[file,setFile]=useState<File|null>(null),[reuploadTarget,setReuploadTarget]=useState<CvDetail|null>(null);
 const [skillsProfile,setSkillsProfile]=useState<SkillsProfile|null>(null),[skillsError,setSkillsError]=useState('');
 const [chatWorking,setChatWorking]=useState(false);
 const [chatDraft,setChatDraft]=useState('');
 const [chatOpen,setChatOpen]=useState(false),[chatCvId,setChatCvId]=useState<string|null|undefined>(undefined);
 const [reviewLaterId,setReviewLaterId]=useState<string|null>(null);
 const [previewId,setPreviewId]=useState<string|null>(null),[previewCv,setPreviewCv]=useState<CvDetail|null>(null),[previewError,setPreviewError]=useState('');
 const [upgrading,setUpgrading]=useState(false),[upgradeError,setUpgradeError]=useState('');
 const [mountedReviewId,setMountedReviewId]=useState<string|null>(null);
 const waitingForCv=typeof chatCvId==='string'&&(detail?.id!==chatCvId||detail.status!=='ready');
 useEffect(()=>{
  setMountedReviewId(previous=>typeof chatCvId==='string'&&(!waitingForCv||previous===chatCvId)?chatCvId:null);
 },[chatCvId,waitingForCv]);
 const [awaitedId,setAwaitedId]=useState<string|null>(null),[reviewReadyId,setReviewReadyId]=useState<string|null>(null);
 const [summaryOpen,setSummaryOpen]=useState(false);
 const [listRefreshing,setListRefreshing]=useState(false),[moreLoading,setMoreLoading]=useState(false),[moreError,setMoreError]=useState('');
 const loadedPages=useRef(1);
 const resultsPanel=useRef<HTMLElement>(null);
 const uploadRegion = useRef<HTMLElement>(null);
 function jumpToUpload() {
  const panel = uploadRegion.current;
  if (!panel) return;
  panel.focus({ preventScroll: true });
  panel.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
 }
 const viewedCv=useRef(viewId);viewedCv.current=viewId;
 const lifetime=useRef(new AbortController()),listSequence=useRef(0),detailSequence=useRef(0),detailController=useRef<AbortController|null>(null),fileInput=useRef<HTMLInputElement>(null),uploadKey=useRef(crypto.randomUUID()),mutation=useRef<{body:string;id:string}|null>(null),pendingUpload=useRef(false),selectionRef=useRef<string|null>(null);
 const getKey=(body:unknown)=>{const value=JSON.stringify(body);if(mutation.current?.body!==value)mutation.current={body:value,id:crypto.randomUUID()};return mutation.current!.id;};
 const getPolicy=useCallback(async()=>{try{const value=await cvApi.policy(token,lifetime.current.signal);if(!lifetime.current.signal.aborted){setPolicy(value);setPolicyError('');}}catch(cause){if(!lifetime.current.signal.aborted)setPolicyError(errorText(cause, 'Could not load upload policy.'));}},[token]);
 const getSkillsProfile=useCallback(async()=>{try{const value=await cvApi.skillsProfile(token,lifetime.current.signal);if(!lifetime.current.signal.aborted){setSkillsProfile(value);setSkillsError('');}}catch(cause){if(!lifetime.current.signal.aborted)setSkillsError(errorText(cause, 'Could not load your skills profile.'));}},[token]);
 const getDeclarations=useCallback(async()=>{
  const {signal}=lifetime.current;
  const value=await cvApi.declarations(token,signal);
  if(!signal.aborted)setDeclarations(value);
 },[token]);
 const getList=useCallback(async()=>{
  const seq=++listSequence.current,pageCount=loadedPages.current;setListRefreshing(true);setMoreLoading(false);
  try{let value=await cvApi.list(token,lifetime.current.signal);const cursors=new Set<string>();
   for(let page=1;page<pageCount&&value.next_cursor;page++){
    if(lifetime.current.signal.aborted||seq!==listSequence.current)return;
    const cursor=value.next_cursor;if(cursors.has(cursor))throw new Error('Could not finish refreshing saved CVs. Try again.');cursors.add(cursor);
    const next=await cvApi.list(token,lifetime.current.signal,cursor);if(next.next_cursor===cursor)throw new Error('Could not finish refreshing saved CVs. Try again.');value={...next,cvs:mergeCvs(value.cvs,next.cvs)};
   }
   if(lifetime.current.signal.aborted||seq!==listSequence.current)return;setList(value);setListError('');setMoreError('');selectionRef.current=value.selection.cv_id;
   if(value.selection.cv_id){const selected=await cvApi.get(value.selection.cv_id,token,lifetime.current.signal);if(!lifetime.current.signal.aborted&&seq===listSequence.current)setSelectedCv(selected);}else setSelectedCv(null);
  }catch(cause){if(!lifetime.current.signal.aborted&&seq===listSequence.current)setListError(errorText(cause, 'Could not load saved CVs.'));}finally{if(!lifetime.current.signal.aborted&&seq===listSequence.current){setLoading(false);setListRefreshing(false);}}
 },[token]);
 async function loadMore(){
  const cursor=list?.next_cursor;if(!cursor||moreLoading||listRefreshing)return;
  const seq=++listSequence.current;setMoreLoading(true);setMoreError('');
  try{const value=await cvApi.list(token,lifetime.current.signal,cursor);if(lifetime.current.signal.aborted||seq!==listSequence.current)return;
   if(value.next_cursor===cursor)throw new Error('Could not load older CVs. Try again in a moment.');
   setList(previous=>previous?{...previous,cvs:mergeCvs(previous.cvs,value.cvs),next_cursor:value.next_cursor}:previous);loadedPages.current++;
  }catch(cause){if(!lifetime.current.signal.aborted&&seq===listSequence.current)setMoreError(errorText(cause, 'Could not load older CVs.'));}
  finally{if(!lifetime.current.signal.aborted&&seq===listSequence.current)setMoreLoading(false);}
 }
 const getDetail=useCallback(async(id:string)=>{
  const seq=++detailSequence.current;detailController.current?.abort();const controller=new AbortController();detailController.current=controller;setDetailLoading(true);
  try{const value=await cvApi.get(id,token,controller.signal);if(lifetime.current.signal.aborted||seq!==detailSequence.current||viewedCv.current!==id)return;setDetail(value);setDetailError('');
  }catch(cause){if(!lifetime.current.signal.aborted&&!controller.signal.aborted&&seq===detailSequence.current)setDetailError(errorText(cause, 'Could not load this CV.'));}finally{if(!lifetime.current.signal.aborted&&seq===detailSequence.current)setDetailLoading(false);}
 },[token]);
 useEffect(()=>{if(lifetime.current.signal.aborted)lifetime.current=new AbortController();const signal=lifetime.current.signal;listSequence.current++;detailSequence.current++;void Promise.allSettled([getPolicy(),getList(),getDeclarations(),getSkillsProfile()]).then(()=>{if(!signal.aborted)setInitialized(true);});return()=>{lifetime.current.abort();detailController.current?.abort();};},[getPolicy,getList,getDeclarations,getSkillsProfile]);
 useEffect(()=>{
  function unload(event:BeforeUnloadEvent){if(hasDraft()&&!leaving.current){event.preventDefault();event.returnValue='';}}
  function leave(event:MouseEvent){const anchor=(event.target as Element|null)?.closest?.('a[href]');if(!hasDraft()||!anchor||anchor.getAttribute('target')==='_blank'||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;const url=new URL(anchor.getAttribute('href')!,location.href);if(url.pathname===location.pathname&&url.origin===location.origin)return;
   event.preventDefault();event.stopImmediatePropagation();
   void confirm({title:'Leave this page?',body:'Unsaved CV and skills drafts will be discarded.',confirmLabel:'Leave',cancelLabel:'Stay',tone:'danger'}).then(proceed=>{if(proceed){leaving.current=true;location.assign(url.href);}});}
  window.addEventListener('beforeunload',unload);document.addEventListener('click',leave,true);return()=>{window.removeEventListener('beforeunload',unload);document.removeEventListener('click',leave,true);};
 },[hasDraft,confirm]);
 useEffect(()=>{if(!viewId&&list?.selection.cv_id)setViewId(list.selection.cv_id);},[list,viewId]);
 useEffect(()=>{if(viewId||!list||list.selection.cv_id)return;const newest=[...list.cvs].filter(cv=>cv.status==='ready').sort((x,y)=>y.created_at.localeCompare(x.created_at))[0];if(newest)setViewId(newest.id);},[list,viewId]);
 useEffect(()=>{if(viewId)void getDetail(viewId);},[viewId,getDetail]);
 const detailProcessing = Boolean(detail && processing(detail.status));
 const viewedProcessing = Boolean(detail?.id === viewId && detailProcessing);
 const analysingCv = list?.cvs.find(cv => processing(cv.status));
 useTrackActivity('cv', analysingCv?.operation_id ?? (detailProcessing ? detail?.operation_id : list ? null : undefined));
 const uploadLocked = Boolean(analysingCv);
 useEffect(() => {
  if (!list?.cvs.some(cv => processing(cv.status)) && !detailProcessing) return;
  const timer = setInterval(() => {
   void getList();
   if (viewId && (viewedProcessing || list?.cvs.some(cv => cv.id === viewId && processing(cv.status)))) void getDetail(viewId);
  }, 3000);
  return () => clearInterval(timer);
 }, [list, viewId, detailProcessing, viewedProcessing, getList, getDetail]);
 const foregroundRefresh=useRef(false);
 useEffect(()=>{
  async function revalidate(){
   if(document.visibilityState==='hidden'||foregroundRefresh.current||busy||Array.from(drafts.values()).some(draft => draft.busy))return;
   foregroundRefresh.current=true;
   try{await Promise.allSettled([getList(),getDeclarations(),getSkillsProfile(),...(viewedCv.current?[getDetail(viewedCv.current)]:[])]);}
   finally{foregroundRefresh.current=false;}
  }
  window.addEventListener('focus',revalidate);window.addEventListener('online',revalidate);document.addEventListener('visibilitychange',revalidate);
  return()=>{window.removeEventListener('focus',revalidate);window.removeEventListener('online',revalidate);document.removeEventListener('visibilitychange',revalidate);};
 },[busy,drafts,getList,getDeclarations,getSkillsProfile,getDetail]);
 async function refresh(){await Promise.allSettled([getList(),getDeclarations(),getSkillsProfile(),...(viewId?[getDetail(viewId)]:[])]);}
 async function saved(value:CvDetail){const current=viewedCv.current===value.id;if(current)setDetail(value);setList(p=>p?{...p,cvs:p.cvs.map(c=>c.id===value.id?value:c)}:p);if(selectionRef.current===value.id)setSelectedCv(value);setNotice('Changes saved. Dependent results may need review; no analysis was regenerated.');if(current)await getDetail(value.id);}
 async function upload(event?:FormEvent,chosen?:File){
  event?.preventDefault();const picked=chosen??file;if(busy||uploadLocked||!picked||!policy)return;setError('');setNotice('');
  const extension=picked.name.split('.').pop()?.toLowerCase();if(!picked.size||picked.size>policy.max_file_bytes||!policy.formats.includes(extension as 'pdf'|'docx')){setError(`Choose a non-empty ${policy.formats.map(f=>f.toUpperCase()).join(' or ')} file up to ${policy.max_file_bytes/(1024*1024)} MiB.`);return;}
  if(hasDraft()&&!await confirm({title:'Upload this CV?',body:'Unsaved CV and skills drafts will be discarded.',confirmLabel:'Upload',cancelLabel:'Keep editing',tone:'danger'}))return;
  const form=new FormData();form.set('file',picked);form.set('mutation_id',uploadKey.current);if(reuploadTarget){form.set('cv_id',reuploadTarget.id);form.set('expected_version',String(reuploadTarget.version));}setBusy('upload');pendingUpload.current=true;
  try{const value=await cvApi.upload(form,token,lifetime.current.signal);if(lifetime.current.signal.aborted)return;viewedCv.current=value.id;detailSequence.current++;detailController.current?.abort();setViewId(value.id);setDetail(value);setDetailError('');setChatDraft('');setChatCvId(value.id);setChatOpen(true);reviewUrl(value.id);setFile(null);setReuploadTarget(null);if(fileInput.current)fileInput.current.value='';uploadKey.current=crypto.randomUUID();pendingUpload.current=false;show('Upload saved. Your CV review will start when processing finishes. New CVs become active once processed.');await getList();}
  catch(cause){
   if(lifetime.current.signal.aborted)return;
   if(isPremiumRequired(cause)||cause instanceof CvApiError&&cause.code==='cv_monthly_allowance'){
    pendingUpload.current=false;uploadKey.current=crypto.randomUUID();
    if(cause instanceof CvApiError&&cause.code==='cv_monthly_allowance')setError(cause.message);
   }else if(cause instanceof CvApiError&&cause.status===409){
    pendingUpload.current=false;uploadKey.current=crypto.randomUUID();setError(cause.message);await getList();
   }else setError(`${errorText(cause, 'The upload response was interrupted.')} Check saved status before retrying this file. Retry keeps the same request identity.`);
  }
  finally{if(!lifetime.current.signal.aborted)setBusy('');}
 }
 async function select(id:string){
  if(!list||busy)return;
  const candidate=list.cvs.find(cv=>cv.id===id);
  if(!candidate||candidate.status!=='ready')return;
  if(candidate.profile_reviewed_effective_version!==candidate.effective_version&&!await confirm({title:'Make this your active CV?',body:'It hasn’t been reviewed in its current form, so Pip may infer skills or experience levels you don’t have. Review and clarify its details before relying on it.',confirmLabel:'Make active anyway',cancelLabel:'Review first',tone:'danger'}))return;
  const body={cv_id:id,expected_version:list.selection.version};setBusy(`select:${id}`);setError('');setNotice('');
  try{const value=await cvApi.select({...body,mutation_id:getKey(body)},token,lifetime.current.signal);if(lifetime.current.signal.aborted)return;selectionRef.current=value.cv_id;setList(p=>p?{...p,selection:value}:p);show('This is now your active CV. Your skill evaluation updates once its review is finished.');announceInputsChanged();await getList();}
  catch(cause){if(!lifetime.current.signal.aborted){setError(errorText(cause, 'Could not select this CV.'));if(cause instanceof CvApiError&&cause.status===409)await getList();}}
  finally{if(!lifetime.current.signal.aborted)setBusy('');}
 }
 async function activate(id:string){
  await select(id);
  if(lifetime.current.signal.aborted||selectionRef.current!==id||chatOpen||hasDraft()||viewedCv.current===id)return;
  viewedCv.current=id;detailSequence.current++;detailController.current?.abort();setDetail(null);setViewId(id);
 }
 function renamed(value:CvDetail){setList(previous=>previous?{...previous,cvs:previous.cvs.map(item=>item.id===value.id?value:item)}:previous);if(viewedCv.current===value.id)setDetail(value);if(selectionRef.current===value.id)setSelectedCv(value);setPreviewCv(previous=>previous?.id===value.id?value:previous);}
 async function upgrade(){
  if(upgrading)return;setUpgrading(true);setUpgradeError('');
  try{const url=await billingRedirect('checkout',token,lifetime.current.signal);if(!lifetime.current.signal.aborted)window.location.assign(url);}
  catch(cause){if(!lifetime.current.signal.aborted){setUpgradeError(errorText(cause,'Could not open checkout. Try again.'));setUpgrading(false);}}
 }
 async function retry(){
  if(!detail||busy||uploadLocked)return;const body={expected_version:detail.version};setBusy('retry');setError('');
  try{const value=await cvApi.retry(detail.operation_id,{...body,mutation_id:getKey({id:detail.operation_id,...body})},token,lifetime.current.signal);if(!lifetime.current.signal.aborted){saved(value);await getList();}}
  catch(cause){if(!lifetime.current.signal.aborted)setError(errorText(cause, 'Could not retry this CV.'));}
  finally{if(!lifetime.current.signal.aborted)setBusy('');}
 }
 async function deleteCv(cv:CvList['cvs'][number]){
  if(busy)return;
  if(!await confirm({title:`Delete ${cv.file_name}?`,body:`This permanently removes the original file, extraction, corrections, clarifications and CV conversations, and cannot be undone. Manual skills and existing analyses and roadmaps stay.${premium?'':' It also doesn’t restore this month’s Free upload allowance, so your next upload is available next calendar month.'}`,confirmLabel:'Delete CV',cancelLabel:'Keep CV',tone:'danger'}))return;
  const body={expected_version:cv.version};setBusy(`delete:${cv.id}`);setError('');setNotice('');
  try{
   const result=await cvApi.delete(cv.id,{...body,mutation_id:getKey({operation:'delete',id:cv.id,...body})},token,lifetime.current.signal);
   notifyPipChatsChanged();
   if(lifetime.current.signal.aborted)return;
   listSequence.current++;selectionRef.current=result.selection.cv_id;
   setList(previous=>previous?{...previous,cvs:previous.cvs.filter(item=>item.id!==cv.id),selection:result.selection}:previous);
   setSelectedCv(previous=>previous?.id===cv.id?null:previous);
   setPreviewId(previous=>previous===cv.id?null:previous);
   if(viewedCv.current===cv.id){setSummaryOpen(false);viewedCv.current=null;detailSequence.current++;detailController.current?.abort();setViewId(null);setDetail(null);if(chatCvId===cv.id){setChatOpen(false);setChatDraft('');setChatCvId(undefined);}setDetailLoading(false);setDetailError('');}
   if(reuploadTarget?.id===cv.id){setReuploadTarget(null);setFile(null);if(fileInput.current)fileInput.current.value='';uploadKey.current=crypto.randomUUID();pendingUpload.current=false;}
   show('CV deleted. Manual capabilities and existing analysis/roadmap snapshots remain. No replacement CV was selected.');
   await getList();
  }catch(cause){if(!lifetime.current.signal.aborted){setError(errorText(cause, 'We couldn’t delete this CV. Try again.'));if(cause instanceof CvApiError&&cause.status===409)await getList();}}
  finally{if(!lifetime.current.signal.aborted)setBusy('');}
 }
 function reviewUrl(id:string){const url=new URL(window.location.href);url.searchParams.set('review',id);url.searchParams.delete('cv');url.searchParams.delete('uploaded');if(url.href!==window.location.href)window.history.pushState(null,'',url);}
 function closeReview(){setChatOpen(false);const url=new URL(window.location.href);url.searchParams.delete('review');url.searchParams.delete('uploaded');window.history.replaceState(null,'',url);requestAnimationFrame(()=>{const heading=document.querySelector<HTMLElement>('.cv-workspace h1');heading?.setAttribute('tabindex','-1');heading?.focus();});}
 async function reviewLater(unconfirmed=false){
  if(unconfirmed&&!await confirm({title:'Leave the review?',body:'We couldn’t confirm that your last message was saved. Reopen this CV to retry sending it.',confirmLabel:'Leave',cancelLabel:'Stay',tone:'danger'}))return;
  if(!unconfirmed&&chatDraft.trim()&&!await confirm({title:'Leave the review?',body:'Your unsent text stays here while this page is open.',confirmLabel:'Leave',cancelLabel:'Stay'}))return;
  setReviewLaterId(chatCvId??null);
  setNotice(unconfirmed?'Reopen this CV in this tab to check the interrupted send.':'');
  closeReview();
 }
 const restoreRoute=useRef<()=>void>(()=>{});
 restoreRoute.current=()=>{
  const params=new URL(window.location.href).searchParams;
  const reviewId=params.get('review'),resultsId=params.get('cv');
  if(reviewId&&reviewId!=='manual')void review(reviewId,false);
  else if(resultsId)void openResults(resultsId,false);
  else{setChatOpen(false);setSummaryOpen(false);}
 };
 useEffect(()=>{const restore=()=>restoreRoute.current();restore();window.addEventListener('popstate',restore);return()=>window.removeEventListener('popstate',restore);},[]);
 useEffect(()=>{
  if(!chatOpen||!chatCvId)return;
  const frame=requestAnimationFrame(()=>document.querySelector<HTMLElement>('.cv-review-screen .cv-chat h2')?.focus());
  return()=>cancelAnimationFrame(frame);
 },[chatOpen,chatCvId]);
 async function review(id:string,updateUrl=true){if(busy)return;if(chatCvId===id&&viewId===id){setChatOpen(true);if(updateUrl)reviewUrl(id);requestAnimationFrame(()=>{if(list?.cvs.find(cv=>cv.id===id)?.status!=='ready'){window.scrollTo?.({top:0});return;}document.querySelector('.cv-chat')?.scrollIntoView?.({block:'start'});});return;}if(hasDraft()&&!await confirm({title:'Leave this CV?',body:'Its unsaved draft will be discarded.',confirmLabel:'Leave',cancelLabel:'Stay',tone:'danger'}))return;setSummaryOpen(false);viewedCv.current=id;detailSequence.current++;detailController.current?.abort();setViewId(id);setDetail(null);setDetailError('');if(chatCvId!==id)setChatDraft('');setChatCvId(id);setChatOpen(true);if(updateUrl)reviewUrl(id);if(id===viewId)void getDetail(id);requestAnimationFrame(()=>{if(list?.cvs.find(cv=>cv.id===id)?.status!=='ready'){window.scrollTo?.({top:0});return;}document.querySelector('.cv-chat')?.scrollIntoView?.({block:'start'});});}
 async function inspectCv(id:string){
  if(busy)return false;
  const switchingReview=typeof chatCvId==='string'&&chatCvId!==id;
  if((viewedCv.current!==id||switchingReview)&&hasDraft()&&!await confirm({title:'Leave this CV?',body:'Its unsaved draft will be discarded.',confirmLabel:'Leave',cancelLabel:'Stay',tone:'danger'}))return false;
  if(switchingReview){setChatCvId(undefined);setChatDraft('');}
  if(viewedCv.current!==id||detail?.id!==id){
   viewedCv.current=id;detailSequence.current++;detailController.current?.abort();setViewId(id);setDetail(null);
   if(id===viewId)void getDetail(id);
  }
  setSummaryOpen(true);
  return true;
 }
 function closeResults(updateUrl=true){
  setSummaryOpen(false);
  if(updateUrl){const url=new URL(window.location.href);if(url.searchParams.has('cv')){url.searchParams.delete('cv');window.history.pushState(null,'',url);}}
  requestAnimationFrame(()=>document.getElementById('your-cvs')?.scrollIntoView?.({block:'start'}));
 }
 async function openResults(id:string,updateUrl=true){
  if(!await inspectCv(id))return;
  setChatOpen(false);
  if(updateUrl){
   const url=new URL(window.location.href);
   url.searchParams.delete('review');url.searchParams.delete('uploaded');url.searchParams.set('cv',id);
   if(url.href!==window.location.href)window.history.pushState(null,'',url);
  }
  requestAnimationFrame(()=>{
   resultsPanel.current?.querySelector<HTMLElement>('h1')?.focus();
   resultsPanel.current?.scrollIntoView?.({block:'start'});
  });
 }
 async function reupload(value:CvDetail){if(uploadLocked)return;if(!premium){openPremium('cv');return;}if(hasDraft()&&!await confirm({title:'Reprocess this source?',body:'Its unsaved draft will be discarded.',confirmLabel:'Reprocess',cancelLabel:'Keep editing',tone:'danger'}))return;setReuploadTarget(value);setFile(null);if(fileInput.current){fileInput.current.value='';fileInput.current.focus();}uploadKey.current=crypto.randomUUID();setError('');}
 async function saveCvProfile(){const source=detail??selectedCv;if(!source||busy||chatWorking)return;const body={expected_version:source.version};setBusy('cv-profile');setSkillsError('');try{const value=await cvApi.saveCvProfile(source.id,{...body,mutation_id:getKey({operation:'cv-profile',id:source.id,...body})},token,lifetime.current.signal);if(!lifetime.current.signal.aborted){show('CV review saved');if(viewedCv.current===source.id)setDetail(value);if(selectionRef.current===source.id)setSelectedCv(value);await getList();}}catch(cause){if(!lifetime.current.signal.aborted){setSkillsError(errorText(cause, 'Your CV review didn’t save. Try again.'));if(cause instanceof CvApiError&&cause.status===409){mutation.current=null;await refresh();}}}finally{if(!lifetime.current.signal.aborted)setBusy('');}}
 async function saveProfile(){if(!skillsProfile||busy||chatWorking)return;const body={expected_version:skillsProfile.version,status:'saved' as const,areas:skillsProfile.areas,entries:skillsProfile.entries};setBusy('profile');setSkillsError('');try{const value=await cvApi.saveSkillsProfile({...body,mutation_id:getKey({operation:'skills-profile',...body})},token,lifetime.current.signal);if(!lifetime.current.signal.aborted){setSkillsProfile(value);show('Skills Profile saved');await getDeclarations();}}catch(cause){if(!lifetime.current.signal.aborted){setSkillsError(errorText(cause, 'Your Skills Profile didn’t save. Your draft is still here — try again.'));if(cause instanceof CvApiError&&cause.status===409){mutation.current=null;await getSkillsProfile();}}}finally{if(!lifetime.current.signal.aborted)setBusy('');}}
 function selectDroppedFile(value:File){if(busy||uploadLocked||!policy)return;if(value.size>policy.max_file_bytes){setError(`This file exceeds the ${policy.max_file_bytes/(1024*1024)} MiB limit. Choose a smaller file.`);return;}setFile(value);uploadKey.current=crypto.randomUUID();pendingUpload.current=false;setError('');}
 const firstUpload=Boolean(list&&!list.cvs.length&&(skillsProfile||skillsError)&&!skillsProfile?.entries.length&&(!skillsProfile||skillsProfile.status==='empty')&&!declarations?.declarations.length&&!chatOpen);
 const readingCv=list&&!list.selection.cv_id&&!skillsProfile?.entries.length?list.cvs.find(cv=>cv.id===viewId&&processing(cv.status))??list.cvs.find(cv=>processing(cv.status)):undefined;
 const [dragging,setDragging]=useState(false);
 const atCapacity=premium&&Boolean(policy?.max_saved_cvs&&list&&!reuploadTarget&&list.cvs.length>=policy.max_saved_cvs);
 const processingWait=Boolean(chatOpen&&waitingForCv&&typeof chatCvId==='string'&&detail?.id===chatCvId&&processing(detail.status)&&!detailError);
 const holdForQuestion=Boolean(chatOpen&&!waitingForCv&&typeof chatCvId==='string'&&awaitedId===chatCvId&&reviewReadyId!==chatCvId&&!detailError);
 const waitingProcessing=processingWait||holdForQuestion;
 useEffect(()=>{if(processingWait&&typeof chatCvId==='string')setAwaitedId(chatCvId);},[processingWait,chatCvId]);
 const markReviewReady=useCallback(()=>setReviewReadyId(chatCvId??null),[chatCvId]);
 const shownCv=waitingProcessing?list?.cvs.find(cv=>cv.id===chatCvId)??detail:readingCv;
 const readingId=readingCv?.id;
 useEffect(()=>{if(!viewId&&readingId)setViewId(readingId);},[viewId,readingId]);
 const recentReview=list?.cvs.find(cv=>cv.id===reviewLaterId)??(detail?.id===reviewLaterId?detail:undefined)??list?.cvs.find(cv=>cv.status!=='failed');
 const summaryCv=detail??selectedCv,unfinished=Boolean(summaryCv&&summaryCv.status==='ready'&&summaryCv.profile_reviewed_effective_version!==summaryCv.effective_version);
 const inSummary=!(shownCv&&!firstUpload)&&!firstUpload&&!unfinished&&(!chatOpen||waitingProcessing);
 const activeCv = detail?.id === list?.selection.cv_id ? detail : selectedCv;
 const comparison = useComparison(token, initialized ? `${list?.selection.version}:${activeCv?.id}:${activeCv?.version}:${activeCv?.profile_reviewed_effective_version}:${skillsProfile?.version}:${declarations?.version}` : undefined);
 const refreshReview = useCallback(() => {
  if (chatCvId) void getDetail(chatCvId);
 }, [chatCvId, getDetail]);
 const activeReview = chatOpen && chatCvId && activeCv?.id === chatCvId ? activeCv : null;
 const reviewProcessing = activeReview && (activeReview.profile_reviewed_effective_version !== activeReview.effective_version
  ? <ReviewFinishing cv={activeReview} refresh={refreshReview}/>
  : evaluationHandoffPending(comparison) ? <EvaluationHandoff dark comparison={comparison} title="Pip is evaluating your skills"
   footer={<p>Your skill levels will be ready when Pip finishes comparing them with your Career Goal.</p>}/>
   : null);
 const reviewLevels = detail && comparison.context?.inputs?.cv_id === detail.id ? comparison.context.skill_levels : null;
 const previewTarget=previewId&&previewId!==summaryCv?.id&&list?.cvs.some(cv=>cv.id===previewId)?previewId:null;
 const previewVersion=list?.cvs.find(cv=>cv.id===previewTarget)?.version;
 useEffect(()=>{
  if(!previewTarget)return;
  const controller=new AbortController();setPreviewError('');
  cvApi.get(previewTarget,token,controller.signal).then(value=>{if(!controller.signal.aborted)setPreviewCv(value);}).catch(cause=>{if(!controller.signal.aborted)setPreviewError(errorText(cause,'Could not load this CV.'));});
  return()=>controller.abort();
 },[previewTarget,previewVersion,token]);
 const panelCvId=previewTarget??summaryCv?.id??null;
 const panelCv=previewTarget?(previewCv?.id===previewTarget?previewCv:null):summaryCv;
 const savedCvs=<>{loading&&<CardSkeleton label="Loading saved CVs…"/>}{listError&&<div role="alert" className="cv-error"><p>{listError}</p><button className="btn ghost sm" onClick={()=>void getList()}>Retry saved CVs</button></div>}
  {list&&<CvPicker cvs={summaryCv&&!list.cvs.some(cv=>cv.id===summaryCv.id)?[...list.cvs,summaryCv]:list.cvs} activeId={list.selection.cv_id} shownId={panelCvId} busy={Boolean(busy)} token={token} preview={id=>setPreviewId(id===summaryCv?.id?null:id)} makeActive={id=>void activate(id)} review={(cv:CvSummary)=>{if(cv.status==='failed')void inspectCv(cv.id);else void review(cv.id);}} results={id=>void openResults(id)} remove={cv=>void deleteCv(cv)} saved={renamed} refresh={getList} more={list.next_cursor?{load:()=>void loadMore(),loading:moreLoading||listRefreshing}:null}/>}
  {moreError&&<p role="alert" className="cv-error">{moreError}</p>}{previewTarget&&previewError&&<p role="alert" className="cv-error">{previewError}</p>}</>;
 const allowance=premium?null:policy?.upload_allowance??null;
 const allowanceUsed=Boolean(allowance&&allowance.used>=allowance.monthly_limit&&!reuploadTarget);
 const resetsOn=allowance?new Date(allowance.resets_at).toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'Asia/Singapore'}):'';
 const monthlyLimit=allowance?.monthly_limit??1;
 const formats=policy?policy.formats.map(f=>f.toUpperCase()).join(' or '):'';
 const fileHandling=policy?.original_retention_hours != null
  ? `We keep your original file private for ${policy.original_retention_hours} hours. Your extracted text stays saved until you delete this CV or your account.`
  : 'We keep your original file and extracted text private until you delete this CV or your account.';
 const uploadContent=<section key="upload-panel" className="card pad cv-upload-panel" ref={uploadRegion} tabIndex={-1} aria-label="Upload your CV">{policy?<><form className="cv-form" onSubmit={upload}>
  {list?.cvs.length?<p className="ws-section-eyebrow">Replace</p>:null}
  <h2>{file?'CV selected':list?.cvs.length?'Upload a new CV':'Upload your CV'}</h2>
  {reuploadTarget&&<div className="cv-warning"><p>Re-uploading the exact source for {reuploadTarget.file_name} · CV {reuploadTarget.id}. Its saved corrections and removals will be preserved. A changed document needs a separate upload.</p><button type="button" className="btn ghost sm" disabled={Boolean(busy)} onClick={()=>{setReuploadTarget(null);uploadKey.current=crypto.randomUUID();}}>Cancel source re-upload</button></div>}
  <div className={`skills-dropzone${dragging?' is-over':''}${file?' has-file':''}${allowanceUsed||uploadLocked?' is-off':''}`} aria-disabled={uploadLocked||undefined} onDragOver={event=>{event.preventDefault();if(!allowanceUsed&&!uploadLocked)setDragging(true);}} onDragLeave={()=>setDragging(false)} onDrop={event=>{event.preventDefault();setDragging(false);if(uploadLocked)return;if(allowanceUsed){openPremium('cv');return;}if(event.dataTransfer.files.length===1)selectDroppedFile(event.dataTransfer.files[0]);else setError('Choose one CV at a time.');}}>
   <span className={`skills-drop-icon${file?' is-done':''}`} aria-hidden="true"><Icon name={file?'check':'up'}/></span>
   {file?<p className="skills-file-chip" role="status"><Icon name="doc"/><strong>{file.name}</strong><span>{file.size<1024*1024?`${Math.max(1,Math.round(file.size/1024))} KB`:`${(file.size/(1024*1024)).toFixed(1)} MB`}</span></p>
    :allowanceUsed?<><p className="skills-drop-title">Next upload available {resetsOn}</p><p className="skills-drop-hint">You’ve used this month’s free upload</p></>
    :<><p className="skills-drop-title skills-drop-drag">Drag a {formats} here</p><p className="skills-drop-hint"><span className="skills-drop-drag">or choose a file · </span><span className="skills-drop-touch">{formats}, </span>up to {policy.max_file_bytes/(1024*1024)} MiB</p></>}
   {allowanceUsed?<button type="button" className="btn pri sm skills-drop-choose" disabled={Boolean(busy)||uploadLocked} onClick={()=>openPremium('cv')}>Choose CV file</button>
   :<label className={`btn${file?'':' pri'} sm skills-drop-choose`}>{file?'Choose a different file':'Choose CV file'}<input ref={fileInput} id="cv-document" aria-label="CV document" type="file" accept={policy.formats.map(f=>`.${f}`).join(',')} disabled={Boolean(busy)||uploadLocked} onChange={e=>{const value=e.target.files?.[0];if(value)selectDroppedFile(value);else setFile(null);}}/></label>}
  </div>
  <p className="small">Text-based {formats} only.<span className="skills-file-wide"> {fileHandling}</span></p>
  <details className="skills-file-handling"><summary>How we handle your file</summary><p className="small">{fileHandling}</p></details>
  {premium?<p className="small">You can save up to {policy.max_saved_cvs} CVs{list?` (${list.cvs.length} saved)`:''}.</p>:<div className="cv-quota">
   <p><b>Free plan: {monthlyLimit===1?'1 CV upload':`${monthlyLimit} CV uploads`} per month.</b></p>
   {allowance&&<span className="cv-quota-meter" aria-hidden="true"><i style={{width:`${Math.min(100,Math.round(100*allowance.used/allowance.monthly_limit))}%`}}/></span>}
   <p>{allowance?`${Math.min(allowance.used,allowance.monthly_limit)} of ${allowance.monthly_limit} used · resets ${resetsOn}. `:''}Deleting a CV doesn’t restore it. {waitlist?<button type="button" className="cv-quota-upgrade" onClick={()=>openPremium('cv')}>Upgrade to Premium</button>:<button type="button" className="cv-quota-upgrade" aria-busy={upgrading} disabled={upgrading} onClick={()=>void upgrade()}>{upgrading?'Opening checkout…':'Upgrade to Premium'}</button>} for more CVs.</p>
   {upgradeError&&<p role="alert" className="cv-error">{upgradeError}</p>}
  </div>}
  {analysingCv&&<p className="cv-warning cv-analysing" role="status">Pip is analysing {analysingCv.display_name??analysingCv.file_name}. You can upload another CV once it reaches review.</p>}
  {atCapacity&&<p className="cv-warning" role="status">You’ve saved {policy.max_saved_cvs} of {policy.max_saved_cvs} CVs. Delete a saved CV before uploading another.</p>}
  {!policy.extraction_configured&&<p className="cv-warning">CV extraction is not configured on this server. Your existing saved CVs and manual capabilities remain available. New files cannot be processed until it is configured.</p>}
  {(file||!allowanceUsed)&&<button className="btn pri" disabled={!file||Boolean(busy)||uploadLocked||!policy.extraction_configured||atCapacity||allowanceUsed}><Icon name="up"/>{busy==='upload'?'Uploading…':pendingUpload.current?'Retry upload':reuploadTarget?'Re-upload same source':'Analyse CV'}</button>}
 {firstUpload&&!file&&<p className="cv-upload-hint">Pip reads it in a minute or two, then asks a few quick questions.</p>}
 </form></>:<p className="small">{policyError||'Loading supported formats and upload limit…'}</p>}{policyError&&<button className="btn ghost sm" onClick={()=>void getPolicy()}>Retry upload settings</button>}</section>;
 const uploadPanel=uploadContent;
 return <CvDrafts.Provider value={drafts}>{banner}{dialog}<CvLeftOutNotice cv={detail}/><section aria-busy={!initialized} className={`page on cv-workspace${chatOpen&&!waitingProcessing?' cv-review-screen':''}`}><div hidden={(chatOpen&&!waitingProcessing)||summaryOpen}>
  {(!chatOpen||waitingProcessing)&&(shownCv&&!firstUpload?<SkillsProcessing token={token} title={<PageTitle title="Skills Profile" info="Levels come from your CV and review answers; practical competence hasn’t been tested. A missing detail is uncertain, not absent. Job-specific evaluation happens against your Career Goal."/>} cv={shownCv} busy={Boolean(busy)} cancel={()=>{const item=list?.cvs.find(cv=>cv.id===shownCv.id);if(item)void deleteCv(item);}} review={waitingProcessing?undefined:()=>void review(shownCv.id)}/>:<SkillsProfileSummary firstUpload={firstUpload} token={token} comparison={comparison} title={<PageTitle title="Skills Profile" info="Levels come from your CV and review answers; practical competence hasn’t been tested. A missing detail is uncertain, not absent. Job-specific evaluation happens against your Career Goal."/>} profile={skillsProfile} cv={summaryCv} activeCv={activeCv?.id === list?.selection.cv_id ? activeCv : null} onJumpToUpload={jumpToUpload} recentReview={recentReview} declarations={declarations} error={skillsError} activeCvId={list?.selection.cv_id??null} cvPicker={savedCvs} shownCv={panelCv} uploadPanel={uploadPanel} onSkillsChanged={()=>void refresh()} review={review} retry={()=>void getSkillsProfile()} save={()=>void saveProfile()} saving={busy==='profile'} saveCv={()=>void saveCvProfile()} savingCv={busy==='cv-profile'} pending={chatWorking}/>)}
  <div>
  <p aria-label="Selected CV" className={`small cv-baseline-status${firstUpload||readingCv||inSummary?' cv-visually-hidden':''}`}>{list?.selection.cv_id?<>Active CV: <strong>{list.cvs.find(cv=>cv.id===list.selection.cv_id)?.display_name??list.cvs.find(cv=>cv.id===list.selection.cv_id)?.file_name??selectedCv?.display_name??selectedCv?.file_name??'Saved CV'}</strong></>:list?'No active CV yet.':''}</p>
  {!inSummary&&<div className={`cv-top-grid${firstUpload?' is-first-upload':''}`} id="your-cvs" data-tour="skills-profile">{uploadPanel}
   {!firstUpload&&<section className="card pad cv-saved-panel" aria-label="Saved CVs"><p className="ws-section-eyebrow">Your CV</p><h2>Saved CVs</h2><p className="small">Pip uses your <strong>active CV</strong> for your skills, goal match and roadmap.</p>{savedCvs}{list&&!list.cvs.length&&<EmptyState icon="doc" title="No saved CV yet">Upload a readable CV.</EmptyState>}</section>}
  </div>}
  {busy==='upload'&&<p role="status" className="cv-notice">Uploading the file. Once accepted, processing status is saved and can be checked after returning.</p>}{error&&<div role="alert" className="cv-error">{error}</div>}{notice&&<p role="status" className="cv-notice">{notice}</p>}
  {!inSummary && detail && !readingCv && detail.id!==list?.selection.cv_id && <p className="cv-viewing-notice">Reviewing <strong>{detail.file_name}</strong>. {list?.selection.cv_id?'Your active CV stays unchanged until you make a different one active.':'Make this ready CV active when you want to use it for analysis.'}</p>}
   </div></div>
  {summaryOpen&&viewId&&<section className="cv-results-page" aria-label="Extracted results" ref={resultsPanel}>
   {detailLoading&&!detail&&<p role="status">Loading this CV…</p>}
   {detailError&&<div role="alert" className="cv-error"><p>{detailError}</p><div className="row cv-actions"><button className="btn ghost sm" onClick={()=>void getDetail(viewId)}>Retry this CV</button><button type="button" className="btn ghost sm" onClick={()=>closeResults()}>Back to Skills Profile</button></div></div>}
   {detail&&detail.id===viewId&&(detail.status==='ready'?<ExtractedResults cv={detail} skillLevels={reviewLevels} onBack={()=>closeResults()}>
    {detail.id!==list?.selection.cv_id&&<p className="cv-warning">This is not your active CV, so it does not feed your analysis until you make it active.</p>}
    {detail.notices?.map((text,index)=><p className="cv-warning" key={index}>{text}</p>)}
   </ExtractedResults>:<section className="card pad" role={processing(detail.status)?'status':undefined}>
    <button type="button" className="btn ghost sm" onClick={()=>closeResults()}>Back to Skills Profile</button>
    {processing(detail.status)?<><h2>Processing {detail.file_name}</h2><p className="small">Your upload is saved. Your previous active CV stays in use.</p><CvProcessingProgress cv={detail} destination="results"/></>:<><h2>Processing failed: {detail.file_name}</h2><CvProcessingProgress cv={detail} destination="results" retry={detail.source_available&&detail.error?.retryable?{onRetry:()=>void retry(),disabled:Boolean(busy)||uploadLocked}:undefined} footer={detail.source_available&&detail.error?.retryable?undefined:<><p className="small">Re-upload the exact source file to retry. A changed document should be uploaded as a new CV.</p><button type="button" className="btn ghost sm" disabled={Boolean(busy)||uploadLocked} onClick={()=>{closeResults();void reupload(detail);}}>Re-upload this source</button></>}/></>}
   </section>)}
  </section>}
  {chatCvId!==undefined&&<div hidden={!chatOpen}>
   {waitingForCv&&chatCvId&&!waitingProcessing&&<section className="cv-chat" aria-label="CV review progress">
    <header className="cv-chat-header">
     <div><div><h2 tabIndex={-1}>Review your CV</h2><p>{detail?.id===chatCvId?(detail.display_name??detail.file_name):'Loading your CV…'}</p></div></div>
     <button type="button" className="btn ghost sm" onClick={()=>void reviewLater()}>Save and review later</button>
    </header>
    <div className="cv-chat-messages" data-analytics-ignore>
     {detailError?<div role="alert" className="cv-error"><p>{detailError}</p><button type="button" className="btn ghost sm" onClick={()=>void getDetail(chatCvId)}>Retry loading CV</button></div>:detail?.id===chatCvId&&detail.status==='failed'?<div role="alert">
      <CvProcessingProgress cv={detail} retry={detail.source_available&&detail.error?.retryable?{onRetry:()=>void retry(),disabled:Boolean(busy)}:undefined}/>
     </div>:<div className="cv-chat-welcome" role="status">
      <h3>Preparing your CV for review</h3>
      {detail?.id===chatCvId?<><p>Your upload is saved.</p><CvProcessingProgress cv={detail}/></>:<p>Checking the saved status of this CV.</p>}
     </div>}
     {error&&<p role="alert" className="cv-error">{error}</p>}
    </div>
   </section>}
   {(!waitingForCv||mountedReviewId===chatCvId)&&<CvConversationPanel key={chatCvId??'manual'} hidden={waitingForCv||holdForQuestion} onReady={markReviewReady} cvId={chatCvId} detail={detail?.id===chatCvId?detail:selectedCv?.id===chatCvId?selectedCv:null} token={token} draft={chatDraft} onDraftChange={setChatDraft} unavailable={Boolean(busy)||waitingForCv} purpose="skills_profile" autoReview={chatOpen&&!waitingForCv} onActivityChanged={setChatWorking} onChanged={refresh} onOpenSummary={closeReview} onReviewLater={reviewLater} reviewProcessing={reviewProcessing}/>}
  </div>}
 </section></CvDrafts.Provider>;
}
