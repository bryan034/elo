import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { DISCUSSION_TOPICS_LIMIT, type ChatSkill, type ExpertApplication, type ExpertDetails } from '@/lib/api/socials';
import { ExpertIdentity } from './expert-identity';
import type { ExpertForm } from './use-expert-application';

const publicFields = [
 ['name', 'Full name', 'Your name'], ['role', 'Job title', 'Data analyst'],
 ['organisation', 'Organisation', 'Company or organisation'], ['field', 'Field', 'Data analytics'],
] as const;

export function hasLongPrefill(values: ExpertForm) {
 return publicFields.some(([id]) => values[id].length > 120);
}

type Fields = { values: ExpertForm; update: (change: Partial<ExpertForm>) => void };

export function ListingPreview({ details, skills, hasExperience }: { details: ExpertDetails; skills: ChatSkill[]; hasExperience: boolean }) {
 const { name, role, field, organisation, discussion_topics, bio, linkedin_url } = details;
 const person = {
  name, role, field, organisation, discussion_topics, bio,
  years_experience: hasExperience ? details.years_experience : null,
  skills: details.skill_ids.flatMap(id => skills.find(skill => skill.id === id) ?? []),
 };
 return <aside className="expert-preview" aria-labelledby="listing-title">
  <h2 id="listing-title">What members will see</h2>
  <ExpertIdentity person={person}/>
  {linkedin_url && <span className="small">LinkedIn · {linkedin_url}</span>}
  <p>Once approved, your listing will show a work email badge. Your email, mobile number and qualifications stay private.</p>
 </aside>;
}

function validLinkedIn(value: string) {
 if (!value.trim()) return true;
 try {
  const url = new URL(value.trim());
  return url.protocol === 'https:' && !url.username && !url.password && /(^|\.)linkedin\.com$/.test(url.hostname)
   && /^\/in\/[^/]+/.test(url.pathname) && !/[\s\\]/.test(value.trim());
 } catch { return false; }
}

export function AboutFields({ values, update }: Fields) {
 return <>
  <div className="expert-inputs">
   {publicFields.map(([id, label, placeholder]) => <label key={id}>{label}
    <input required maxLength={120} aria-invalid={values[id].length > 120} aria-describedby={values[id].length > 120 ? `expert-${id}-length` : undefined} pattern=".*\S.*" autoComplete={id === 'name' ? 'name' : id === 'organisation' ? 'organization' : 'off'}
     value={values[id]} placeholder={placeholder} onChange={event => update({ [id]: event.target.value })}/>
    {values[id].length > 120 && <span className="socials-error" id={`expert-${id}-length`}>Shorten this to 120 characters for your listing.</span>}
   </label>)}
   <label>Years of experience
    <input required type="number" min={0} max={100} step={1} inputMode="numeric" placeholder="e.g. 5" value={values.years_experience}
     onChange={event => update({ years_experience: event.target.value })}/>
   </label>
   <label>LinkedIn profile (optional)
    <input type="url" maxLength={2048} placeholder="https://linkedin.com/in/…" value={values.linkedin_url}
     onChange={event => {
      event.target.setCustomValidity(validLinkedIn(event.target.value) ? '' : 'Enter an https://linkedin.com/in/ profile link.');
      update({ linkedin_url: event.target.value });
     }}/>
   </label>
  </div>
  <div className="expert-topics">
   <label htmlFor="expert-topics">What can you talk about?</label>
   <p id="expert-topic-hint">Aim for 1–2 lines.</p>
   <textarea id="expert-topics" aria-describedby="expert-topic-hint" rows={2} maxLength={DISCUSSION_TOPICS_LIMIT}
    placeholder="I can help with SQL interviews and moving into data analytics."
    value={values.discussion_topics} onChange={event => update({ discussion_topics: event.target.value })}/>
  </div>
  <BioField value={values.bio} change={bio => update({ bio })}/>
  <label>Qualifications or certifications (optional)
   <input maxLength={160} value={values.qualification} placeholder="Only the elo team will see this" onChange={event => update({ qualification: event.target.value })}/>
  </label>
 </>;
}

