"use client";
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { linkedProfileSkills } from '@/features/assessment/goal-breakdown';
import type { Requirement } from '@/features/roadmap/types';
import type { ReviewSkill } from '@/lib/api/career';
import { groupSkills, OTHER_SKILLS } from '@/lib/skill-groups';
import { dateSpan } from './dates';
import { missingGoalSkills } from './skills-overview';
import type { CvDetail, ProfileEntry, SkillsProfile } from './types';

type Outcomes = Record<string, Requirement>;
const readable = (value: string) => value.replaceAll('_', ' ');
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
export const experienceItems = (cv: CvDetail | null) => cv ? cv.items.filter(item => !item.removed && item.kind !== 'skill') : [];
export const skillsUsed = (cv: CvDetail, item: CvDetail['items'][number]) => {
 const names = [
  ...cv.skills.filter(skill => skill.item_ids.includes(item.id)).map(skill => skill.name),
  ...(item.review_evidence ?? []).filter(fact => fact.status === 'supported' && fact.skill_name && !['team', 'observed', 'denied'].includes(fact.attribution ?? '')).map(fact => fact.skill_name!),
 ];
 const seen = new Set<string>();
 return names.filter(name => { const key = name.trim().toLowerCase(); if (seen.has(key)) return false; seen.add(key); return true; });
};

function NameList({ names, more = 0 }: { names: string[]; more?: number }) {
 const parts = names.map(name => <strong key={name}>{name}</strong>);
 if (more) parts.push(<span key="more">{plural(more, 'more skill')}</span>);
 return <>{parts.map((part, index) => <span key={index}>{index === 0 ? '' : index === parts.length - 1 ? ' and ' : ', '}{part}</span>)}</>;
}

export function cvGoalCoverage(cv: CvDetail | null | undefined, goalSkills: ReviewSkill[] | null, outcomes: Outcomes) {
 if (!goalSkills) return { missing: [], total: 0 };
 const refs = cv?.skills.map(skill => ({ name: skill.name, canonicalId: skill.canonical_skill_id ?? null })) ?? [];
 const missing = missingGoalSkills(goalSkills, item => item.item_id ? outcomes[item.item_id] : undefined, refs);
 const total = missingGoalSkills(goalSkills, () => undefined, []).length;
 return { missing, total };
}

