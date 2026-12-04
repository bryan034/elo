"use client";
import {Fragment} from 'react';
import type {BriefSource,IntelligenceFinding,ResearchSource} from '@/lib/api/career';
import {CitationChips,ConflictTag,EstimatedTag,PipTag} from './research-brief';

const scopes:Record<string,string>={related_role:'Related role',related_location:'Related location',related_employment:'Related employment',general:'General role context'};
export type FindingSource=BriefSource&{source_id:string};

export function findingSources(findings:IntelligenceFinding[],available:ResearchSource[]):FindingSource[]{
 const pages=new Map(available.map(source=>[source.source_id,source]));
 const ids=new Set(findings.flatMap(finding=>finding.source_ids));
 return [...ids].flatMap(id=>{
  const source=pages.get(id);
  return source?[source]:[];
 }).map((source,index)=>({source_id:source.source_id,index:index+1,title:source.title||new URL(source.url).hostname,
  domain:new URL(source.url).hostname,url:source.url}));
}

export function FindingText({value}:{value:string}){
 return <>{value.split(/(\*\*[^*\n]+\*\*)/).map((part,index)=><Fragment key={index}>{part.startsWith('**')&&part.endsWith('**')?<strong>{part.slice(2,-2)}</strong>:part}</Fragment>)}</>;
}

export const findingCitations=(finding:IntelligenceFinding,numbers:Map<string,number>)=>finding.source_ids.flatMap(id=>numbers.has(id)?[numbers.get(id)!]:[]);
export const findingQualifier=(finding:IntelligenceFinding)=>[finding.scope!=='exact'?scopes[finding.scope]:null,['low','insufficient_evidence'].includes(finding.confidence)?'Limited evidence':null].filter(Boolean).join(' · ');

export function FindingCard({finding,numbers,showRound=true,className="brief-card"}:{finding:IntelligenceFinding;numbers:Map<string,number>;showRound?:boolean;className?:string}){
 const qualifier=findingQualifier(finding);
 return <li className={className}>
  {showRound&&finding.round_number!=null&&<span className="brief-card-label">Round {finding.round_number}{finding.round_name&&` · ${finding.round_name}`}</span>}
  <p><FindingText value={finding.value}/><CitationChips citations={findingCitations(finding,numbers)}/></p>
  {qualifier&&<span className="brief-card-label">{qualifier}</span>}
  {(finding.conflict_group||finding.evidence_type==='inferred'||finding.found_via==='pip')&&<p className="brief-tags">{finding.conflict_group&&<ConflictTag/>}{finding.evidence_type==='inferred'&&<EstimatedTag/>}{finding.found_via==='pip'&&<PipTag/>}</p>}
 </li>;
}
