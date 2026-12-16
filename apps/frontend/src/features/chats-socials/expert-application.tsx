"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Icon } from '@/components/ui/icon';
import { PageSkeleton } from '@/components/ui/workspace-ui';
import { useProfile } from '@/features/profile/profile-provider';
import type { Profile } from '@/features/profile/types';
import { loadExpertApplication, type ExpertApplication } from '@/lib/api/socials';
import { useSection } from '@/lib/api/workspace-summary';
import { hasExpertListing } from './expert-entry';
import { AboutFields, CodeField, ContactFields, hasLongPrefill, isAboutComplete, ListingPreview } from './expert-fields';
import { detailsOf, initialValues, useExpertApplication, type ExpertForm } from './use-expert-application';
import '@/styles/chats-socials.css';
import '@/styles/expert-application.css';
import '@/styles/expert-network.css';
import '@/styles/network-directory.css';

type Applicant = { token: string; name: string; employment: Profile['employment'] };
type Step = 1 | 2 | 3;
const steps = ['About you', 'Email', 'Review'];
const descriptions = [
 'Tell members what you do and how you can help. Your regular profile won’t change.',
 'We’ll send a code to confirm your email. The elo team will check your LinkedIn profile against your role and organisation.',
 'Check your listing and private details before sending them to the elo team.',
];

function resumeStep(application: ExpertApplication): Step {
 return application.status !== 'draft' ? 1 : application.email_verified ? 3 : 2;
}

function validDraftContacts(form: HTMLFormElement) {
 const fields = form.querySelectorAll<HTMLInputElement>('.expert-contact input');
 return Array.from(fields).every(field => !field.value.trim() || field.reportValidity());
}

function Progress({ step }: { step: Step }) {
 return <ol className="expert-steps" aria-label="Application progress">
  {steps.map((name, index) => <li key={name} aria-current={step === index + 1 ? 'step' : undefined} className={step > index + 1 ? 'done' : undefined}>
   <span aria-hidden="true">{step > index + 1 ? '✓' : index + 1}</span>{name}
  </li>)}
 </ol>;
}

function ApplicationResult({ saved, refresh }: { saved: ExpertApplication; refresh: () => void }) {
 const waiting = saved.status === 'submitted';
 const inactive = saved.status === 'inactive';
 return <section className="expert-result card">
  <span className="socials-cup"><Icon name={waiting ? 'doc' : 'chat'}/></span>
  <h1 tabIndex={-1} autoFocus>{waiting ? 'Application under review' : inactive ? 'Expert listing paused' : saved.status === 'approved' ? 'Your application is approved' : 'You’re already an expert'}</h1>
  <p>{waiting ? 'Your email is verified. The elo team will review your details before your listing goes live. You can check the status here or in My profile.'
   : inactive ? 'Your profile is hidden from the directory. You can still manage existing requests.'
   : 'Your usual workspace is still here. Set your availability and reply to members in your expert inbox.'}</p>
  <div className="expert-buttons">
   <Link className="btn pri" href={waiting ? '/chats-socials' : '/chats-socials?tab=expert#expert-inbox'}>{waiting ? 'Back to Network' : 'Open expert inbox'}</Link>
   {waiting && <button type="button" className="btn ghost" onClick={refresh}>Check status</button>}
  </div>
 </section>;
}