export function BioField({ value, change }: { value: string; change: (value: string) => void }) {
 return <label>How can you help members?
  <textarea rows={3} maxLength={260} value={value} placeholder="I can review your first SQL project and help you explain your findings." onChange={event => change(event.target.value)}/>
 </label>;
}

export function DiscussionSkills({ skills, selected, select }: { skills: ChatSkill[]; selected: string[]; select: (ids: string[]) => void }) {
 const [expanded, setExpanded] = useState(false);
 const visible = expanded ? skills : skills.filter((item, index) => index < 12 || selected.includes(item.id));
 return <fieldset className="expert-topics">
   <legend>Skills for matching</legend>
   <div><p>Choose up to four skills to help members find you.</p><span aria-live="polite">{selected.length} of 4</span></div>
   <div className="expert-choices">
    {visible.map(skill => {
     const active = selected.includes(skill.id);
     return <button key={skill.id} type="button" aria-pressed={active} disabled={!active && selected.length >= 4}
      onClick={() => select(active ? selected.filter(id => id !== skill.id) : [...selected, skill.id])}>
      {active && <span aria-hidden="true">✓</span>}{skill.name}
     </button>;
    })}
   </div>
   {skills.length > 12 && <button type="button" className="text-link expert-expand" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
    {expanded ? 'Show fewer skills' : `Show all ${skills.length} skills`}
   </button>}
  </fieldset>;
}

type Challenge = NonNullable<ExpertApplication['challenge']>;

export function CodeField({ challenge, code, setCode, resend }: {
 challenge: Challenge; code: string; setCode: (code: string) => void; resend: () => void;
}) {
 const [now, setNow] = useState(Date.now);
 useEffect(() => {
  const timer = window.setInterval(() => setNow(Date.now()), 1000);
  return () => window.clearInterval(timer);
 }, []);
 const seconds = Math.max(0, Math.ceil((Date.parse(challenge.resend_at) - now) / 1000));
 const expired = Date.parse(challenge.expires_at) <= now;
 return <div className="expert-code">
  <p role="status">{expired ? 'This code has expired. Request a new one.' : `We sent a six-digit code to ${challenge.masked_email}. It expires in 10 minutes.`}</p>
  <label>Verification code
   <input autoFocus type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required maxLength={6} placeholder="000000"
    value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))}/>
  </label>
  <button type="button" className="text-link" disabled={seconds > 0} onClick={resend}>{seconds ? `Resend in ${seconds}s` : 'Resend code'}</button>
 </div>;
}

export function ContactFields({ values, update, verified }: Fields & { verified: boolean }) {
 return <div className="expert-contact">
  <label>Work email
   <input type="email" autoComplete="off" required maxLength={254} pattern="[^@\s]+@[^@\s.]+(\.[^@\s.]+)+" placeholder="you@company.sg"
    value={values.work_email} onChange={event => update({ work_email: event.target.value })} aria-describedby="expert-email-help"/>
  </label>
  <p id="expert-email-help">{verified ? <span className="socials-proof"><Icon name="check"/> Work email verified</span> : 'Use your employer’s domain. Your sign-in email stays the same.'}</p>
  <label>Mobile number (optional)
   <input type="tel" autoComplete="tel" placeholder="+65 8123 4567" maxLength={30} value={values.mobile} aria-describedby="expert-phone-help"
    onChange={event => {
     const number = event.target.value.replace(/[\s()-]/g, '');
     event.target.setCustomValidity(!number || /^\+[1-9]\d{6,14}$/.test(number) ? '' : 'Include the country code, for example +65 8123 4567.');
     update({ mobile: event.target.value });
    }}/>
  </label>
  <p id="expert-phone-help">Only the elo team can use this number to contact you about a chat.</p>
 </div>;
}
