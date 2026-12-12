"use client";
import { useEffect, useMemo, useState } from 'react';
import { formatLevel, namesSkill, rolledLevel, skillLevelOf } from '@/features/assessment/levels';
import { TalkItThrough, type TalkSkill } from '@/features/assessment/talk-it-through';
import { readyToEvaluate, type Comparison } from '@/features/assessment/comparison';
import { goalRatingKey, goalSubSkills, linkedProfileSkills, skillParts, subSkillRatingKey, type ProfileSkillRef } from '@/features/assessment/goal-breakdown';
import { skillOutcomes, skillRatings, ratingKey, type Evaluation, type Requirement, type NextStep, type SkillLevel, type SkillRatings } from '@/lib/api/assessment';
import type { CurrentGoal, ReviewSkill, SubSkillImportance } from '@/lib/api/career';
import { groupSkills } from '@/lib/skill-groups';
import { compareStrength, evaluatedSkill, skillStatus, type Relevance, type Skill, type Status } from './skill-cards';

type Shown = { level: number | null; nextStep?: NextStep | null; practicePoints?: number; assessedLevel?: number | null; own?: boolean; estimated?: boolean };
type Entry = Shown & { skill: Skill; status: Status; target: number | null; missing?: boolean; parent?: ReviewSkill; subSkill?: { importance: SubSkillImportance; explanation?: string } };
type SkillRow = { name: string; key: string; level: number | null; target: number | null; chips: Entry[]; subSkills: { name: string; canonicalId: string | null }[] };
export const targetGap = (level: number, target: number | null) => target == null ? null : level >= target ? 'met' : target - level <= 2 ? 'near' : 'far';
const goalRelevant = (relevance: Relevance | null) => relevance === 'high' || relevance === 'medium';
const ratingAnchor = (key: string) => `profile-rating-${encodeURIComponent(key)}`;
export const activeGoalSkills = (goalSkills: ReviewSkill[]) => goalSkills.filter(item => item.priority !== 'conflicting');
export const missingGoalSkills = (active: ReviewSkill[], outcomeOf: (item: ReviewSkill) => Requirement | undefined, skills: ProfileSkillRef[]) =>
 active.filter(item => !linkedProfileSkills(item, outcomeOf(item), skills).length)
  .filter((item, index, list) => list.findIndex(other => namesSkill([other], { name: item.name, canonicalId: item.canonical_skill_id })) === index);

