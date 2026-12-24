"use client";
import {useEffect,useRef,useState} from 'react';
import {roadmapApi} from '@/lib/api/roadmap';
type Proposal={id:string;name:string;description:string;proposal_hash:string};
type View={version:number;declarations_version:number;items:Proposal[]};
export function EvidenceProposals({token,version,onSaved}:{token:string;version:number;onSaved:()=>void}){
 const [view,setView]=useState<View>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[attempt,setAttempt]=useState(0);
 const [skipped,setSkipped]=useState<string[]>([]);
 const command=useRef<{key:string;body:object}|null>(null);
 useEffect(()=>{
  const abort=new AbortController();
  command.current=null;
  setView(undefined);
  setError('');
  setBusy(false);
  void roadmapApi<View>('/planner/evidence-proposals',token,undefined,abort.signal).then(value=>{
   if(!abort.signal.aborted)setView(value);
  }).catch(()=>{if(!abort.signal.aborted)setError('Session evidence suggestions could not be loaded.');});
  return ()=>{abort.abort();command.current=null;};
 },[token,version,attempt]);
 useEffect(()=>setSkipped([]),[token,version]);
 async function confirm(item:Proposal){
  if(!view||busy)return;
  setBusy(true);setError('');
  const key=JSON.stringify([item.id,item.proposal_hash,view.version,view.declarations_version]);
  if(command.current?.key!==key)command.current={key,body:{
   expected_version:view.version,expected_declarations_version:view.declarations_version,
   proposal_hash:item.proposal_hash,mutation_id:crypto.randomUUID()
  }};
  const pending=command.current;
  try{
   await roadmapApi('/planner/evidence-proposals/'+item.id+'/confirm',token,pending.body);
   if(command.current!==pending)return;
   command.current=null;
   setAttempt(value=>value+1);
   onSaved();
  }catch{
   if(command.current===pending)setError('Could not confirm the save. Retry this suggestion or reload to check your profile.');
  }finally{if(command.current===pending)setBusy(false);}
 }
 const item=view?.items?.find(entry=>!skipped.includes(entry.id));
 if(!item&&!error)return null;
 return <section className="evidence-banner" aria-labelledby="evidence-title">
  {item&&<><div><h2 id="evidence-title">Add this to your Skills Profile?</h2><p><strong>{item.name}</strong>: {item.description}</p><p className="small">From your own practice notes. Nothing is added until you confirm.</p></div>
   <div className="evidence-actions"><button type="button" className="btn ghost" disabled={busy} onClick={()=>{command.current=null;setError('');setSkipped(current=>[...current,item.id]);}}>Not now</button><button type="button" className="btn pri" disabled={busy} onClick={()=>void confirm(item)}>{busy?'Adding…':'Add to Skills Profile'}</button></div></>}
  {error&&<p role="alert">{error} <button type="button" className="btn ghost" onClick={()=>{command.current=null;setError('');setAttempt(value=>value+1);}}>Reload suggestions</button></p>}
 </section>;
}
