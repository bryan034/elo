import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import type { ChatSkill, ExpertApplication } from '@/lib/api/socials';
import { ExpertIdentity, expertPhotoSharing } from './expert-identity';
import type { ExpertForm } from './use-expert-application';

const publicFields = [
 ['name', 'Display name', 'Your name'], ['role', 'Job title', 'Data analyst'],
 ['organisation', 'Organisation', 'Company or organisation'], ['field', 'Field', 'Data analytics'],
] as const;
const linkedInDisclosure = 'Members can open your LinkedIn profile from your expert listing.';

export function hasLongPrefill(values: ExpertForm) {
 return publicFields.some(([id]) => values[id].length > 120);
}

export const MAX_SKILLS = 5;
const CUSTOM_SKILL = /^[A-Za-z0-9][A-Za-z0-9+#.-]*(?: [A-Za-z0-9+#.-]+)?$/;

export function checkCustomSkill(text: string, catalogue: ChatSkill[], existing: string[]): { value: string; error?: undefined } | { value?: undefined; error: string } {
 const value = text.trim().replace(/\s+/g, ' ');
 if (!value) return { error: 'Enter a skill to add.' };
 if (value.length > 24 || !CUSTOM_SKILL.test(value)) return { error: 'Use up to two words, with letters and numbers only.' };
 const key = value.toLowerCase();
 if (existing.some(name => name.toLowerCase() === key) || catalogue.some(skill => skill.name.toLowerCase() === key)) {
  return { error: 'That skill is already in the list.' };
 }
 return { value };
}

export function isAboutComplete(values: ExpertForm) {
 const years = Number(values.years_experience);
 return publicFields.every(([id]) => values[id].trim()) && values.years_experience.trim() !== '' && Number.isInteger(years) && years >= 0 && years <= 100
  && values.linkedin_url.trim() !== '' && validLinkedIn(values.linkedin_url) && values.bio.trim() !== ''
  && values.skill_ids.length + values.custom_skills.length > 0;
}

type Fields = { values: ExpertForm; update: (change: Partial<ExpertForm>) => void };

export function ListingPreview({ values, skills, review }: { values: ExpertForm; skills: ChatSkill[]; review: boolean }) {
 const link = values.linkedin_url.trim();
 const person = {
  name: values.name.trim(), role: values.role.trim(), organisation: values.organisation.trim(), field: values.field.trim(),
  years_experience: values.years_experience === '' ? null : Number(values.years_experience),
  bio: values.bio.trim(), linkedin_url: link && validLinkedIn(link) ? link : null, verified: false,
  skills: [...skills.filter(skill => values.skill_ids.includes(skill.id)), ...values.custom_skills.map(name => ({ id: `custom.${name}`, name }))],
 };
 return <aside className="expert-preview" aria-labelledby="listing-title">
  <h2 id="listing-title">What members will see</h2>
  {review && person.linkedin_url && <p>{linkedInDisclosure}</p>}
  <article className="network-card"><ExpertIdentity person={person}/></article>
  <p>{review ? expertPhotoSharing : 'Your email, mobile number and qualifications stay private.'}</p>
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

export function AboutFields({ values, update, skills }: Fields & { skills: ChatSkill[] }) {
 return <>
  <section className="expert-section" aria-labelledby="expert-details-title">
   <h3 id="expert-details-title" className="expert-section-title">Your details</h3>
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
    <label><span id="expert-linkedin-label">LinkedIn profile</span>
     <input required type="url" maxLength={2048} placeholder="https://linkedin.com/in/…" value={values.linkedin_url}
      aria-labelledby="expert-linkedin-label" aria-describedby="expert-linkedin-help"
      onChange={event => {
       event.target.setCustomValidity(validLinkedIn(event.target.value) ? '' : 'Enter an https://linkedin.com/in/ profile link.');
       update({ linkedin_url: event.target.value });
      }}/>
     <span className="expert-hint" id="expert-linkedin-help">{linkedInDisclosure}</span>
    </label>
    <label className="expert-wide"><span>Qualifications or certifications <span className="expert-optional">(optional)</span></span>
     <input maxLength={160} value={values.qualification} placeholder="Only the elo team will see this" onChange={event => update({ qualification: event.target.value })}/>
    </label>
   </div>
  </section>
  <section className="expert-section" aria-labelledby="expert-expertise-title">
   <h3 id="expert-expertise-title" className="expert-section-title">Expertise</h3>
   <DiscussionSkills skills={skills} selected={values.skill_ids} custom={values.custom_skills}
    select={(skill_ids, custom_skills) => update({ skill_ids, custom_skills })}/>
   <BioField value={values.bio} change={bio => update({ bio })}/>
  </section>
 </>;
}

export function BioField({ value, change }: { value: string; change: (value: string) => void }) {
 return <label>How can you help members?
  <textarea required rows={3} maxLength={260} value={value} placeholder="I can review your first SQL project and help you explain your findings." onChange={event => change(event.target.value)}/>
 </label>;
}

export function DiscussionSkills({ skills, selected, custom, select }: {
 skills: ChatSkill[]; selected: string[]; custom: string[]; select: (ids: string[], custom: string[]) => void;
}) {
 const [expanded, setExpanded] = useState(false);
 const [draft, setDraft] = useState('');
 const [problem, setProblem] = useState('');
 const total = selected.length + custom.length;
 const full = total >= MAX_SKILLS;
 const visible = expanded ? skills : skills.filter((item, index) => index < 12 || selected.includes(item.id));

 function add() {
  if (full) return;
  const result = checkCustomSkill(draft, skills, custom);
  if (result.value === undefined) return setProblem(result.error);
  select(selected, [...custom, result.value]);
  setDraft('');
  setProblem('');
 }

 return <fieldset className="expert-topics">
   <legend>What can you talk about?</legend>
   <div><p>Choose up to five skills.</p><span aria-live="polite">{total} of {MAX_SKILLS}</span></div>
   <p id="expert-skills-help">Members can see and search for your custom skills. Only catalogue skills count for automatic skill matches.</p>
   <div className="expert-choices">
    {visible.map(skill => {
     const active = selected.includes(skill.id);
     return <button key={skill.id} type="button" aria-pressed={active} disabled={!active && full}
      onClick={() => select(active ? selected.filter(id => id !== skill.id) : [...selected, skill.id], custom)}>
      {skill.name}
     </button>;
    })}
    {custom.map(name => <button key={name} type="button" aria-pressed="true" aria-label={`Remove ${name}`}
     onClick={() => select(selected, custom.filter(item => item !== name))}>
     {name}<span aria-hidden="true">✕</span>
    </button>)}
   </div>
   {skills.length > 12 && <button type="button" className="text-link expert-expand" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
    {expanded ? 'Show fewer skills' : `Show all ${skills.length} skills`}
   </button>}
   <div className="expert-add">
    <input aria-label="Add your own skill" aria-invalid={Boolean(problem)} aria-describedby={problem ? 'expert-custom-error' : 'expert-skills-help'} maxLength={40} disabled={full}
     value={draft} placeholder="Add a skill (max 2 words)"
     onChange={event => { setDraft(event.target.value); setProblem(''); }}
     onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); add(); } }}/>
    <button type="button" className="btn ghost" disabled={full || !draft.trim()} onClick={add}>Add</button>
   </div>
   {problem && <span className="socials-error" id="expert-custom-error" role="alert">{problem}</span>}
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
  <label>Email
   <input type="email" autoComplete="off" required maxLength={254} pattern="[^@\s]+@[^@\s.]+(\.[^@\s.]+)+" placeholder="you@example.com"
    value={values.work_email} onChange={event => update({ work_email: event.target.value })} aria-describedby="expert-email-help"/>
  </label>
  <p id="expert-email-help">{verified ? <span className="socials-proof"><Icon name="check"/> Email verified</span> : 'Any email works. Your sign-in email stays the same.'}</p>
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