function ExpertEditor({ initial, name, employment, token, refresh }: Applicant & { initial: ExpertApplication; refresh: () => void }) {
 const router = useRouter();
 const { saved, busy, stale, error, clearError, run, reload } = useExpertApplication(token, initial);
 const [step, setStep] = useState<Step>(resumeStep(initial));
 const [values, setValues] = useState(() => initialValues(initial, name, employment));
 const [code, setCode] = useState('');
 const [adult, setAdult] = useState(false);
 const heading = useRef<HTMLHeadingElement>(null);
 const title = useRef<HTMLHeadingElement>(null);
 const previousStep = useRef(step);
 const details = detailsOf(values);
 const sameMailbox = details.work_email === saved.details?.work_email && details.organisation === saved.details?.organisation;
 const verified = sameMailbox && saved.email_verified;
 const challenge = sameMailbox && !verified ? saved.challenge : null;

 useEffect(() => {
  if (previousStep.current !== step) {
   previousStep.current = step;
   heading.current?.focus({ preventScroll: true });
   title.current?.scrollIntoView({ block: 'start' });
  }
 }, [step]);

 if (saved.status === 'submitted' || hasExpertListing(saved.status)) return <ApplicationResult saved={saved} refresh={refresh}/>;

 function update(change: Partial<ExpertForm>) {
  if (change.work_email !== undefined || change.organisation !== undefined) setCode('');
  clearError();
  setValues(previous => ({ ...previous, ...change }));
 }

 async function resolveConflict(keepEdits: boolean) {
  const previous = initialValues(saved, name, employment);
  const latest = await reload();
  if (!latest) return;
  const next = initialValues(latest, name, employment);
  if (keepEdits) {
   for (const key of Object.keys(values) as (keyof ExpertForm)[]) {
    if (key === 'skill_ids' || key === 'custom_skills') {
     if (JSON.stringify(values[key]) !== JSON.stringify(previous[key])) next[key] = values[key];
    } else if (values[key] !== previous[key]) next[key] = values[key];
   }
  }
  setValues(next);
  setAdult(false);
  setCode('');
  setStep(keepEdits ? 1 : resumeStep(latest));
 }

 function back() {
  clearError();
  setAdult(false);
  setStep(step === 3 ? 2 : 1);
 }

 async function proceed(exit = false) {
  if (step === 1 || exit) {
   if (hasLongPrefill(values) || !await run(details)) return;
   if (exit) router.push('/chats-socials');
   else setStep(2);
  } else if (step === 2) {
   const result = await run(details, verified ? undefined : challenge
    ? { action: 'verify', challenge_id: challenge.challenge_id, code }
    : { action: 'send' });
   if (result?.email_verified) { setCode(''); setStep(3); }
  } else if (adult && saved.email_verified) {
   await run(undefined, { action: 'submit', adult_attested: true });
  }
 }

 function submit(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  void proceed();
 }

 const preventSave = busy || stale || (step === 1 && hasLongPrefill(values));
 const primary = step === 1 ? 'Save and continue' : step === 3 ? 'Submit application'
  : verified ? 'Continue to review' : challenge ? 'Verify and continue' : 'Send code';

 return <>
  <header className="expert-heading"><h1 ref={title}>Apply to be an expert</h1><Progress step={step}/></header>
  <div className={`expert-layout${step === 3 ? ' is-review' : ''}`}>
   <form className="expert-form card" aria-label="Expert application" onSubmit={submit}>
    <div className="expert-intro">
     <h2 ref={heading} tabIndex={-1}>{step === 3 ? 'Review and submit' : steps[step - 1]}</h2>
     <p>{descriptions[step - 1]}</p>
    </div>
    {saved.status === 'declined' && <div className="expert-feedback" role="status"><strong>Changes requested</strong><p>{saved.reason}</p></div>}
    <fieldset className="expert-body" disabled={busy || stale}>
     {step === 1 && <AboutFields values={values} update={update} skills={saved.skills}/>}
     {step === 2 && <>
      <ContactFields values={values} update={update} verified={verified}/>
      {challenge && <CodeField key={challenge.challenge_id} challenge={challenge} code={code} setCode={value => { setCode(value); clearError(); }}
       resend={async () => { if (await run(undefined, { action: 'send' })) setCode(''); }}/>}
     </>}
     {step === 3 && <>
      <div className="expert-private">
       <h3><Icon name="lock"/> Private details</h3>
       <p>Only you and the elo team can see these.</p>
       <dl>
        <div><dt>Email</dt><dd>{saved.details?.work_email} <span className="socials-proof"><Icon name="check"/> Verified</span></dd></div>
        <div><dt>LinkedIn</dt><dd>{saved.details?.linkedin_url}</dd></div>
        <div><dt>Mobile number</dt><dd>{saved.details?.mobile || 'Not provided'}</dd></div>
        <div><dt>Qualifications</dt><dd>{saved.details?.qualification || 'Not provided'}</dd></div>
       </dl>
      </div>
      <label className="expert-attestation"><input type="checkbox" checked={adult} required onChange={event => setAdult(event.target.checked)}/>
       <span>I confirm I’m at least 18 and the details above are accurate.</span>
      </label>
      <p className="expert-small">You won’t be able to change your application while the team reviews it.</p>
     </>}
    </fieldset>
    {error && <div className="socials-error" role="alert">{error}</div>}
    {stale && <div className="expert-feedback">
     <p>Reload the latest version and review your edits before saving again.</p>
     <div className="expert-buttons">
      <button type="button" className="btn ghost" disabled={busy} onClick={() => void resolveConflict(true)}>Keep my edits</button>
      <button type="button" className="text-link" disabled={busy} onClick={() => void resolveConflict(false)}>Use saved version</button>
     </div>
    </div>}
    <div className="expert-actions">
     {step === 1 && <span className="expert-required-note">All other fields are required.</span>}
     {step > 1 && <button type="button" className="text-link" onClick={event => {
      if (step !== 2 || validDraftContacts(event.currentTarget.form!)) back();
     }} disabled={busy || stale}>Back</button>}
     <div className="expert-buttons">
      {step < 3 && <button type="button" className="btn ghost" disabled={preventSave} onClick={event => {
       const form = event.currentTarget.form!;
       if (step === 1 ? form.reportValidity() : validDraftContacts(form)) void proceed(true);
      }}>Save and exit</button>}
      <button type="submit" value="next" className="btn pri" disabled={preventSave || (step === 1 && !isAboutComplete(values)) || (step === 3 && !adult)}>
       {busy ? 'Please wait…' : primary}<span aria-hidden="true">→</span>
      </button>
     </div>
    </div>
   </form>
   <ListingPreview values={values} skills={saved.skills}/>
  </div>
 </>;
}

function ApplicationLoader(props: Applicant) {
 const { state, retry } = useSection(loadExpertApplication, props.token);
 return <div className="page on expert-page">
  <Link className="expert-back" href="/chats-socials"><Icon name="chevronLeft"/>Network</Link>
  {state.status === 'loading' && <PageSkeleton label="Loading expert application"/>}
  {state.status === 'error' && <div className="card socials-panel"><p role="alert">{state.message}</p><button className="btn ghost" onClick={retry}>Try again</button></div>}
  {state.status === 'ready' && <ExpertEditor {...props} initial={state.data} refresh={retry} key={`${state.data.status}:${state.data.version}`}/>}
 </div>;
}

export function ExpertApplicationPage() {
 const { account, profile, token } = useProfile();
 return account && token && profile ? <ApplicationLoader key={`${account.id}:${token}`} token={token} name={account.name} employment={profile.employment}/> : null;
}