export function SkillsOverview({ token, skills, categories, assessment, comparison, skillLevels, goal, goalRole, onChanged }: {
 token?: string; skills: Skill[]; categories: Record<string, string>; assessment?: Evaluation | null; comparison: Comparison; skillLevels?: SkillLevel[] | null;
 goal?: CurrentGoal; goalRole?: string; onChanged?: () => void;
}) {
 const [ratings, setRatings] = useState<SkillRatings | null>(null), [showAll, setShowAll] = useState(false), [talking, setTalking] = useState<string | null>(null);
 const [ratingVersion, setRatingVersion] = useState(0);
 useEffect(() => {
  if (!token) return;
  const abort = new AbortController();
  skillRatings(token, abort.signal).then(value => { if (!abort.signal.aborted) setRatings(value); }).catch(() => { if (!abort.signal.aborted) setRatings(null); });
  return () => abort.abort();
 }, [token, ratingVersion, comparison.current?.version]);
 const own = useMemo(() => new Map((ratings?.ratings ?? []).map(rating => [rating.key, rating.score])), [ratings]);
 const compared = !!assessment;
 const unevaluated = readyToEvaluate(comparison);
 const savedGoalSkills = useMemo(() => goal?.goal?.skills ?? [], [goal]);
 const goalSkills = useMemo(() => unevaluated ? [] : savedGoalSkills, [unevaluated, savedGoalSkills]);
 const goalGroups = goal?.skill_groups ?? {};
 const outcomes = useMemo(() => assessment ? skillOutcomes(assessment) : {}, [assessment]);
 const outcomeOf = (item: ReviewSkill) => item.item_id ? outcomes[item.item_id] : undefined;
 const parentOf = (skill: Pick<Skill, 'name' | 'canonicalId'>) => goalSkills.find(item => namesSkill([item], skill))
  ?? goalSkills.find(item => item.priority !== 'conflicting' && linkedProfileSkills(item, outcomeOf(item), [skill]).length > 0);
 const reported = (skill: Pick<Skill, 'name' | 'canonicalId'>) => skillLevelOf(skillLevels, skill);
 const live = (found: SkillLevel | undefined): Shown => ({ level: found?.level ?? null, assessedLevel: found?.assessed_level, nextStep: found?.next_step, practicePoints: found?.practice_points });
 const shown = (skill: Skill, status: Status): Shown => {
  const { ownLevel } = skill, estimated = ownLevel?.status === 'assumed', found = reported(skill);
  if (found?.level != null) return { ...live(found), estimated: estimated && found.assessed_level === ownLevel.level };
  if (ownLevel?.level != null) return { level: ownLevel.level, nextStep: ownLevel.next_step, estimated };
  if (status.state === 'score') return { level: status.score ?? null, nextStep: status.nextStep, practicePoints: status.practicePoints };
  const self = own.get(ratingKey(skill));
  return { level: self ?? null, own: self != null };
 };
 const placeholder = (key: string, name: string, label: string, canonicalId: string | null = null): Skill => ({ key, name, canonicalId, label, established: false, sources: [], details: [] });
 const active = activeGoalSkills(goalSkills);
 const layers = new Map(activeGoalSkills(savedGoalSkills).flatMap(item => {
  const children = goalSubSkills(item, outcomeOf(item));
  return children.length > 0 ? [[item, children] satisfies [ReviewSkill, typeof children]] : [];
 }));
 const subSkills = unevaluated ? [] : [...layers.values()].flat();
 const subSkillIdentities = subSkills.flatMap(item => [
  { name: item.name, canonical_skill_id: item.canonicalId }, ...item.evidence,
 ]);
 const legacy = active.filter(item => !layers.has(item));
 const entries = skills.flatMap((skill): Entry[] => {
  if (namesSkill(subSkillIdentities, skill)) return [];
  const parent = parentOf(skill);
  if (parent && layers.has(parent)) return [];
  const status = skillStatus(skill, assessment);
  const goalTarget = parent && parent.priority !== 'conflicting' ? parent.competence_target?.level ?? null : null;
  const target = (goalRelevant(status.relevance) ? status.need ?? null : null) ?? goalTarget;
  return [{ ...shown(skill, status), skill, status, target, parent }];
 });
 const missing = missingGoalSkills(legacy, outcomeOf, skills)
  .map((item): Entry => ({ ...live(reported({ name: item.name, canonicalId: item.canonical_skill_id })), skill: placeholder(`goal:${item.canonical_skill_id ?? item.name}`, item.name, 'Expected by your goal', item.canonical_skill_id ?? null),
   status: { relevance: null, state: 'not_recorded' }, target: item.competence_target?.level ?? null, missing: true, parent: item }));
 const parts = legacy.flatMap(item => skillParts(item, goalSkills).map(part => ({ part, item })))
  .filter(({ part }, index, list) => !namesSkill(subSkillIdentities, { name: part.name }) && !skills.some(skill => namesSkill([part], { name: skill.name })) && list.findIndex(other => namesSkill([other.part], { name: part.name })) === index)
  .map(({ part, item }): Entry => ({ ...live(reported({ name: part.name })), skill: { ...placeholder(`part:${item.name}:${part.name}`, part.name, `Part of ${item.name}`), note: `Part of ${item.name}. ${part.reason}` },
   status: { relevance: null, state: 'not_recorded' }, target: null, missing: true, parent: item }));
 const rows: SkillRow[] = [...layers].map(([item, children]) => {
  const outcome = outcomeOf(item);
  const key = goalRatingKey(item);
  return {
   name: item.name, key, subSkills: children.map(child => ({ name: child.name, canonicalId: child.canonicalId })),
   level: outcome?.demonstrated_score ?? rolledLevel(children), target: outcome?.required_score ?? item.competence_target?.level ?? null,
   chips: children.map(child => ({
    skill: {
     ...placeholder(subSkillRatingKey(item, child.id), child.name, 'Expected by your goal', child.canonicalId),
     sources: skills.filter(skill => namesSkill(child.evidence, skill)).flatMap(skill => skill.sources),
    },
    status: { relevance: null, state: 'not_recorded' },
    level: child.level, target: child.target, missing: child.level == null,
    subSkill: { importance: child.importance, explanation: child.explanation },
   })),
  };
 });
 const recorded = [...entries, ...missing, ...parts];
 const practised = (skillLevels ?? [])
  .filter(item => {
   const identity = { name: item.name, canonicalId: item.canonical_skill_id };
   const parent = parentOf(identity);
   return item.level != null && (item.practice_points ?? 0) > 0 && !recorded.some(entry => namesSkill([item], entry.skill))
    && !namesSkill(subSkillIdentities, identity) && !(parent && layers.has(parent));
  })
  .map((item): Entry => ({ ...live(item), skill: placeholder(`practice:${item.canonical_skill_id ?? item.name}`, item.name, 'Practised in Roadmap', item.canonical_skill_id),
   status: { relevance: null, state: 'not_recorded' }, target: unevaluated ? null : item.target ?? null }));
 const all = recorded.concat(practised);
 const importance = (entry: Entry): 'important' | 'nice' | null => {
  if (entry.subSkill) return entry.subSkill.importance === 'supporting' ? 'nice' : 'important';
  if (!entry.parent || entry.parent.priority === 'conflicting') return null;
  return entry.parent.priority === 'required' || entry.parent.priority === 'preferred' ? 'important' : 'nice';
 };
 const rank = (entry: Entry) => {
  if (!entry.parent || entry.parent.priority === 'conflicting') return 4;
  return entry.parent.priority === 'required' ? 0 : entry.parent.priority === 'preferred' ? 1 : 2;
 };
 const strongest = (a: Entry, b: Entry) => (b.level ?? 0) - (a.level ?? 0) || compareStrength(a.skill, b.skill) || a.skill.name.localeCompare(b.skill.name);
 const hidden = [...entries, ...practised].filter(entry => !importance(entry)).length;
 const shownRows = unevaluated ? [] : rows;
 const hasRelevant = shownRows.length > 0 || all.some(importance);
 const filtering = hasRelevant && !showAll;
 const listed = all.filter(entry => !filtering || importance(entry)).sort((a, b) => rank(a) - rank(b) || strongest(a, b));
 const partGroups = Object.fromEntries(parts.flatMap(entry => { const group = entry.parent && goalGroups[entry.parent.name]; return group ? [[entry.skill.name, group]] : []; }));
 const displayGroups = { ...partGroups, ...goalGroups, ...categories, ...Object.fromEntries(skills.flatMap(skill => { const judged = evaluatedSkill(skill, assessment); return judged ? [[skill.name, judged.category]] : []; })) };
 const groups = groupSkills([...shownRows, ...listed], item => 'chips' in item ? item.name : item.skill.name, displayGroups);
 const layerChips = rows.flatMap(row => row.chips);
 const picked = [...layerChips, ...all].find(entry => entry.skill.key === talking);
 const pickedIsOther = hasRelevant && picked != null && !importance(picked);
 const pickedRow = rows.find(row => row.key === talking);
 const pickedGoal = savedGoalSkills.find(skill => goalRatingKey(skill) === talking);
 const pickedGoalOutcome = pickedGoal && outcomeOf(pickedGoal);
 const pickedGoalLevel = pickedGoal && reported({ name: pickedGoal.name, canonicalId: pickedGoal.canonical_skill_id });

 const [visit, setVisit] = useState(0);
 useEffect(() => {
  const revisit = () => setVisit(count => count + 1);
  window.addEventListener('popstate', revisit);
  return () => window.removeEventListener('popstate', revisit);
 }, []);
 useEffect(() => {
  if (!goal?.goal) return;
  const url = new URL(window.location.href);
  const requested = url.searchParams.get('rate');
  if (!requested) return;
  let key = requested;
  let anchor = requested;
  const named = (name: string) => name.toLowerCase() === requested.toLowerCase();
  if (!rows.some(row => row.key === requested) && !layerChips.some(entry => entry.skill.key === requested)) {
   const match = savedGoalSkills.find(skill => goalRatingKey(skill) === requested)
    ?? savedGoalSkills.find(skill => requested.startsWith(subSkillRatingKey(skill, '')))
    ?? savedGoalSkills.find(skill => named(skill.name));
   const other = match ? undefined : [...layerChips, ...all].find(entry => named(entry.skill.name));
   if (!match && !other) return;
   if (match) {
    const entry = listed.find(item => namesSkill([match], item.skill));
    const related = listed.find(item => item.parent === match);
    key = entry?.skill.key ?? goalRatingKey(match);
    anchor = entry?.skill.key ?? related?.skill.key ?? key;
   } else key = anchor = other!.skill.key;
  }
  setTalking(key);
  const row = document.getElementById(ratingAnchor(anchor)) ?? document.getElementById('your-skills');
  row?.scrollIntoView?.({ block: 'center' });
  url.searchParams.delete('rate');
  window.history.replaceState(window.history.state, '', url);
 }, [goal, savedGoalSkills, rows, layerChips, listed, all, visit]);

 const talkSkill = useMemo((): TalkSkill | null => {
  if (!picked && pickedGoal) {
   return { key: goalRatingKey(pickedGoal), name: pickedGoal.name, canonicalId: pickedGoal.canonical_skill_id,
    level: pickedRow ? pickedRow.level : pickedGoalLevel?.level ?? pickedGoalOutcome?.demonstrated_score ?? null,
    target: unevaluated ? null : pickedRow ? pickedRow.target : pickedGoalOutcome?.required_score ?? pickedGoal.competence_target?.level ?? null,
    meaning: pickedGoal.competence_target?.explanation, subSkills: pickedRow?.subSkills, tasks: (pickedGoal.learning_items ?? []).map(item => ({ name: item.name, reason: item.reason })) };
  }
  if (!picked) return null;
  const match = picked.parent && namesSkill([picked.parent], picked.skill) ? picked.parent : goalSkills.find(item => namesSkill([item], { name: picked.skill.name, canonicalId: picked.skill.canonicalId }));
  return { key: picked.skill.key, name: picked.skill.name, canonicalId: picked.skill.canonicalId, level: picked.level, estimated: picked.estimated, assessedLevel: picked.assessedLevel, nextStep: picked.nextStep, practicePoints: picked.practicePoints, target: pickedIsOther || unevaluated ? null : picked.target ?? match?.competence_target?.level ?? null,
   meaning: picked.subSkill?.explanation ?? match?.competence_target?.explanation, sources: picked.skill.sources, note: picked.skill.note ?? (picked.skill.added ? 'Added in review from your answers.' : null), tasks: (match?.learning_items ?? []).map(item => ({ name: item.name, reason: item.reason })) };
 }, [picked, pickedGoal, pickedGoalLevel, pickedGoalOutcome, pickedRow, pickedIsOther, unevaluated, goalSkills]);

 const chip = (entry: Entry, minor: boolean) => {
  const target = entry.target != null ? `, target ${formatLevel(entry.target)}` : '';
  const rated = entry.level == null ? `Not rated${target}` : `${entry.estimated ? 'Estimated level' : 'Level'} ${formatLevel(entry.level)} out of 10${target}${entry.own && !target ? ', your rating' : ''}`;
  const label = !entry.missing ? rated : `${entry.skill.label}, ${entry.level == null ? `not in your skills yet${target}` : rated}`;
  return <li key={entry.skill.key} id={ratingAnchor(entry.skill.key)}><button type="button" className={`pip-launcher ws-sc${entry.missing ? ' missing' : ''}${minor ? ' minor' : ''}${importance(entry) ? ` ${importance(entry)}` : ''}`} aria-label={`${entry.skill.name}, ${label}. Chat with Pip`} aria-haspopup="dialog" onClick={() => setTalking(entry.skill.key)}>
   {entry.skill.name}
   <span className={`lv ${entry.level == null ? 'unrated' : targetGap(entry.level, entry.target) ?? ''}`.trimEnd()}>{entry.level != null ? formatLevel(entry.level) : '–'}{entry.target != null && <small>/{formatLevel(entry.target)}</small>}</span>
  </button></li>;
 };
 return <section className="ws-panel" id="your-skills" aria-labelledby="skills-title">
  <p className="ws-section-eyebrow">01 · Skills you need</p>
  <h2 id="skills-title">Your skills</h2>
  <p className="ws-lead">{unevaluated ? 'The number is your level out of 10.' : 'The first number is your level out of 10; the number after the slash is the target your goal sets.'}{compared ? '' : ' Evaluate your skills with your Career Goal to see your levels against its targets.'} Select a skill to chat with Pip.</p>
  {hasRelevant && hidden > 0 && <div className="ws-filter"><button type="button" className="ws-showall" aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>{showAll ? 'Show fewer' : `Show all skills (${hidden} more)`}</button></div>}
  {hasRelevant && <div className="ws-key" aria-hidden="true" style={{ marginTop: 0 }}>
   <span><i className="ws-key-pill important"/>Important skill</span>
   <span><i className="ws-key-pill nice"/>Nice to have</span>
   {(missing.length + parts.length > 0 || layerChips.some(entry => entry.missing)) && <span><i className="ws-key-pill missing"/>Expected by your goal, not in your skills yet</span>}
   <span><b className="ws-key-lv">2<small>/8</small></b>Your level / the role&apos;s target:</span>
   <span><b className="ws-key-lv met">8<small>/8</small></b>at or above</span>
   <span><b className="ws-key-lv near">6<small>/8</small></b>within 2</span>
   <span><b className="ws-key-lv far">3<small>/8</small></b>further away</span>
  </div>}
  {groups.map(group => {
   const groupRows = group.items.filter(item => 'chips' in item);
   const groupChips = group.items.filter(item => 'skill' in item);
   const relevant = hasRelevant ? groupChips.filter(importance) : groupChips;
   const other = hasRelevant && showAll ? groupChips.filter(entry => !importance(entry)) : [];
   return <section key={group.name} aria-label={group.name}>
    <h3 className="ws-group-t">{group.name}</h3>
    {groupRows.map(row => <div key={row.key} id={ratingAnchor(row.key)} className="ws-profile-skill-row">
     <div>
      <h4>{row.name}</h4>
      <div className="ws-rate-line">
       <small>{row.level == null ? 'Not rated' : `${formatLevel(row.level)} / ${row.target == null ? '–' : formatLevel(row.target)}`}</small>
       <button type="button" className="ws-mini ws-rate-skill" aria-haspopup="dialog" aria-label={`Rate ${row.name}`} onClick={() => setTalking(row.key)}>Rate skill</button>
      </div>
     </div>
     <ul className="ws-sc-list" aria-label={`${row.name} sub-skills`}>{row.chips.map(entry => chip(entry, false))}</ul>
    </div>)}
    {relevant.length > 0 && <ul className="ws-sc-list">{relevant.map(entry => chip(entry, compared && !importance(entry)))}</ul>}
    {other.length > 0 && <div className="ws-profile-skill-row">
     <h4>Other<small>Not in your goal</small></h4>
     <ul className="ws-sc-list" aria-label={`Other skills in ${group.name}`}>{other.map(entry => chip({ ...entry, target: null }, true))}</ul>
    </div>}
   </section>;
  })}
  <TalkItThrough skill={talkSkill} onClose={() => setTalking(null)} token={token} goalLabel={goalRole} comparison={comparison} onRoadmapChanged={onChanged}/>
 </section>;
}
