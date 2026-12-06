import { useLayoutEffect, useRef, useState } from 'react';
import { formatLevel } from '@/features/assessment/levels';
import type { TaskSkill, TaskSkillGain } from './types';

const sameSkill = (a: TaskSkill, b: TaskSkill) => a.canonical_skill_id && b.canonical_skill_id ? a.canonical_skill_id === b.canonical_skill_id : a.name.trim().toLowerCase() === b.name.trim().toLowerCase();

export function SkillGain({ gain }: { gain: TaskSkillGain }) {
 const points = formatLevel(gain.points);
 return <span className="rv-tag sk"><span aria-hidden="true">{gain.name} +{points}</span><span className="rv-vh">adds {points} to {gain.name} when done</span></span>;
}

export function SkillTags({ skills, gains }: { skills: TaskSkill[]; gains?: TaskSkillGain[] | null }) {
 const plain = skills.filter(skill => !gains?.some(gain => sameSkill(gain, skill)));
 return <>{plain.map(skill => <span className="rv-tag sk" key={skill.name}>{skill.name}</span>)}{gains?.map(gain => <SkillGain key={gain.name} gain={gain} />)}</>;
}

export function SkillLine({ skills, gains }: { skills: TaskSkill[]; gains?: TaskSkillGain[] | null }) {
 const line = useRef<HTMLDivElement>(null);
 const [open, setOpen] = useState(false);
 const [overflowing, setOverflowing] = useState(false);
 useLayoutEffect(() => {
  const element = line.current; if (!element || open) return;
  const measure = () => setOverflowing(element.scrollHeight > element.clientHeight + 1);
  measure();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(measure); observer.observe(element);
  return () => observer.disconnect();
 }, [open, skills, gains]);
 if (!skills.length && !gains?.length) return null;
 return <div className="rv-skill-row">
  <div ref={line} className={`rv-skills${open ? ' open' : ''}`}><SkillTags skills={skills} gains={gains} /></div>
  {(overflowing || open) && <button type="button" className="rv-more" aria-expanded={open} onClick={event => { event.stopPropagation(); setOpen(value => !value); }}>{open ? 'Show less' : 'Show more'}</button>}
 </div>;
}

export function TaskGains({ gains }: { gains?: TaskSkillGain[] | null }) {
 if (!gains?.length) return null;
 return <div><span className="rv-flab">When done</span><div className="rv-chips">{gains.map(gain => <SkillGain key={gain.name} gain={gain} />)}</div></div>;
}