export function CvReadPanel({ cv, picker, previewing, activeCvId, goalSkills, outcomes, categories }: {
 cv: CvDetail | null | undefined; picker?: ReactNode; previewing: boolean; activeCvId: string | null;
 goalSkills: ReviewSkill[] | null; outcomes: Outcomes; categories: Record<string, string>;
}) {
 const items = experienceItems(cv ?? null);
 const { missing, total: goalTotal } = cvGoalCoverage(cv, goalSkills, outcomes);
 const topCategories = cv ? groupSkills(cv.skills, skill => skill.name, { ...categories, ...cv.skill_groups }).filter(group => group.name !== OTHER_SKILLS).slice(0, 2).map(group => group.name.toLowerCase()) : [];
 const rated = cv ? cv.skills.filter(skill => skill.skill_level?.level != null).sort((a, b) => b.skill_level!.level! - a.skill_level!.level!).slice(0, 2) : [];
 const sourceOf = (ids: string[]) => items.find(item => ids.includes(item.id))?.title;
 const sources = rated.map(skill => sourceOf(skill.item_ids));
 return <section className="ws-panel ws-cvpanel" aria-label="Your CV">
  <p className="ws-section-eyebrow">02 · Your CV</p>
  <h2>What Pip read</h2>
  {picker}
  {previewing && cv !== undefined && <p className="ws-cvnote" role="status">{activeCvId ? 'You’re previewing this CV. Pip keeps using your active CV for your skills and analysis until you make this one active.' : 'This CV isn’t active yet. Make it active to use it for your skills and analysis.'}</p>}
  {cv === null ? <p className="ws-sub" role="status">Loading this CV…</p> : !cv ? <p className="ws-sub">Upload a CV and Pip lists your skills and the experience behind each one. Or tell Pip about your skills through chat.</p>
   : cv.status !== 'ready' ? <p className="ws-sub">{cv.status === 'failed' ? 'We couldn’t read this CV. Open it to try again.' : 'This CV is still processing. View its processing status to see progress.'}</p>
   : <>
    <dl className="ws-cvstats">
     <div><dt>{items.length === 1 ? 'experience' : 'experiences'}</dt><dd>{items.length}</dd></div>
     <div><dt>skills found</dt><dd>{cv.skills.length}</dd></div>
     {goalTotal > 0 && <div><dt>goal skills covered</dt><dd>{goalTotal - missing.length}/{goalTotal}</dd></div>}
    </dl>
    {(topCategories.length > 0 || rated.length > 0 || missing.length > 0) && <ul className="ws-cvread">
     {topCategories.length > 0 && <li>Mostly <NameList names={topCategories}/> skills.</li>}
     {rated.length > 0 && <li>Strongest evidence: {sources[0] && sources.every(source => source === sources[0])
      ? <><NameList names={rated.map(skill => skill.name)}/> from <strong>{sources[0]}</strong></>
      : rated.map((skill, index) => <span key={skill.skill_id}>{index ? ' and ' : ''}<strong>{skill.name}</strong>{sources[index] ? <> from <strong>{sources[index]}</strong></> : null}</span>)}.</li>}
     {missing.length > 0 && <li>Not found in your CV: <NameList names={missing.slice(0, 3).map(item => item.name)} more={Math.max(0, missing.length - 3)}/>.</li>}
    </ul>}
   </>}
 </section>;
}

const filters = [
 { kind: 'work', label: 'Work and internships' },
 { kind: 'project', label: 'Projects' },
 { kind: 'education', label: 'Education' },
] as const;
export type ExperienceFilter = typeof filters[number]['kind'] | 'all';
type Kind = ExperienceFilter | 'interest';
const kindLabel: Record<string, string> = { experience: 'Work', work: 'Work', project: 'Project', education: 'Education', interest: 'Interest' };
export type ExperienceRow = { id: string; kind: Exclude<Kind, 'all'>; when: string | null; title: string; description: string; tags: string[]; warning?: string; status?: { label: string; tone: string } };

const entryRow = (entry: ProfileEntry): ExperienceRow => ({
 id: `entry:${entry.id}`, kind: entry.kind, when: null, title: entry.title,
 description: Object.values(entry.fields).map(field => field.value).filter(Boolean).join(' · '),
 tags: entry.skills.map(skill => skill.name),
});
export const rowKind = (kind: CvDetail['items'][number]['kind']) => (kind === 'experience' ? 'work' : kind) as ExperienceRow['kind'];

function ExperienceTags({ tags, tagClass }: { tags: string[]; tagClass?: (tag: string) => string | undefined }) {
 const ordered = [...tags].sort((a, b) => Number(Boolean(tagClass?.(b))) - Number(Boolean(tagClass?.(a))));
 const list = useRef<HTMLUListElement>(null);
 const [open, setOpen] = useState(false);
 const [overflowing, setOverflowing] = useState(false);
 useEffect(() => {
  const node = list.current;
  if (!node) return;
  const measure = () => {
   const first = node.firstElementChild as HTMLElement | null;
   const last = node.lastElementChild as HTMLElement | null;
   if (first) node.style.setProperty('--ws-tagline', `${first.offsetHeight}px`);
   setOverflowing(Boolean(first && last && last.offsetTop > first.offsetTop));
  };
  measure();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(measure);
  observer.observe(node);
  return () => observer.disconnect();
 }, [ordered.length]);
 const clamped = overflowing && !open;
 return <div className="ws-exptagswrap">
  <ul ref={list} className={`ws-exptags${clamped ? ' is-clamped' : ''}`} aria-label="Skills used">{ordered.map(tag => <li key={tag} className={tagClass?.(tag)}>{tag}</li>)}</ul>
  {overflowing && <button type="button" className="ws-exptagstoggle" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? 'Show less' : 'Show more'}</button>}
 </div>;
}

