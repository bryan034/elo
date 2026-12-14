"use client";
import { useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { InfoTip } from '@/components/ui/workspace-ui';
import type { SkillLevel } from '@/lib/api/assessment';
import { formatLevel, skillLevelOf } from '@/features/assessment/levels';
import { groupSkills } from '@/lib/skill-groups';
import { dateSpan } from './dates';
import { ExperienceList, rowKind, skillsUsed, type ExperienceRow } from './skills-profile-sections';
import { SkillLevelNote } from './skill-level-note';
import type { CvDetail, CvItem, SkillLevelInfo } from './types';
import '@/styles/skills.css';
import '@/styles/workspace-pages.css';

type Origin = 'cv' | 'add' | 'rem' | 'skip';
type ResultSkill = { id: string; name: string; origin: Origin; itemIds: string[]; note?: string; canonicalId?: string | null; level?: SkillLevelInfo | null };

const ORIGIN: Record<Origin, { label: string; fallback: string }> = {
 cv: { label: 'In your CV', fallback: 'Taken from your CV.' },
 add: { label: 'Added in review', fallback: 'Added from your answers.' },
 rem: { label: 'Removed in review', fallback: 'Removed after your answers.' },
 skip: { label: 'From a skipped topic', fallback: 'Not reviewed. You skipped this topic, so Pip uses your CV as written.' },
};
const REMOVED_GROUP = 'Removed in review';

const year = (item: CvItem) => (item.ongoing ? null : item.end_date)?.slice(0, 4) ?? item.start_date?.slice(0, 4) ?? (item.ongoing ? 'Now' : '');
const longDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const firstSentence = (text: string) => text.trim().split(/(?<=[.!?])\s+/)[0] ?? '';
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

function useResults(cv: CvDetail) {
 return useMemo(() => {
  const skipped = new Set<string>(), answered = new Set<string>();
  cv.clarifications.forEach(c => (c.status === 'skipped' ? skipped : c.status === 'answered' ? answered : new Set<string>()).add(c.item_id));
  const topicSkipped = (itemId: string) => skipped.has(itemId) && !answered.has(itemId);
  const reviewed = (item: CvItem) => answered.has(item.id) || Boolean(item.review_evidence?.length) || item.provenance === 'user_clarified' || item.provenance === 'user_corrected';
  const review = cv.review_summary;
  const seen = new Set<string>();
  const skills: ResultSkill[] = cv.skills.map(skill => {
   seen.add(skill.name.toLowerCase());
   const added = review?.added_skill_ids.includes(skill.skill_id);
   const sourceItems = [...new Set([...skill.item_ids, ...cv.items.filter(item => item.skill_ids.includes(skill.skill_id)).map(item => item.id)])]
    .filter(id => cv.items.some(item => item.id === id && item.kind !== 'skill'));
   const everySourceSkipped = sourceItems.length > 0 && sourceItems.every(topicSkipped);
   return {
    id: skill.skill_id, name: skill.name, itemIds: sourceItems, note: review?.skill_notes[skill.skill_id],
    origin: added ? 'add' : everySourceSkipped ? 'skip' : 'cv', canonicalId: skill.canonical_skill_id, level: skill.skill_level,
   };
  });
  cv.items.filter(item => item.kind === 'skill' && item.removed && !seen.has(item.title.toLowerCase())).forEach(item => skills.push({
   id: item.id, name: item.title, itemIds: [item.id], origin: 'rem', note: review?.skill_notes[item.id],
  }));
  const experiences = cv.items.filter(item => item.kind !== 'skill');
  const status = (item: CvItem) => item.removed ? { label: 'Removed', tone: 'removed' }
   : reviewed(item) ? { label: 'Reviewed', tone: 'reviewed' }
   : topicSkipped(item.id) ? { label: 'Skipped review', tone: 'skipped' }
   : { label: 'Not reviewed', tone: 'unreviewed' };
  return { skills, experiences, status, answered: review?.answered_questions ?? answered.size, skippedCount: skipped.size };
 }, [cv]);
}

export function ExtractedResults({ cv, skillLevels, onBack, children }: { cv: CvDetail; skillLevels?: SkillLevel[] | null; onBack: () => void; children?: React.ReactNode }) {
 const { skills, experiences, status, answered, skippedCount } = useResults(cv);
 const [pickedId, setPickedId] = useState<string>(skills[0]?.id ?? '');
 const detailRef = useRef<HTMLElement>(null);
 const picked = skills.find(skill => skill.id === pickedId) ?? skills[0];
 const added = skills.filter(skill => skill.origin === 'add').length, removed = skills.filter(skill => skill.origin === 'rem').length;
 const fromCv = skills.length - added - removed;
 const items = new Map(cv.items.map(item => [item.id, item]));
 const levelOf = (skill: ResultSkill) => {
  const live = skillLevelOf(skillLevels, skill);
  return live?.level != null && (live.practice_points ?? 0) > 0 ? { level: live.level, estimated: false } : skill.level?.level != null ? { level: skill.level.level, estimated: skill.level.status === 'assumed' } : null;
 };
 const strongest = (a: ResultSkill, b: ResultSkill) => (levelOf(b)?.level ?? -1) - (levelOf(a)?.level ?? -1) || a.name.localeCompare(b.name);
 const kept = skills.filter(skill => skill.origin !== 'rem').sort(strongest);
 const groups = [...groupSkills(kept, skill => skill.name, cv.skill_groups ?? {}), ...(removed ? [{ name: REMOVED_GROUP, items: skills.filter(skill => skill.origin === 'rem') }] : [])];
 const rows: ExperienceRow[] = experiences.map(item => ({
  id: item.id, kind: rowKind(item.kind), when: dateSpan(item.start_date, item.end_date, item.ongoing), title: item.title,
  description: firstSentence(item.description), tags: item.removed ? [] : skillsUsed(cv, item), status: status(item),
 }));
 const sources = picked ? picked.itemIds.map(id => items.get(id)).filter((item): item is CvItem => Boolean(item) && item!.kind !== 'skill') : [];
 const title = cv.display_name ?? cv.file_name;
 const chip = (skill: ResultSkill) => {
  const shown = levelOf(skill);
  return <li key={skill.id}><button type="button" className={`ws-sc results-sc is-${skill.origin}`} aria-pressed={picked?.id === skill.id}
   aria-label={`${skill.name}, ${skill.origin === 'rem' ? ORIGIN.rem.label.toLowerCase() : shown ? `${shown.estimated ? 'estimated level' : 'level'} ${formatLevel(shown.level)} out of 10` : 'not rated'}${skill.origin === 'add' ? ', added in review' : ''}`}
   onClick={event => {
    setPickedId(skill.id);
    if (event.detail > 0 && detailRef.current && getComputedStyle(detailRef.current).position === 'static') {
     const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
     requestAnimationFrame(() => detailRef.current?.scrollIntoView?.({ behavior: reduced ? 'instant' : 'smooth', block: 'nearest' }));
    }
   }}>
   {skill.origin === 'add' ? `+ ${skill.name}` : skill.name}
   {skill.origin !== 'rem' && <span className={`lv${shown ? '' : ' unrated'}`}>{shown ? formatLevel(shown.level) : '–'}</span>}
  </button></li>;
 };
 return <div className="results ws-page">
  <header className="results-head">
   <button type="button" className="results-back" onClick={onBack}><Icon name="chevronLeft"/>Skills Profile</button>
   <div className="ptitle-heading"><h1 tabIndex={-1}>Extracted results</h1><InfoTip label="About Extracted results">What Pip read from your CV, shown next to what changed in your review. Read only.</InfoTip></div>
   <p className="results-lead"><strong>{title}</strong>, uploaded {longDate(cv.created_at)}. Pip read <strong>{fromCv} skills</strong> from <strong>{experiences.length} experiences</strong>.{(added || removed) ? <> Your review added {added} and removed {removed}.</> : null}{answered || skippedCount ? ` You answered ${plural(answered, 'question')}${skippedCount ? ` and skipped ${skippedCount}` : ''}.` : null}</p>
  </header>
  {children}
  <div className="results-body">
   <section className="ws-panel results-skills" aria-labelledby="results-skills-h">
    <h2 id="results-skills-h">Your skills</h2>
    {skills.length ? groups.map(group => <section key={group.name} aria-label={group.name}>
     <h3 className="ws-group-t">{group.name}</h3>
     <ul className="ws-sc-list">{group.items.map(chip)}</ul>
    </section>) : <p className="ws-sub">No skills were found in this CV.</p>}
   </section>
   {picked && <aside ref={detailRef} className="ws-panel results-detail" aria-label={picked.name}>
    <div className="results-detail-head"><h2>{picked.name}</h2>{levelOf(picked) && <p className="results-score">{formatLevel(levelOf(picked)!.level)}<small> / 10</small></p>}</div>
    <span className={`results-origin is-${picked.origin}`}>{ORIGIN[picked.origin].label}</span>
    {sources.length > 0 && <div>
     <p className="results-label">{picked.origin === 'add' ? 'From your answers about' : 'Where it appears in your CV'}</p>
     <ul className="results-where">{sources.map(item => <li key={item.id}><strong>{item.title}</strong>{year(item) && <span>{year(item)}</span>}</li>)}</ul>
    </div>}
    <div className="results-note"><p className="results-label">In your review</p><p>{picked.note ?? ORIGIN[picked.origin].fallback}</p></div>
    {picked.level?.level != null && <div><p className="results-label">Level</p><SkillLevelNote level={picked.level} live={skillLevelOf(skillLevels, picked)}/></div>}
   </aside>}
  </div>
  {experiences.length ? <ExperienceList id="cv-experience" title="Experiences found in your CV" rows={rows} initialFilter="work"/>
   : <section className="ws-panel" aria-label="Experiences found in your CV"><h2>Experiences found in your CV</h2><p className="ws-sub">No experiences were found in this CV.</p></section>}
 </div>;
}