export function ExperienceList({ id, title, eyebrow, rows, initialFilter = 'all', tagClass, note }: {
 id: string; title: string; eyebrow?: string; rows: ExperienceRow[]; initialFilter?: ExperienceFilter; tagClass?: (tag: string) => string | undefined; note?: string;
}) {
 const [filter, setFilter] = useState<ExperienceFilter>(initialFilter);
 const counts = filters.map(option => ({ ...option, count: rows.filter(row => row.kind === option.kind).length })).filter(option => option.count > 0);
 const active = filter === 'all' || counts.some(option => option.kind === filter) ? filter : counts[0]?.kind ?? 'all';
 const shown = active === 'all' ? rows : rows.filter(row => row.kind === active);
 return <section className="ws-panel" id={id} aria-labelledby={`${id}-title`}>
  {eyebrow && <p className="ws-section-eyebrow">{eyebrow}</p>}
  <h2 id={`${id}-title`}>{title}</h2>
  {rows.length > 0 && <div className="ws-expfilters" role="group" aria-label="Filter experience">
   {[{ kind: 'all' as const, label: 'All', count: rows.length }, ...counts].map(option => <button type="button" key={option.kind} aria-pressed={active === option.kind} onClick={() => setFilter(option.kind)}>{option.label} <span>{option.count}</span></button>)}
  </div>}
  {rows.length > 0 && <ul className="ws-explist">
   {shown.map(row => <li key={row.id}>
    <p className="ws-expwhen">{row.when}</p>
    <div>
     <p className="ws-expkind">{kindLabel[row.kind] ?? readable(row.kind)}</p>
     <div className="ws-exphead"><h3>{row.title}</h3>{row.status && <span className={`ws-expstatus is-${row.status.tone}`}>{row.status.label}</span>}</div>
     {row.description && <p className="ws-expdesc">{row.description}</p>}
     {row.tags.length > 0 && <ExperienceTags tags={row.tags} tagClass={tagClass}/>}
     {row.warning && <p className="ws-expwarn">{row.warning}</p>}
    </div>
   </li>)}
  </ul>}
  {note && <p className="ws-sub ws-expnote">{note}</p>}
 </section>;
}

export function ExperienceEvidence({ cv, profile, goalSkills, outcomes, note }: {
 cv: CvDetail | null; profile: SkillsProfile | null; goalSkills: ReviewSkill[] | null; outcomes: Outcomes; note: string;
}) {
 const rows: ExperienceRow[] = [
  ...experienceItems(cv).map((item): ExperienceRow => ({
   id: item.id, kind: rowKind(item.kind), when: dateSpan(item.start_date, item.end_date, item.ongoing), title: item.title, description: item.description,
   tags: skillsUsed(cv!, item),
   warning: cv!.clarifications.some(q => q.item_id === item.id && q.interpretation_status === 'failed' && !q.reconciliation_required) ? 'An answer could not be summarised into skills yet. Retry it from Refine CV.' : item.validation_issue?.message,
  })),
  ...(profile?.entries ?? []).map(entryRow),
 ];
 const canonicalOf = (name: string) => cv?.skills.find(skill => skill.name === name)?.canonical_skill_id ?? null;
 const relevant = (name: string) => Boolean(goalSkills?.some(item => linkedProfileSkills(item, item.item_id ? outcomes[item.item_id] : undefined, [{ name, canonicalId: canonicalOf(name) }]).length));
 return <ExperienceList id="your-experience" initialFilter="work" eyebrow="03 · Evidence" title="Experience behind your skills" rows={rows} tagClass={tag => relevant(tag) ? 'is-goal' : undefined} note={note}/>;
}
